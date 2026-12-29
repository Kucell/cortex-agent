"use strict";

// ─── Memory Lifecycle Dry-Run Planner (P-001 P0) ─────────────────────────────
//
// 只读分析 + 计划对象：consolidate / forget / reshape 三种生命周期操作在 P0
// 阶段只产出 plan，不执行任何 mutation，也不落任何 receipt / 日志文件。
//
// 硬约束（可静态检查）：
//   1. 本模块不含任何写路径，只依赖 store.listAllMemories 做只读遍历。
//   2. 不读 wall-clock：所有时间来自入参 now；plan_id 由内容哈希确定性生成。
//   3. digest 统一为 sha256: 前缀 + 64 位小写十六进制。
//   4. 只返回对象，无任何副作用输出。
//
// 依据提案：.agent/plans/proposals/projects/agent-native-memory-lifecycle/
// proposals/P-001-adaptive-memory-lifecycle-proposal.md
//   §6.3 forget 四级（L0 decay / L1 suppress / L2 archive / L3 delete），
//        受保护条目（pinned、scope=user、type=procedural、决策派生）不得进入 L2/L3。
//   §6.4 reshape 五种（merge / split / retype / supersede / reweight），
//        不原地覆盖，标记 superseded_by。

const crypto = require("node:crypto");
const { listAllMemories } = require("../store");
const { ALL_TYPES, resolveScope } = require("../types");

const PLAN_VERSION = "1";
const DEFAULT_POLICY_VERSION = "p-001@2026-08-25-r1";
const DIGEST_PREFIX = "sha256:";
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;
const PLAN_OPERATIONS = Object.freeze(["consolidate", "forget", "reshape"]);
const FORGET_LEVELS = Object.freeze(["L0", "L1", "L2", "L3"]);
const RESHAPE_OPERATIONS = Object.freeze(["merge", "split", "retype", "supersede", "reweight"]);
const RETRIEVAL_LAYER = "retrieval";
const EVIDENCE_LAYER = "evidence";
const SUMMARY_LIMIT = 80;

const CONSOLIDATE_AUTHORIZATION = "owner approval required for memory consolidation";
const FORGET_AUTHORIZATION = "owner approval required for L2/L3 forget";
const RESHAPE_AUTHORIZATION = "owner approval required for memory reshape";

// 各遗忘级别的执行效果描述（P0 只描述，不执行）。
const FORGET_EFFECTS = Object.freeze({
  L0: "decay weight applied, content unchanged",
  L1: "entry marked suppressed, excluded from default recall",
  L2: "entry moved to archive layer, body file retained",
  L3: "derived body removed, tombstone sidecar retained",
});

// 各遗忘级别在召回语义上的遗漏项。
const FORGET_OMISSIONS = Object.freeze({
  L0: "default recall ranking position omitted (recall weight decayed)",
  L1: "default recall inclusion omitted (entry suppressed)",
  L2: "active store inclusion omitted (entry archived)",
  L3: "derived body content omitted (tombstone sidecar retained)",
});

// reshape 各类操作会丢掉的 claim 维度。
const RESHAPE_OMISSIONS = Object.freeze({
  merge: "granularity distinction omitted by merging into a single entry",
  split: "original single-claim boundary omitted by splitting into branches",
  retype: "original type semantics omitted by retyping the entry",
  supersede: "original claim omitted, replaced by the successor entry",
  reweight: "original ranking weight omitted by reweighting the entry",
});

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

// 时间统一转毫秒：只接受入参，不读 wall-clock。
function toMillis(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? null : parsed;
}

// 稳定序列化：对象键排序，保证哈希与插入顺序无关。
function stableStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value === undefined ? null : value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(stableStringify).join(",") + "]";
  }
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  const parts = keys.map((key) => JSON.stringify(key) + ":" + stableStringify(value[key]));
  return "{" + parts.join(",") + "}";
}

function sha256Hex(text) {
  return crypto.createHash("sha256").update(String(text), "utf8").digest("hex");
}

function digestOf(text) {
  return DIGEST_PREFIX + sha256Hex(text);
}

// 单条记忆条目的内容摘要，用于漂移检测。
function entryDigest(entry) {
  return digestOf(stableStringify(entry));
}

