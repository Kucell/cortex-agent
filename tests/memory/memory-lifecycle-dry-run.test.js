"use strict";

// ─── Memory Lifecycle Dry-Run (P-001 P0) 测试 ─────────────────────────────────
//
// 覆盖：planConsolidate / planForget / planReshape / validatePlan 的契约，
// 以及 P0 零 mutation 的静态约束（源码不含写 API、不读 wall-clock）。
//
// 临时目录约定：按任务要求用 fs.mkdtempSync 在 lib/memory 下建 .tmp-test-*，
// 结束前逐个清理，不使用系统临时目录。

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { writeMemory } = require("../../lib/memory/store");
const dryRun = require("../../lib/memory/lifecycle/dry-run");

const TEMP_PARENT = path.join(__dirname, "..", "..", "lib", "memory");
const MODULE_PATH = path.join(TEMP_PARENT, "lifecycle", "dry-run.js");

const CREATED_ROOTS = [];

function makeProjectRoot() {
  const root = fs.mkdtempSync(path.join(TEMP_PARENT, ".tmp-test-"));
  CREATED_ROOTS.push(root);
  return root;
}

function makeEntry(overrides) {
  const base = {
    schema_version: "1",
    memory_id: "MEM-1",
    type: "semantic",
    title: "记忆标题",
    content: "记忆正文内容",
    tags: ["alpha"],
    scope: "project",
    pinned: false,
    confidence: 0.8,
    expires_at: null,
    created_at: "2026-08-01T00:00:00.000Z",
    updated_at: "2026-08-01T00:00:00.000Z",
    source: "manual",
    source_record_id: "rec-1",
  };
  return Object.assign(base, overrides || {});
}

function seed(projectRoot, entry) {
  writeMemory(projectRoot, entry.type, entry);
}

function cleanup(root) {
  fs.rmSync(root, { recursive: true, force: true });
}

const REQUIRED_PLAN_FIELDS = [
  "plan_version",
  "plan_id",
  "operation",
  "source_refs",
  "source_digests",
  "output_candidate",
  "claims_preserved",
  "claims_omitted",
  "conflicts",
  "confidence",
  "policy_version",
  "impact",
  "authorization",
  "blocked_reason",
];

