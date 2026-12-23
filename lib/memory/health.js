"use strict";

// ─── Memory Health (T-AML-001 P0) ─────────────────────────────────────────────
//
// Read-only health report over one project's memory corpus.
//
// Contract: .agent/artifacts/T-AML-001/003-health-contract.md
// Proposal: P-001-adaptive-memory-lifecycle-proposal.md (revision 2026-08-25-r1)
//
// Read scope (everything under <projectRoot>/.agent/memory/):
//   - episodic/ semantic/ procedural/  -> layer "retrieval"
//   - lifecycle/candidates/            -> layer "candidate"
//   - exchange/                        -> layer "exchange"
//
// This module never writes: it contains no write / rename / delete / mkdir
// API on purpose, because the P0 exit gate is "zero mutation of the memory
// store". The report also carries no wall-clock timestamp, so two runs over
// an unchanged corpus produce byte-identical output.

const fs = require("node:fs");
const path = require("node:path");
const { validate } = require("./schema-validator");
const { resolveScope } = require("./types");

const HEALTH_VERSION = "1";

const LAYER_EVIDENCE = "evidence";
const LAYER_CANDIDATE = "candidate";
const LAYER_RETRIEVAL = "retrieval";
const LAYER_EXCHANGE = "exchange";
const ALL_LAYERS = [LAYER_EVIDENCE, LAYER_CANDIDATE, LAYER_RETRIEVAL, LAYER_EXCHANGE];
const RETRIEVAL_DIRS = ["episodic", "semantic", "procedural"];

// Duplicate detection threshold: overlap coefficient of the non-baseline
// member against the slot baseline.
const DUPLICATE_OVERLAP_THRESHOLD = 0.5;

const MAX_SCHEMA_ERRORS = 500;
const SNIPPET_MAX = 80;
const CONTEXT_WINDOW = 30;

// Chinese function words stripped from single-character CJK tokens so that
// generic particles do not inflate the overlap coefficient.
const CJK_STOPWORDS = new Set([
  "的", "了", "是", "在", "和", "与", "为", "把", "被", "从", "到", "对", "就",
  "都", "也", "还", "而", "及", "或", "等", "这", "那", "其", "它", "们",
  "个", "上", "下", "中", "里", "没", "会", "可", "要", "说", "过", "地",
  "得", "着", "又", "再", "并", "但", "却", "已", "很", "更", "最", "只",
  "用", "让", "使", "给", "向", "于", "呢", "吗", "吧", "啊", "呀",
]);

// Sensitive-value patterns. The report never echoes a matched value: it is
// replaced by "<redacted:kind>".
const SENSITIVE_PATTERNS = [
  { kind: "email", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { kind: "cn-mobile", re: /(?<!\d)1[3-9]\d{9}(?!\d)/g },
  { kind: "cn-id-card", re: /(?<!\d)\d{17}[\dXx](?!\d)/g },
  { kind: "aws-access-key-id", re: /AKIA[0-9A-Z]{16}/g },
  { kind: "private-key-block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { kind: "bearer-token", re: /Bearer\s+[A-Za-z0-9\-._~+/]{20,}=*/g },
  {
    kind: "private-ip",
    re: /(?<!\d)(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?!\d)/g,
  },
];

const PRIVACY_NOTE =
  "正则命中只覆盖可识别的敏感值模式。占位文本（例如合成的示例地址、示例口令）"
  + "本身不构成真实敏感值，正则不会命中，因此 match_count 可能为 0。"
  + "本指标不能替代写入路径上的敏感拦截，只能作为语料体检的辅助信号。";

const CONFLICT_CAVEAT =
  "候选冲突仅表示同 type/scope/tags 组内归一化内容不一致，不等于语义矛盾判定；"
  + "P0 不做语义裁决，也不据此产生任何写操作。";

const DUPLICATE_METHOD = "baseline-alignment";

// ─── helpers ─────────────────────────────────────────────────────────────────

function round4(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10000) / 10000;
}

function tokenize(text) {
  if (text == null) return [];
  const lowered = String(text).toLowerCase();
  const runs = lowered.match(/[a-z0-9]+|[\u4e00-\u9fff]+/g) || [];
  const out = [];
  for (const run of runs) {
    if (/[\u4e00-\u9fff]/.test(run)) {
      for (const ch of Array.from(run)) {
        if (!CJK_STOPWORDS.has(ch)) out.push(ch);
      }
    } else if (run.length >= 3 || /\d/.test(run)) {
      out.push(run);
    }
  }
  return out;
}

function tokenSetOf(entry) {
  const set = new Set();
  for (const t of tokenize(entry.title)) set.add(t);
  for (const t of tokenize(entry.content)) set.add(t);
  return set;
}

function overlapCoefficient(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) {
    if (b.has(token)) shared += 1;
  }
  return shared / Math.min(a.size, b.size);
}