// 内容归一化：去空白、去标点、大小写折叠。
function normalizeContent(text) {
  return String(text === null || text === undefined ? "" : text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function truncate(text, limit) {
  const s = String(text === null || text === undefined ? "" : text);
  if (s.length <= limit) return s;
  return s.slice(0, limit) + "...";
}

function isCjkCodePoint(code) {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0xac00 && code <= 0xd7af)
  );
}

// token 估算：CJK 每字 1 token，其余每字 0.25 token。
function estimateTokens(text) {
  const s = String(text === null || text === undefined ? "" : text);
  let total = 0;
  for (const ch of s) {
    total += isCjkCodePoint(ch.codePointAt(0)) ? 1 : 0.25;
  }
  return Math.round(total);
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

function scopeCountsOf(entries) {
  const counts = {};
  for (const type of ALL_TYPES) counts[type] = 0;
  for (const entry of entries) {
    const type = entry && entry.type;
    if (Object.prototype.hasOwnProperty.call(counts, type)) counts[type] += 1;
  }
  return counts;
}

function meanConfidence(entries) {
  const list = entries.filter(
    (entry) => typeof entry.confidence === "number" && Number.isFinite(entry.confidence)
  );
  if (list.length === 0) return 0;
  const sum = list.reduce((acc, entry) => acc + entry.confidence, 0);
  return round4(sum / list.length);
}

// 只读遍历：三种类型的全部记忆条目。
function listEntries(projectRoot) {
  return listAllMemories(projectRoot, ALL_TYPES);
}

function entryRef(entry) {
  return "memory:" + entry.type + "/" + entry.memory_id;
}

// 受保护条目判定：pinned / scope=user / type=procedural / 决策派生。
function protectionReasons(entry) {
  const reasons = [];
  if (entry.pinned === true) reasons.push("pinned");
  if (resolveScope(entry) === "user") reasons.push("scope=user");
  if (entry.type === "procedural") reasons.push("type=procedural");
  if (entry.source_decision_id) reasons.push("decision-derived");
  return reasons;
}

// 冲突分组键：type | scope | 排序后的 tags。
function conflictKey(entry) {
  const tags = Array.isArray(entry.tags) ? entry.tags.slice().sort() : [];
  return entry.type + "|" + resolveScope(entry) + "|" + tags.join(",");
}

function byId(a, b) {
  return String(a.memory_id).localeCompare(String(b.memory_id));
}

function claimLine(entry) {
  return entry.memory_id + ": " + truncate(normalizeContent(entry.content), SUMMARY_LIMIT);
}

function mergedContentOf(entries) {
  return entries.map((entry) => entry.content).join("\n\n");
}

function mergedTagsOf(entries) {
  const set = new Set();
  for (const entry of entries) {
    if (!Array.isArray(entry.tags)) continue;
    for (const tag of entry.tags) {
      if (typeof tag === "string" && tag) set.add(tag);
    }
  }
  return Array.from(set).sort();
}

// since 过滤：只纳入 created_at >= since 的条目；缺失 created_at 的条目保守纳入。
function selectBySince(entries, since) {
  if (since === undefined || since === null || since === "") return entries.slice();
  const cutoff = toMillis(since);
  if (cutoff === null) return entries.slice();
  return entries.filter((entry) => {
    const created = toMillis(entry.created_at);
    if (created === null) return true;
    return created >= cutoff;
  });
}

function groupByConflictKey(entries) {
  const groups = new Map();
  for (const entry of entries.slice().sort(byId)) {
    const key = conflictKey(entry);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

// 计划对象统一装配 + plan_id 确定性哈希（哈希输入不含时间量）。
function buildPlan(fields) {
  const payload = {
    plan_version: PLAN_VERSION,
    operation: fields.operation,
    source_refs: fields.sourceRefs,
    source_digests: fields.sourceDigests,
    output_candidate: fields.outputCandidate,
    claims_preserved: fields.claimsPreserved,
    claims_omitted: fields.claimsOmitted,
    preserved_claims: fields.claimsPreserved,
    omitted_claims: fields.claimsOmitted,
    conflicts: fields.conflicts,
    confidence: fields.confidence,
    policy_version: fields.policyVersion,
    impact: fields.impact,
    impact_scope_counts: fields.scopeCounts || {},
    estimated_token_delta: fields.impact.estimated_token_delta,
    authorization: fields.authorization,
    blocked_reason: fields.blockedReason,
  };
  const plan = {
    plan_version: PLAN_VERSION,
    plan_id: null,
    operation: payload.operation,
    source_refs: payload.source_refs,
    source_digests: payload.source_digests,
    output_candidate: payload.output_candidate,
    claims_preserved: payload.claims_preserved,
    claims_omitted: payload.claims_omitted,
    preserved_claims: payload.preserved_claims,
    omitted_claims: payload.omitted_claims,
    conflicts: payload.conflicts,
    confidence: payload.confidence,
    policy_version: payload.policy_version,
    impact: payload.impact,
    impact_scope_counts: payload.impact_scope_counts,
    estimated_token_delta: payload.estimated_token_delta,
    authorization: payload.authorization,
    blocked_reason: payload.blocked_reason,
  };
  plan.plan_id = digestOf(stableStringify(payload));
  return plan;
}

// ─── planConsolidate ─────────────────────────────────────────────────────────
// 扫描 since 之后的记忆条目，按冲突键分组；组内内容归一化后不一致的记为冲突候选。
function planConsolidate(options) {
  const opts = options || {};
  const projectRoot = opts.projectRoot;
  const since = opts.since;
  const policyVersion = opts.policyVersion || DEFAULT_POLICY_VERSION;

  const entries = selectBySince(listEntries(projectRoot), since);
  const groups = groupByConflictKey(entries);

  const conflicts = [];
  const claimsPreserved = [];
  const claimsOmitted = [];
  const sourceRefs = [];
  const sourceDigests = [];
  const candidateGroups = [];
  const protectedIds = [];
  let tokenBefore = 0;
  let tokenAfter = 0;

  for (const [key, members] of groups) {
    if (members.length < 2) continue;
    const sorted = members.slice().sort(byId);

    tokenBefore += sorted.reduce((acc, entry) => acc + estimateTokens(entry.content), 0);
    tokenAfter += estimateTokens(mergedContentOf(sorted));

    for (const entry of sorted) {
      const ref = entryRef(entry);
      sourceRefs.push(ref);
      sourceDigests.push({ ref: ref, digest: entryDigest(entry) });
      claimsPreserved.push(claimLine(entry));

      const reasons = protectionReasons(entry);
      if (reasons.length > 0) {
        if (!protectedIds.includes(entry.memory_id)) protectedIds.push(entry.memory_id);
        conflicts.push({
          rule: "protected_entry_present",
          between: [entry.memory_id],
          detail: entry.memory_id + " protected: " + reasons.join(", "),
        });
      }
    }

    let divergent = false;
    const normalized = sorted.map((entry) => normalizeContent(entry.content));
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        if (normalized[i] === normalized[j]) continue;
        divergent = true;
        conflicts.push({
          rule: "consolidate_content_divergence",
          between: [sorted[i].memory_id, sorted[j].memory_id],
          detail:
            "normalized content differs between " +
            sorted[i].memory_id +
            " and " +
            sorted[j].memory_id +
            "; merge candidate only, not a conclusion",
        });
      }
    }

    for (let i = 0; i < sorted.length; i += 1) {
      const duplicate = normalized.filter((value) => value === normalized[i]).length > 1;
      if (duplicate) {
        claimsOmitted.push(
          sorted[i].memory_id + ": duplicate claim omitted by consolidation (identical normalized content)"
        );
      } else if (divergent) {
        claimsOmitted.push(
          sorted[i].memory_id +
            ": divergent detail omitted from merged candidate: " +
            truncate(normalized[i], SUMMARY_LIMIT)
        );
      }
    }

    candidateGroups.push({
      conflict_key: key,
      type: sorted[0].type,
      scope: resolveScope(sorted[0]),
      tags: mergedTagsOf(sorted),
      title: "consolidated: " + truncate(sorted[0].title, SUMMARY_LIMIT),
      content: mergedContentOf(sorted),
      source_ids: sorted.map((entry) => entry.memory_id),
      candidate_only: true,
      conflict_candidate: divergent,
      note: "candidate only, not a conclusion; divergent claims require owner review",
    });
  }

  const outputCandidate =
    candidateGroups.length === 0
      ? null
      : {
          type: candidateGroups[0].type,
          scope: candidateGroups[0].scope,
          tags: candidateGroups[0].tags,
          title: candidateGroups[0].title,
          content: candidateGroups[0].content,
          source_ids: candidateGroups[0].source_ids,
          candidate_only: true,
          conflict_candidate: candidateGroups.some((group) => group.conflict_candidate),
          note: "candidate only, not a conclusion; divergent claims require owner review",
          groups: candidateGroups,
        };

  const includedEntries = entries.filter((entry) =>
    candidateGroups.some((group) => group.source_ids.includes(entry.memory_id))
  );
  const included = includedEntries.length;

  return buildPlan({
    operation: "consolidate",
    sourceRefs: sourceRefs,
    sourceDigests: sourceDigests,
    outputCandidate: outputCandidate,
    claimsPreserved: claimsPreserved,
    claimsOmitted: claimsOmitted,
    conflicts: conflicts,
    confidence: meanConfidence(includedEntries),
    scopeCounts: scopeCountsOf(includedEntries),
    policyVersion: policyVersion,
    impact: {
      affected_count: included,
      estimated_token_delta: tokenAfter - tokenBefore,
      layers_touched: [RETRIEVAL_LAYER],
    },
    authorization: {
      required: CONSOLIDATE_AUTHORIZATION,
      granted: false,
      authorization_ref: null,
    },
    blockedReason:
      protectedIds.length > 0 ? "protected entries present: " + protectedIds.join(", ") : null,
  });
}

// ─── planForget ─────────────────────────────────────────────────────────────
// 遗忘分级：L0 降权 / L1 抑制 / L2 归档 / L3 删除派生文件保留 tombstone。
function planForget(options) {
  const opts = options || {};
  const projectRoot = opts.projectRoot;
  const memoryIds = opts.memoryIds;
  const level = opts.level;
  const policyVersion = opts.policyVersion || DEFAULT_POLICY_VERSION;

  if (!Array.isArray(memoryIds) || memoryIds.length === 0) {
    throw makeError("ERR_INVALID_TARGETS", "planForget: memoryIds 必须为非空字符串数组");
  }
  for (const id of memoryIds) {
    if (typeof id !== "string" || id.length === 0) {
      throw makeError("ERR_INVALID_TARGETS", "planForget: memoryIds 必须为非空字符串数组");
    }
  }
  if (!FORGET_LEVELS.includes(level)) {
    throw makeError("ERR_INVALID_LEVEL", "planForget: level 必须为 L0/L1/L2/L3");
  }

  const index = new Map();
  for (const entry of listEntries(projectRoot)) index.set(entry.memory_id, entry);

  const conflicts = [];
  const claimsPreserved = [];
  const claimsOmitted = [];
  const sourceRefs = [];
  const sourceDigests = [];
  const affected = [];
  const blocked = [];
  const missing = [];
  const blockedDetails = [];

  for (const id of memoryIds) {
    const entry = index.get(id);
    if (!entry) {
      missing.push(id);
      conflicts.push({
        rule: "missing_target",
        between: [id],
        detail: id + " not found under .agent/memory",
      });
      continue;
    }

    const reasons = protectionReasons(entry);
    const reachesDestructive = level === "L2" || level === "L3";
    if (reachesDestructive && reasons.length > 0) {
      const detail = id + " blocked at " + level + ": " + reasons.join(", ");
      blocked.push(id);
      blockedDetails.push(detail);
      conflicts.push({
        rule: "protected_entry",
        between: [id],
        detail: detail,
      });
      continue;
    }

    affected.push(entry);
    const ref = entryRef(entry);
    sourceRefs.push(ref);
    sourceDigests.push({ ref: ref, digest: entryDigest(entry) });

    const suffix = level === "L0" ? " (decay weight applied, content unchanged)" : "";
    claimsPreserved.push(id + ": " + entry.content + suffix);
    claimsOmitted.push(id + ": " + FORGET_OMISSIONS[level]);
  }

  const effect = FORGET_EFFECTS[level];
  const affectedIds = affected.map((entry) => entry.memory_id);
  const tokenDelta =
    level === "L3"
      ? 0
      : -affected.reduce((acc, entry) => acc + estimateTokens(entry.content), 0);

  return buildPlan({
    operation: "forget",
    sourceRefs: sourceRefs,
    sourceDigests: sourceDigests,
    outputCandidate: {
      level: level,
      mutation_mode: "planned_only",
      targets: affectedIds,
      blocked_targets: blocked,
      missing_targets: missing,
      summary: level + " forget on " + affectedIds.length + " entries: " + effect,
      effects: [effect],
      note: "planned only, no mutation executed in P0",
    },
    claimsPreserved: claimsPreserved,
    claimsOmitted: claimsOmitted,
    conflicts: conflicts,
    confidence: meanConfidence(affected),
    scopeCounts: scopeCountsOf(affected),
    policyVersion: policyVersion,
    impact: {
      affected_count: affected.length,
      estimated_token_delta: tokenDelta,
      layers_touched:
        level === "L0" || level === "L1" ? [RETRIEVAL_LAYER] : [RETRIEVAL_LAYER, EVIDENCE_LAYER],
    },
    authorization: {
      required: FORGET_AUTHORIZATION,
      granted: false,
      authorization_ref: null,
    },
    blockedReason: blockedDetails.length > 0 ? blockedDetails.join("; ") : null,
  });
}

// ─── planReshape ────────────────────────────────────────────────────────────
// reshape 不原地覆盖，只标记 superseded_by。
function planReshape(options) {
  const opts = options || {};
  const projectRoot = opts.projectRoot;
  const operation = opts.operation;
  const targetIds = opts.targetIds;
  const policyVersion = opts.policyVersion || DEFAULT_POLICY_VERSION;

  if (!RESHAPE_OPERATIONS.includes(operation)) {
    throw makeError(
      "ERR_INVALID_OPERATION",
      "planReshape: operation 必须为 merge/split/retype/supersede/reweight"
    );
  }
  if (!Array.isArray(targetIds) || targetIds.length === 0) {
    throw makeError("ERR_INVALID_TARGETS", "planReshape: targetIds 必须为非空字符串数组");
  }
  for (const id of targetIds) {
    if (typeof id !== "string" || id.length === 0) {
      throw makeError("ERR_INVALID_TARGETS", "planReshape: targetIds 必须为非空字符串数组");
    }
  }
  if (operation === "merge" && targetIds.length < 2) {
    throw makeError("ERR_INVALID_TARGETS", "planReshape: merge 至少需要 2 个 target");
  }
  if (
    (operation === "retype" || operation === "reweight" || operation === "supersede") &&
    targetIds.length !== 1
  ) {
    throw makeError(
      "ERR_INVALID_TARGETS",
      "planReshape: " + operation + " 需要恰好 1 个 target"
    );
  }

  const index = new Map();
  for (const entry of listEntries(projectRoot)) index.set(entry.memory_id, entry);

  const conflicts = [];
  const claimsPreserved = [];
  const claimsOmitted = [];
  const sourceRefs = [];
  const sourceDigests = [];
  const existing = [];
  const missing = [];

  for (const id of targetIds) {
    const entry = index.get(id);
    if (!entry) {
      missing.push(id);
      conflicts.push({
        rule: "missing_target",
        between: [id],
        detail: id + " not found under .agent/memory",
      });
      continue;
    }
    existing.push(entry);
    const ref = entryRef(entry);
    sourceRefs.push(ref);
    sourceDigests.push({ ref: ref, digest: entryDigest(entry) });
    claimsPreserved.push(claimLine(entry));
    claimsOmitted.push(id + ": " + RESHAPE_OMISSIONS[operation]);
  }

  const byGroup = new Map();
  for (const entry of existing) {
    const key = conflictKey(entry);
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(entry);
  }
  for (const members of byGroup.values()) {
    for (let i = 0; i < members.length; i += 1) {
      for (let j = i + 1; j < members.length; j += 1) {
        if (normalizeContent(members[i].content) === normalizeContent(members[j].content)) continue;
        conflicts.push({
          rule: "reshape_content_divergence",
          between: [members[i].memory_id, members[j].memory_id],
          detail:
            "normalized content differs between " +
            members[i].memory_id +
            " and " +
            members[j].memory_id +
            "; reshape must not overwrite in place",
        });
      }
    }
  }

  const mainId = targetIds[0];
  const sumTokens = existing.reduce((acc, entry) => acc + estimateTokens(entry.content), 0);
  let tokenDelta = 0;
  if (operation === "merge") tokenDelta = estimateTokens(mergedContentOf(existing)) - sumTokens;
  if (operation === "supersede") tokenDelta = -sumTokens;

  const candidateContent =
    operation === "merge"
      ? mergedContentOf(existing)
      : operation === "supersede"
        ? "successor entry to be authored at apply time"
        : existing.length > 0
          ? existing[0].content
          : "";

  return buildPlan({
    operation: "reshape",
    sourceRefs: sourceRefs,
    sourceDigests: sourceDigests,
    outputCandidate: {
      operation: operation,
      mutation_mode: "non_in_place",
      superseded_by: mainId,
      superseded_by_role:
        operation === "supersede" ? "superseded_party" : "main_entry",
      target_ids: targetIds.slice(),
      existing_ids: existing.map((entry) => entry.memory_id),
      missing_ids: missing,
      candidate_title: "reshaped: " + mainId,
      candidate_content: candidateContent,
      note: "planned only, no mutation executed in P0; entry is marked, not overwritten",
    },
    claimsPreserved: claimsPreserved,
    claimsOmitted: claimsOmitted,
    conflicts: conflicts,
    confidence: meanConfidence(existing),
    scopeCounts: scopeCountsOf(existing),
    policyVersion: policyVersion,
    impact: {
      affected_count: existing.length,
      estimated_token_delta: tokenDelta,
      layers_touched: [RETRIEVAL_LAYER],
    },
    authorization: {
      required: RESHAPE_AUTHORIZATION,
      granted: false,
      authorization_ref: null,
    },
    blockedReason: missing.length > 0 ? "missing targets: " + missing.join(", ") : null,
  });
}

// ─── validatePlan ───────────────────────────────────────────────────────────
const REQUIRED_FIELDS = Object.freeze([
  "plan_version",
  "plan_id",
  "operation",
  "source_refs",
  "source_digests",
  "output_candidate",
  "claims_preserved",
  "claims_omitted",
  "preserved_claims",
  "omitted_claims",
  "conflicts",
  "confidence",
  "policy_version",
  "impact",
  "impact_scope_counts",
  "estimated_token_delta",
  "authorization",
  "blocked_reason",
]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validatePlan(plan) {
  const errors = [];
  if (!isPlainObject(plan)) {
    return { valid: false, errors: ["plan 必须是对象"] };
  }

  for (const field of REQUIRED_FIELDS) {
    if (!(field in plan)) errors.push("缺少必需字段: " + field);
  }

  if (plan.plan_version !== PLAN_VERSION) {
    errors.push('plan_version 必须是字符串 "1"');
  }
  if (typeof plan.plan_id !== "string" || !DIGEST_PATTERN.test(plan.plan_id)) {
    errors.push("plan_id 必须是 sha256: 前缀加 64 位小写十六进制");
  }
  if (!PLAN_OPERATIONS.includes(plan.operation)) {
    errors.push("operation 必须为 consolidate/forget/reshape");
  }
  if (!Array.isArray(plan.source_refs)) {
    errors.push("source_refs 必须是数组");
  }
  if (!Array.isArray(plan.source_digests)) {
    errors.push("source_digests 必须是数组");
  } else {
    plan.source_digests.forEach((item, index) => {
      if (!isPlainObject(item)) {
        errors.push("source_digests[" + index + "] 必须是对象");
        return;
      }
      if (typeof item.ref !== "string") {
        errors.push("source_digests[" + index + "].ref 必须是字符串");
      }
      if (typeof item.digest !== "string" || !DIGEST_PATTERN.test(item.digest)) {
        errors.push("source_digests[" + index + "].digest 必须是 sha256: 前缀加 64 位小写十六进制");
      }
    });
  }
  if (plan.output_candidate !== null && !isPlainObject(plan.output_candidate)) {
    errors.push("output_candidate 必须是对象或 null");
  }
  if (!Array.isArray(plan.claims_preserved)) errors.push("claims_preserved 必须是数组");
  if (!Array.isArray(plan.claims_omitted)) errors.push("claims_omitted 必须是数组");
  if (!Array.isArray(plan.preserved_claims)) errors.push("preserved_claims 必须是数组");
  if (!Array.isArray(plan.omitted_claims)) errors.push("omitted_claims 必须是数组");
  if (!Array.isArray(plan.conflicts)) {
    errors.push("conflicts 必须是数组");
  } else {
    plan.conflicts.forEach((item, index) => {
      if (!isPlainObject(item)) {
        errors.push("conflicts[" + index + "] 必须是对象");
        return;
      }
      if (typeof item.rule !== "string") {
        errors.push("conflicts[" + index + "].rule 必须是字符串");
      }
      if (!Array.isArray(item.between)) {
        errors.push("conflicts[" + index + "].between 必须是数组");
      } else {
        item.between.forEach((id) => {
          if (typeof id !== "string") {
            errors.push("conflicts[" + index + "].between 的元素必须是字符串");
          }
        });
      }
      if (typeof item.detail !== "string") {
        errors.push("conflicts[" + index + "].detail 必须是字符串");
      }
    });
  }
  if (
    typeof plan.confidence !== "number" ||
    !Number.isFinite(plan.confidence) ||
    plan.confidence < 0 ||
    plan.confidence > 1
  ) {
    errors.push("confidence 必须在 0..1 之间");
  }
  if (typeof plan.policy_version !== "string" || plan.policy_version.length === 0) {
    errors.push("policy_version 必须是非空字符串");
  }
  if (!isPlainObject(plan.impact)) {
    errors.push("impact 必须是对象");
  } else {
    if (!Number.isInteger(plan.impact.affected_count) || plan.impact.affected_count < 0) {
      errors.push("impact.affected_count 必须是非负整数");
    }
    if (
      typeof plan.impact.estimated_token_delta !== "number" ||
      !Number.isFinite(plan.impact.estimated_token_delta)
    ) {
      errors.push("impact.estimated_token_delta 必须是数字");
    }
    if (!Array.isArray(plan.impact.layers_touched)) {
      errors.push("impact.layers_touched 必须是数组");
    } else {
      plan.impact.layers_touched.forEach((layer) => {
        if (typeof layer !== "string") {
          errors.push("impact.layers_touched 的元素必须是字符串");
        }
      });
    }
  }
  if (!isPlainObject(plan.impact_scope_counts)) {
    errors.push("impact_scope_counts 必须是对象");
  }
  if (
    typeof plan.estimated_token_delta !== "number" ||
    !Number.isFinite(plan.estimated_token_delta)
  ) {
    errors.push("estimated_token_delta 必须是数字");
  }
  if (!isPlainObject(plan.authorization)) {
    errors.push("authorization 必须是对象");
  } else {
    if (typeof plan.authorization.required !== "string") {
      errors.push("authorization.required 必须是字符串");
    }
    if (typeof plan.authorization.granted !== "boolean") {
      errors.push("authorization.granted 必须是布尔值");
    }
    if (
      plan.authorization.authorization_ref !== null &&
      typeof plan.authorization.authorization_ref !== "string"
    ) {
      errors.push("authorization.authorization_ref 必须是字符串或 null");
    }
  }
  if (plan.blocked_reason !== null && typeof plan.blocked_reason !== "string") {
    errors.push("blocked_reason 必须是字符串或 null");
  }

  return { valid: errors.length === 0, errors: errors };
}

module.exports = {
  planConsolidate: planConsolidate,
  consolidateDryRun: planConsolidate,
  forgetDryRun: planForget,
  reshapeDryRun: planReshape,
  buildConsolidationPlan: planConsolidate,
  buildForgetPlan: planForget,
  buildReshapePlan: planReshape,
  planForget: planForget,
  planReshape: planReshape,
  validatePlan: validatePlan,
  _normalizeContent: normalizeContent,
  _estimateTokens: estimateTokens,
  _conflictKey: conflictKey,
  _stableStringify: stableStringify,
  _entryDigest: entryDigest,
};