test("planConsolidate 返回含全部必需字段的 plan", () => {
  const root = makeProjectRoot();
  try {
    seed(root, makeEntry({ memory_id: "MEM-1", content: "用户偏好中文回复" }));
    seed(
      root,
      makeEntry({
        memory_id: "MEM-2",
        content: "用户偏好中文回复",
        created_at: "2026-08-02T00:00:00.000Z",
      })
    );
    seed(
      root,
      makeEntry({
        memory_id: "MEM-3",
        content: "用户偏好英文回复",
        created_at: "2026-08-03T00:00:00.000Z",
      })
    );

    const plan = dryRun.planConsolidate({
      projectRoot: root,
      since: null,
      now: 1757000000000,
      policyVersion: "test@1",
    });

    for (const field of REQUIRED_PLAN_FIELDS) {
      assert.ok(field in plan, "plan 缺少字段: " + field);
    }
    assert.equal(plan.plan_version, "1");
    assert.equal(plan.operation, "consolidate");
    assert.match(plan.plan_id, /^sha256:[0-9a-f]{64}$/);
    assert.equal(plan.source_refs.length, 3);
    assert.equal(plan.source_digests.length, 3);
    assert.equal(typeof plan.source_digests[0].ref, "string");
    assert.match(plan.source_digests[0].digest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(plan.claims_preserved.length, 3);
    assert.ok(plan.output_candidate, "应有 output_candidate");
    assert.equal(plan.output_candidate.candidate_only, true);
    assert.equal(
      plan.conflicts.filter((item) => item.rule === "consolidate_content_divergence").length,
      2
    );
    assert.deepEqual(plan.impact.layers_touched, ["retrieval"]);
    assert.equal(plan.authorization.required, "owner approval required for memory consolidation");
    assert.equal(plan.authorization.granted, false);
    assert.equal(plan.authorization.authorization_ref, null);
    assert.equal(plan.blocked_reason, null);
    assert.equal(dryRun.validatePlan(plan).valid, true);
  } finally {
    cleanup(root);
  }
});

test("planForget L2 对 pinned 条目产生 blocked_reason，L0 不产生", () => {
  const root = makeProjectRoot();
  try {
    seed(root, makeEntry({ memory_id: "MEM-P", pinned: true, content: "受保护的记忆" }));
    seed(root, makeEntry({ memory_id: "MEM-N", content: "普通记忆" }));

    const l2 = dryRun.planForget({
      projectRoot: root,
      memoryIds: ["MEM-P", "MEM-N"],
      level: "L2",
      now: 1757000000000,
      policyVersion: "test@1",
    });
    assert.ok(l2.blocked_reason, "L2 应给出 blocked_reason");
    assert.match(l2.blocked_reason, /MEM-P/);
    assert.match(l2.blocked_reason, /pinned/);
    assert.equal(l2.impact.affected_count, 1);
    assert.deepEqual(l2.impact.layers_touched, ["retrieval", "evidence"]);
    assert.equal(l2.output_candidate.effects[0], "entry moved to archive layer, body file retained");
    assert.ok(
      l2.conflicts.some((item) => item.rule === "protected_entry"),
      "应记录 protected_entry 冲突"
    );

    const l0 = dryRun.planForget({
      projectRoot: root,
      memoryIds: ["MEM-P", "MEM-N"],
      level: "L0",
      now: 1757000000000,
      policyVersion: "test@1",
    });
    assert.equal(l0.blocked_reason, null);
    assert.equal(l0.impact.affected_count, 2);
    assert.deepEqual(l0.impact.layers_touched, ["retrieval"]);
    assert.equal(l0.output_candidate.effects[0], "decay weight applied, content unchanged");
    assert.ok(
      l0.claims_preserved.some((line) => line.indexOf("decay weight applied, content unchanged") > -1)
    );
  } finally {
    cleanup(root);
  }
});

test("planForget L3 对 scope=user / type=procedural / 决策派生条目产生 blocked_reason", () => {
  const root = makeProjectRoot();
  try {
    seed(root, makeEntry({ memory_id: "MEM-U", scope: "user", content: "用户私有偏好" }));
    seed(root, makeEntry({ memory_id: "MEM-P", type: "procedural", content: "操作流程" }));
    seed(
      root,
      makeEntry({ memory_id: "MEM-D", source_decision_id: "DEC-1", content: "决策派生记忆" })
    );

    const l3 = dryRun.planForget({
      projectRoot: root,
      memoryIds: ["MEM-U", "MEM-P", "MEM-D"],
      level: "L3",
      now: 1757000000000,
      policyVersion: "test@1",
    });
    assert.ok(l3.blocked_reason, "L3 应给出 blocked_reason");
    assert.match(l3.blocked_reason, /scope=user/);
    assert.match(l3.blocked_reason, /type=procedural/);
    assert.match(l3.blocked_reason, /decision-derived/);
    assert.equal(l3.impact.affected_count, 0);
    assert.deepEqual(l3.impact.layers_touched, ["retrieval", "evidence"]);
    assert.equal(l3.output_candidate.effects[0], "derived body removed, tombstone sidecar retained");
    assert.equal(l3.impact.estimated_token_delta, 0);

    const l1 = dryRun.planForget({
      projectRoot: root,
      memoryIds: ["MEM-U", "MEM-P", "MEM-D"],
      level: "L1",
      now: 1757000000000,
      policyVersion: "test@1",
    });
    assert.equal(l1.blocked_reason, null);
    assert.equal(l1.impact.affected_count, 3);
    assert.equal(l1.output_candidate.effects[0], "entry marked suppressed, excluded from default recall");
  } finally {
    cleanup(root);
  }
});

test("planForget 对空目标抛 ERR_INVALID_TARGETS，缺失目标记 missing_target", () => {
  const root = makeProjectRoot();
  try {
    seed(root, makeEntry({ memory_id: "MEM-1" }));
    assert.throws(
      () =>
        dryRun.planForget({
          projectRoot: root,
          memoryIds: [],
          level: "L1",
          now: 0,
          policyVersion: "test@1",
        }),
      (err) => err.code === "ERR_INVALID_TARGETS"
    );

    const plan = dryRun.planForget({
      projectRoot: root,
      memoryIds: ["MEM-1", "MEM-X"],
      level: "L1",
      now: 0,
      policyVersion: "test@1",
    });
    assert.ok(plan.conflicts.some((item) => item.rule === "missing_target"));
    assert.equal(plan.impact.affected_count, 1);
  } finally {
    cleanup(root);
  }
});

test("planReshape 非法 operation 抛 ERR_INVALID_OPERATION，merge 目标不足抛 ERR_INVALID_TARGETS", () => {
  const root = makeProjectRoot();
  try {
    seed(root, makeEntry({ memory_id: "MEM-1", content: "第一条记忆" }));
    seed(root, makeEntry({ memory_id: "MEM-2", content: "第二条记忆" }));

    assert.throws(
      () =>
        dryRun.planReshape({
          projectRoot: root,
          operation: "rename",
          targetIds: ["MEM-1"],
          now: 0,
          policyVersion: "test@1",
        }),
      (err) => err.code === "ERR_INVALID_OPERATION"
    );
    assert.throws(
      () =>
        dryRun.planReshape({
          projectRoot: root,
          operation: "merge",
          targetIds: ["MEM-1"],
          now: 0,
          policyVersion: "test@1",
        }),
      (err) => err.code === "ERR_INVALID_TARGETS"
    );
    assert.throws(
      () =>
        dryRun.planReshape({
          projectRoot: root,
          operation: "merge",
          targetIds: [],
          now: 0,
          policyVersion: "test@1",
        }),
      (err) => err.code === "ERR_INVALID_TARGETS"
    );
    assert.throws(
      () =>
        dryRun.planReshape({
          projectRoot: root,
          operation: "retype",
          targetIds: ["MEM-1", "MEM-2"],
          now: 0,
          policyVersion: "test@1",
        }),
      (err) => err.code === "ERR_INVALID_TARGETS"
    );

    const plan = dryRun.planReshape({
      projectRoot: root,
      operation: "merge",
      targetIds: ["MEM-1", "MEM-2"],
      now: 0,
      policyVersion: "test@1",
    });
    assert.equal(plan.operation, "reshape");
    assert.equal(plan.output_candidate.mutation_mode, "non_in_place");
    assert.equal(plan.output_candidate.superseded_by, "MEM-1");
    assert.ok(plan.claims_omitted.length > 0);
    assert.ok(
      plan.conflicts.some((item) => item.rule === "reshape_content_divergence"),
      "内容不同的同组 target 应记 reshape_content_divergence"
    );
    assert.equal(plan.authorization.required, "owner approval required for memory reshape");
    assert.equal(dryRun.validatePlan(plan).valid, true);
  } finally {
    cleanup(root);
  }
});

test("validatePlan 对缺字段或坏 digest 的 plan 返回 valid=false 并给出 errors", () => {
  const root = makeProjectRoot();
  try {
    seed(root, makeEntry({ memory_id: "MEM-1" }));
    const plan = dryRun.planForget({
      projectRoot: root,
      memoryIds: ["MEM-1"],
      level: "L1",
      now: 0,
      policyVersion: "test@1",
    });
    assert.equal(dryRun.validatePlan(plan).valid, true);

    const missingField = Object.assign({}, plan);
    delete missingField.impact;
    const missingResult = dryRun.validatePlan(missingField);
    assert.equal(missingResult.valid, false);
    assert.ok(missingResult.errors.length > 0);

    const badDigest = Object.assign({}, plan, {
      source_digests: [{ ref: "memory:semantic/MEM-1", digest: "sha256:not-hex" }],
    });
    const digestResult = dryRun.validatePlan(badDigest);
    assert.equal(digestResult.valid, false);
    assert.ok(digestResult.errors.length > 0);

    const badPlanId = Object.assign({}, plan, { plan_id: "plain-id" });
    assert.equal(dryRun.validatePlan(badPlanId).valid, false);

    const badConfidence = Object.assign({}, plan, { confidence: 1.5 });
    assert.equal(dryRun.validatePlan(badConfidence).valid, false);
  } finally {
    cleanup(root);
  }
});

test("plan_id 确定性：同参数两次调用 plan_id 相同", () => {
  const root = makeProjectRoot();
  try {
    seed(root, makeEntry({ memory_id: "MEM-1", content: "用户偏好中文回复" }));
    seed(root, makeEntry({ memory_id: "MEM-2", content: "用户偏好英文回复" }));

    const first = dryRun.planConsolidate({
      projectRoot: root,
      since: null,
      now: 1757000000000,
      policyVersion: "test@1",
    });
    const second = dryRun.planConsolidate({
      projectRoot: root,
      since: null,
      now: 1757000099000,
      policyVersion: "test@1",
    });
    assert.equal(first.plan_id, second.plan_id);

    const forgetFirst = dryRun.planForget({
      projectRoot: root,
      memoryIds: ["MEM-1"],
      level: "L1",
      now: 1757000000000,
      policyVersion: "test@1",
    });
    const forgetSecond = dryRun.planForget({
      projectRoot: root,
      memoryIds: ["MEM-1"],
      level: "L1",
      now: 1757000099000,
      policyVersion: "test@1",
    });
    assert.equal(forgetFirst.plan_id, forgetSecond.plan_id);
  } finally {
    cleanup(root);
  }
});

test("dry-run 源码不含写 API 与 wall-clock 调用", () => {
  const source = fs.readFileSync(MODULE_PATH, "utf8");
  const forbiddenApis = [
    "writeFileSync",
    "renameSync",
    "unlinkSync",
    "mkdirSync",
    "writeFile",
    "appendFileSync",
    "appendFile",
    "rmSync",
    "cpSync",
  ];
  for (const api of forbiddenApis) {
    assert.equal(source.indexOf(api), -1, "源码不应包含写 API: " + api);
  }
  assert.equal(source.indexOf("Date.now("), -1, "源码不应调用 Date.now(");
  assert.equal(/new Date\s*\(/.test(source), false, "源码不应使用无参 new Date(");
});

test("导出别名齐全且 plan 含 P0 契约字段", () => {
  const root = makeProjectRoot();
  try {
    seed(root, makeEntry({ memory_id: "MEM-1", content: "别名导出检查" }));
    seed(root, makeEntry({ memory_id: "MEM-2", content: "别名导出检查二" }));

    for (const name of [
      "consolidateDryRun",
      "forgetDryRun",
      "reshapeDryRun",
      "buildConsolidationPlan",
      "buildForgetPlan",
      "buildReshapePlan",
    ]) {
      assert.equal(typeof dryRun[name], "function", "缺少导出: " + name);
    }

    const plan = dryRun.consolidateDryRun({
      projectRoot: root,
      since: null,
      now: 1757000000000,
      policyVersion: "test@1",
    });

    assert.ok(Array.isArray(plan.source_refs));
    assert.ok(Array.isArray(plan.source_digests));
    assert.equal(typeof plan.source_digests[0].ref, "string");
    assert.match(plan.source_digests[0].digest, /^sha256:[0-9a-f]{64}$/);
    assert.ok(Array.isArray(plan.preserved_claims));
    assert.ok(Array.isArray(plan.omitted_claims));
    assert.ok(Array.isArray(plan.conflicts));
    assert.equal(typeof plan.policy_version, "string");
    assert.equal(typeof plan.impact_scope_counts, "object");
    assert.equal(plan.impact_scope_counts.semantic, 2);
    assert.equal(typeof plan.estimated_token_delta, "number");
    assert.deepEqual(plan.preserved_claims, plan.claims_preserved);
    assert.deepEqual(plan.omitted_claims, plan.claims_omitted);
    assert.equal(plan.estimated_token_delta, plan.impact.estimated_token_delta);
    assert.equal(dryRun.validatePlan(plan).valid, true);
  } finally {
    cleanup(root);
  }
});

test("临时目录已清理", () => {
  for (const root of CREATED_ROOTS) {
    assert.equal(fs.existsSync(root), false, "临时目录未清理: " + root);
  }
});