function normalizeContent(text) {
  if (text == null) return "";
  return String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function isExpired(entry, nowMs) {
  if (!entry) return false;
  if (entry.pinned) return false;
  if (!entry.expires_at) return false;
  const exp = Date.parse(entry.expires_at);
  if (Number.isNaN(exp)) return false;
  return exp < nowMs;
}

function compareItems(a, b) {
  if (a.layer !== b.layer) return a.layer < b.layer ? -1 : 1;
  if (a.memory_id !== b.memory_id) return a.memory_id < b.memory_id ? -1 : 1;
  return a.file < b.file ? -1 : a.file > b.file ? 1 : 0;
}

function normalizeNow(now) {
  if (now == null) return null;
  if (typeof now === "number") {
    if (!Number.isFinite(now)) {
      const err = new Error("health: invalid now value.");
      err.code = "ERR_INVALID_NOW";
      throw err;
    }
    return now;
  }
  if (typeof now === "string") {
    const parsed = Date.parse(now);
    if (Number.isNaN(parsed)) {
      const err = new Error(
        "health: invalid now value \"" + now + "\". Expected an ISO 8601 timestamp."
      );
      err.code = "ERR_INVALID_NOW";
      throw err;
    }
    return parsed;
  }
  const err = new Error("health: invalid now value.");
  err.code = "ERR_INVALID_NOW";
  throw err;
}

// ─── corpus loading (read only) ──────────────────────────────────────────────

function readJsonDir(dir) {
  const entries = [];
  const unreadable = [];
  let dirents = [];
  try {
    dirents = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    return { entries, unreadable };
  }
  const names = dirents
    .filter((d) => d.isFile() && d.name.endsWith(".json"))
    .map((d) => d.name)
    .sort();
  for (const name of names) {
    const file = path.join(dir, name);
    let data = null;
    try {
      data = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      unreadable.push(file);
      continue;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      unreadable.push(file);
      continue;
    }
    entries.push({ file, data });
  }
  return { entries, unreadable };
}

function loadCorpus(projectRoot) {
  const memoryRoot = path.join(projectRoot, ".agent", "memory");
  const items = [];
  const unreadable = [];

  for (const type of RETRIEVAL_DIRS) {
    const res = readJsonDir(path.join(memoryRoot, type));
    for (const e of res.entries) {
      items.push({ entry: e.data, layer: LAYER_RETRIEVAL, file: e.file, dirType: type });
    }
    for (const f of res.unreadable) unreadable.push(f);
  }

  const candidate = readJsonDir(path.join(memoryRoot, "lifecycle", "candidates"));
  for (const e of candidate.entries) {
    items.push({ entry: e.data, layer: LAYER_CANDIDATE, file: e.file, dirType: null });
  }
  for (const f of candidate.unreadable) unreadable.push(f);

  const exchange = readJsonDir(path.join(memoryRoot, "exchange"));
  for (const e of exchange.entries) {
    items.push({ entry: e.data, layer: LAYER_EXCHANGE, file: e.file, dirType: null });
  }
  for (const f of exchange.unreadable) unreadable.push(f);

  return { items, unreadable };
}

function describe(item) {
  const entry = item.entry;
  let type = "unknown";
  if (typeof entry.type === "string" && entry.type.length > 0) {
    type = entry.type;
  } else if (item.layer === LAYER_RETRIEVAL) {
    type = item.dirType;
  }
  const tags = Array.isArray(entry.tags)
    ? entry.tags.filter((t) => typeof t === "string")
    : [];
  const memoryId =
    typeof entry.memory_id === "string" && entry.memory_id.length > 0
      ? entry.memory_id
      : path.basename(item.file, ".json");
  return {
    entry,
    layer: item.layer,
    file: item.file,
    type,
    scope: resolveScope(entry),
    tags,
    memory_id: memoryId,
  };
}

// ─── schema resolution ───────────────────────────────────────────────────────

const BUILTIN_CONTRACT = {
  $schema: "http://json-schema.org/draft-07/schema#",
  title: "Memory Health builtin reduced contract",
  type: "object",
  required: ["memory_id", "type", "content", "created_at"],
  properties: {
    schema_version: { const: 1 },
    memory_id: { type: "string", pattern: "^MEM-[A-Za-z0-9][A-Za-z0-9._-]*$" },
    type: { type: "string", enum: ["episodic", "semantic", "procedural"] },
    content: { type: "string", minLength: 1 },
    created_at: { type: "string", format: "date-time" },
  },
};

function resolveSchema(projectRoot, schemaPath) {
  const candidates = [];
  if (schemaPath) candidates.push(path.resolve(schemaPath));
  candidates.push(
    path.resolve(__dirname, "..", "..", "templates", "_base", ".agent", "memory", "memory.schema.json")
  );
  candidates.push(path.join(projectRoot, ".agent", "memory", "memory.schema.json"));
  for (const candidate of candidates) {
    let parsed = null;
    try {
      parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
    } catch (error) {
      continue;
    }
    if (parsed && typeof parsed === "object") {
      return { schema: parsed, source: candidate, builtin: false };
    }
  }
  return { schema: BUILTIN_CONTRACT, source: "builtin_contract", builtin: true };
}

// ─── detectors ───────────────────────────────────────────────────────────────

function detectDuplicates(items) {
  const groups = new Map();
  for (const item of items) {
    const key = item.scope + "|" + item.tags.slice().sort().join(",");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const slots = [];
  let duplicateCount = 0;
  for (const key of Array.from(groups.keys()).sort()) {
    const members = groups.get(key);
    if (members.length < 2) continue;
    const sorted = members.slice().sort((a, b) => {
      const ca = Number(a.entry.confidence || 0);
      const cb = Number(b.entry.confidence || 0);
      if (cb !== ca) return cb - ca;
      if (a.memory_id !== b.memory_id) return a.memory_id < b.memory_id ? -1 : 1;
      return 0;
    });
    const baseline = sorted[0];
    const baselineTokens = tokenSetOf(baseline.entry);
    const overlaps = sorted.slice(1).map((member) => ({
      memory_id: member.memory_id,
      coefficient: round4(overlapCoefficient(tokenSetOf(member.entry), baselineTokens)),
    }));
    const redundant =
      overlaps.length > 0 &&
      overlaps.every((o) => o.coefficient >= DUPLICATE_OVERLAP_THRESHOLD);
    if (redundant) duplicateCount += sorted.length - 1;
    slots.push({
      key,
      scope: baseline.scope,
      tags: baseline.tags.slice().sort(),
      members: sorted.map((m) => m.memory_id),
      baseline: baseline.memory_id,
      overlaps,
      redundant,
    });
  }
  return { slots, duplicateCount };
}

function detectConflicts(items) {
  const groups = new Map();
  for (const item of items) {
    const key = item.type + "|" + item.scope + "|" + item.tags.slice().sort().join(",");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const pairs = [];
  for (const key of Array.from(groups.keys()).sort()) {
    const members = groups.get(key);
    if (members.length < 2) continue;
    for (let i = 0; i < members.length; i += 1) {
      for (let j = i + 1; j < members.length; j += 1) {
        const a = members[i];
        const b = members[j];
        if (normalizeContent(a.entry.content) === normalizeContent(b.entry.content)) continue;
        pairs.push({
          key,
          type: a.type,
          scope: a.scope,
          tags: a.tags.slice().sort(),
          a: a.memory_id,
          b: b.memory_id,
          reason: "同一 type/scope/tags 组内归一化内容不一致",
        });
      }
    }
  }
  return pairs;
}

function detectPrivacy(items) {
  const matches = [];
  for (const item of items) {
    const parts = [];
    if (typeof item.entry.title === "string") parts.push(item.entry.title);
    if (typeof item.entry.content === "string") parts.push(item.entry.content);
    const haystack = parts.join("\n");
    if (!haystack) continue;
    for (const pattern of SENSITIVE_PATTERNS) {
      const re = new RegExp(pattern.re.source, pattern.re.flags);
      let match = re.exec(haystack);
      while (match !== null) {
        matches.push({
          memory_id: item.memory_id,
          kind: pattern.kind,
          redaction: "<redacted:" + pattern.kind + ">",
          snippet: redactSnippet(haystack, match.index, match[0].length, pattern.kind),
        });
        if (match[0].length === 0) re.lastIndex += 1;
        match = re.exec(haystack);
      }
    }
  }
  return matches;
}

function redactSnippet(text, index, length, kind) {
  const token = "<redacted:" + kind + ">";
  const start = Math.max(0, index - CONTEXT_WINDOW);
  const end = Math.min(text.length, index + length + CONTEXT_WINDOW);
  const snippet = text.slice(start, index) + token + text.slice(index + length, end);
  return snippet.length > SNIPPET_MAX ? snippet.slice(0, SNIPPET_MAX) : snippet;
}

function detectOrphans(projectRoot, items) {
  const found = [];
  for (const item of items) {
    const entry = item.entry;
    const decision =
      typeof entry.source_decision_id === "string" && entry.source_decision_id.length > 0
        ? entry.source_decision_id
        : null;
    const run =
      typeof entry.source_run_id === "string" && entry.source_run_id.length > 0
        ? entry.source_run_id
        : null;
    const conversation =
      typeof entry.source_conversation_id === "string" && entry.source_conversation_id.length > 0
        ? entry.source_conversation_id
        : null;

    if (decision) {
      const target = path.join(projectRoot, ".agent", "decisions", decision + ".json");
      if (!fs.existsSync(target)) {
        found.push({ memory_id: item.memory_id, kind: "decision", ref: decision });
      }
    }
    if (run) {
      const runFile = path.join(projectRoot, ".agent", "runs", run + ".json");
      const runDir = path.join(projectRoot, ".agent", "runs", run);
      if (!fs.existsSync(runFile) && !fs.existsSync(runDir)) {
        found.push({ memory_id: item.memory_id, kind: "run", ref: run });
      }
    }
    if (conversation) {
      const target = path.join(projectRoot, ".agent", "conversations", conversation + ".json");
      if (!fs.existsSync(target)) {
        found.push({ memory_id: item.memory_id, kind: "conversation", ref: conversation });
      }
    }
  }
  return found;
}

// ─── entry point ─────────────────────────────────────────────────────────────

function health({ projectRoot, now = null, labels = null, schemaPath = null } = {}) {
  if (!projectRoot) {
    const err = new Error("health: projectRoot required");
    err.code = "ERR_PROJECT_ROOT_REQUIRED";
    throw err;
  }

  const root = path.resolve(projectRoot);
  const loaded = loadCorpus(root);
  const items = loaded.items.map(describe).sort(compareItems);
  const notes = [];

  const explicitNow = normalizeNow(now);
  let referenceMs = explicitNow;
  let referenceSource = "explicit";
  if (referenceMs == null) {
    let latest = null;
    for (const item of items) {
      for (const field of ["created_at", "updated_at"]) {
        const raw = item.entry[field];
        if (typeof raw !== "string") continue;
        const ts = Date.parse(raw);
        if (Number.isNaN(ts)) continue;
        if (latest == null || ts > latest) latest = ts;
      }
    }
    if (latest == null) {
      referenceMs = Date.parse("1970-01-01T00:00:00.000Z");
      referenceSource = "epoch";
      notes.push("语料为空，reference_time 退化为 epoch。");
    } else {
      referenceMs = latest;
      referenceSource = "corpus_latest";
    }
  }

  const byType = {};
  const byScope = {};
  const byLayer = {};
  for (const layer of ALL_LAYERS) byLayer[layer] = 0;
  for (const item of items) {
    byType[item.type] = (byType[item.type] || 0) + 1;
    byScope[item.scope] = (byScope[item.scope] || 0) + 1;
    byLayer[item.layer] = (byLayer[item.layer] || 0) + 1;
  }

  const duplicates = detectDuplicates(items);
  let duplicateRateLabeled = null;
  if (labels && typeof labels === "object") {
    const labeled = items.filter((item) =>
      Object.prototype.hasOwnProperty.call(labels, item.memory_id)
    );
    if (labeled.length > 0) {
      const labeledDup = detectDuplicates(labeled);
      duplicateRateLabeled = round4(labeledDup.duplicateCount / labeled.length);
    }
    notes.push(
      "duplicate_rate_labeled 基于带 labels 的条目子集计算；labels 由调用方旁路提供。"
    );
  } else {
    notes.push("未提供 labels，duplicate_rate_labeled 为 null。");
  }

  const conflicts = detectConflicts(items);

  const staleEntries = [];
  for (const item of items) {
    if (!isExpired(item.entry, referenceMs)) continue;
    staleEntries.push({
      memory_id: item.memory_id,
      type: item.type,
      scope: item.scope,
      expires_at: item.entry.expires_at,
      reason: "expired",
    });
  }

  const privacyMatches = detectPrivacy(items);
  const orphans = detectOrphans(root, items);

  const resolvedSchema = resolveSchema(root, schemaPath);
  const schemaErrors = [];
  let schemaValid = 0;
  for (const item of items) {
    const result = validate(item.entry, resolvedSchema.schema);
    if (result.valid) {
      schemaValid += 1;
      continue;
    }
    for (const err of result.errors) {
      if (schemaErrors.length >= MAX_SCHEMA_ERRORS) break;
      schemaErrors.push({
        memory_id: item.memory_id,
        layer: item.layer,
        path: err.path,
        keyword: err.keyword,
        message: err.message,
      });
    }
  }

  notes.push("health 为只读报告，本模块不包含任何写入、重命名或删除 API。");
  notes.push(
    "重复判定口径：按 scope + 排序后的 tags 分槽，组内以（confidence 降序、memory_id 升序）"
      + "首条为基线，其余成员与基线的 token 重叠系数全部不低于 "
      + DUPLICATE_OVERLAP_THRESHOLD
      + " 时整槽计为疑似冗余组，重复数按组大小减一累计。"
  );
  if (resolvedSchema.builtin) {
    notes.push("未找到 memory.schema.json，使用内置缩减契约，schema_source=builtin_contract。");
  }
  if (byLayer[LAYER_CANDIDATE] > 0 || byLayer[LAYER_EXCHANGE] > 0) {
    notes.push(
      "candidate / exchange 层由 lifecycle sidecar schema 治理，正文 schema 对其不适用，"
        + "其不合规项仅为信息性。"
    );
  }
  if (loaded.unreadable.length > 0) {
    notes.push(
      "有 " + loaded.unreadable.length + " 个 JSON 文件无法解析或不是对象，已跳过且未计入合规统计。"
    );
  }
  if (schemaErrors.length >= MAX_SCHEMA_ERRORS) {
    notes.push("schema 错误列表已截断到 " + MAX_SCHEMA_ERRORS + " 条。");
  }

  return {
    version: HEALTH_VERSION,
    reference_time: {
      iso: new Date(referenceMs).toISOString(),
      source: referenceSource,
    },
    totals: {
      total_entries: items.length,
      by_type: byType,
      by_scope: byScope,
      by_layer: byLayer,
    },
    duplicates: {
      duplicate_count: duplicates.duplicateCount,
      duplicate_rate: round4(items.length > 0 ? duplicates.duplicateCount / items.length : 0),
      duplicate_rate_labeled: duplicateRateLabeled,
      slots: duplicates.slots,
      method: DUPLICATE_METHOD,
    },
    conflicts: {
      candidate_count: conflicts.length,
      pairs: conflicts,
      caveat: CONFLICT_CAVEAT,
    },
    stale: {
      count: staleEntries.length,
      rate: round4(items.length > 0 ? staleEntries.length / items.length : 0),
      entries: staleEntries,
    },
    privacy: {
      match_count: privacyMatches.length,
      matches: privacyMatches,
      redaction: "<redacted:kind>",
      note: PRIVACY_NOTE,
    },
    orphans: {
      count: orphans.length,
      entries: orphans,
    },
    schema_compliance: {
      total: items.length,
      valid: schemaValid,
      invalid: items.length - schemaValid,
      errors: schemaErrors,
      schema_source: resolvedSchema.source,
    },
    notes,
  };
}

module.exports = {
  health,
  // exposed for tests
  _tokenize: tokenize,
  _overlapCoefficient: overlapCoefficient,
  _normalizeContent: normalizeContent,
  _detectDuplicates: detectDuplicates,
  _detectConflicts: detectConflicts,
};
