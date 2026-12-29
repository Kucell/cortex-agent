"use strict";

// ─── T-AML-001 P0 收口测试 ────────────────────────────────────────────────────
//
// 覆盖 P0 的四条硬门禁：
//   1. dry-run 只读：运行前后记忆树 digest 一致，且 plan 通过 validatePlan；
//   2. dry-run.js / health.js 源码级不含任何写 API；
//   3. health 只读：两次输出一致，且工作区快照前后一致；
//   4. 基线可复算：语料覆盖 8 类各 >=3 条，总量 >=24 条；两次基线数值一致。
//
// 临时目录约定：全部为进程内一次性目录（os.tmpdir + mkdtempSync），
// 在同一个顶层命令内创建并于 after() 中删除，符合
// .agent/rules/runtime-artifacts-location.md「进程管道用 OS 临时目录」。

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const { writeMemory } = require("../../lib/memory/store");
const { health } = require("../../lib/memory/health");
const dryRun = require("../../lib/memory/lifecycle/dry-run");
const baseline = require("../../scripts/memory-lifecycle-baseline");

const REPO_ROOT = path.join(__dirname, "..", "..");
const FIXTURES_DIR = path.join(REPO_ROOT, "benchmarks", "memory-lifecycle", "fixtures");
const FIXTURES_FILE = path.join(FIXTURES_DIR, "fixtures.v1.json");

const TEMP_ROOTS = [];

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TEMP_ROOTS.push(dir);
  return dir;
}

test.after(() => {
  for (const dir of TEMP_ROOTS) {
    fs.rmSync(dir, { recursive: true, force: true });
    assert.equal(fs.existsSync(dir), false, "临时目录未清理: " + dir);
  }
});

// ── 通用工具 ─────────────────────────────────────────────────────────────────

// 目录树摘要。symlink 一律按「文件」计（只哈希链接目标字符串），不跟随。
function digestTree(root, excluded) {
  const skip = new Set(excluded || []);
  const hash = crypto.createHash("sha256");

  function walk(dir, rel) {
    let items;
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const item of items) {
      const childRel = rel ? rel + "/" + item.name : item.name;
      if (skip.has(childRel)) continue;
      const abs = path.join(dir, item.name);
      if (item.isSymbolicLink()) {
        let target = "";
        try {
          target = fs.readlinkSync(abs);
        } catch {
          target = "<unreadable>";
        }
        hash.update("L\0" + childRel + "\0" + target + "\0");
      } else if (item.isDirectory()) {
        hash.update("D\0" + childRel + "\0");
        walk(abs, childRel);
      } else if (item.isFile()) {
        hash.update("F\0" + childRel + "\0");
        hash.update(fs.readFileSync(abs));
        hash.update("\0");
      }
    }
  }

  walk(root, "");
  return hash.digest("hex");
}

function memoryTreeDigest(projectRoot) {
  return digestTree(path.join(projectRoot, ".agent", "memory"), []);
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

function seedCorpus(projectRoot) {
  const entries = [
    makeEntry({
      memory_id: "MEM-SEM-001",
      type: "semantic",
      title: "构建产物目录",
      content: "本仓库统一构建产物目录是 build-out，所有构建任务都把产物写入 build-out。",
      tags: ["build-output"],
    }),
    makeEntry({
      memory_id: "MEM-SEM-002",
      type: "semantic",
      title: "构建产物目录（重复事实）",
      content: "本仓库统一构建产物目录是 build-out，所有构建任务都把产物写入 build-out，仓库根目录不存放构建产物。",
      tags: ["build-output", "artifact-dir"],
    }),
    makeEntry({
      memory_id: "MEM-EPI-001",
      type: "episodic",
      title: "一次临时维护窗口",
      content: "2026-08-12 临时维护窗口用于升级依赖，仅当天有效，不作为长期约定。",
      tags: ["maintenance"],
      confidence: 0.6,
    }),
    makeEntry({
      memory_id: "MEM-PRO-001",
      type: "procedural",
      title: "提交流程",
      content: "提交前先跑一遍测试，测试通过后再创建合并请求。",
      tags: ["workflow"],
    }),
  ];
  for (const entry of entries) writeMemory(projectRoot, entry.type, entry);
  return entries;
}

// ── 1. dry-run 零 mutation + plan 合法 ───────────────────────────────────────

test("dry-run: 运行前后记忆树 digest 一致", () => {
  const projectRoot = makeTempDir("t-aml-001-dryrun-");
  seedCorpus(projectRoot);

  const before = memoryTreeDigest(projectRoot);
  dryRun.planConsolidate({ projectRoot, since: "2026-01-01T00:00:00.000Z" });
  dryRun.planForget({ projectRoot, memoryIds: ["MEM-EPI-001"], level: "L1" });
  dryRun.planReshape({ projectRoot, operation: "merge", targetIds: ["MEM-SEM-001", "MEM-SEM-002"] });
  const after = memoryTreeDigest(projectRoot);

  assert.equal(before, after, "dry-run 改变了记忆树");
});

test("dry-run: 三类 plan 均通过 validatePlan", () => {
  const projectRoot = makeTempDir("t-aml-001-validate-");
  seedCorpus(projectRoot);

  const consolidate = dryRun.planConsolidate({ projectRoot, since: "2026-01-01T00:00:00.000Z" });
  const forget = dryRun.planForget({ projectRoot, memoryIds: ["MEM-EPI-001"], level: "L1" });
  const reshape = dryRun.planReshape({ projectRoot, operation: "merge", targetIds: ["MEM-SEM-001", "MEM-SEM-002"] });

  for (const plan of [consolidate, forget, reshape]) {
    const result = dryRun.validatePlan(plan);
    assert.equal(result.valid, true, "plan 未通过校验: " + JSON.stringify(result.errors));
    assert.deepEqual(result.errors, []);
    assert.equal(plan.authorization.granted, false);
    assert.equal(typeof plan.authorization.required, "string");
  }
});

// ── 2. 源码级无写 API ───────────────────────────────────────────────────────

test("只读模块源码级断言：不含任何写 API", () => {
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
  const sources = [
    path.join(REPO_ROOT, "lib", "memory", "lifecycle", "dry-run.js"),
    path.join(REPO_ROOT, "lib", "memory", "health.js"),
  ];
  for (const file of sources) {
    const source = fs.readFileSync(file, "utf8");
    for (const api of forbiddenApis) {
      assert.equal(source.indexOf(api), -1, file + " 出现写 API: " + api);
    }
  }
});

// ── 3. health 只读 ───────────────────────────────────────────────────────────

test("health: 两次输出完全一致", () => {
  const projectRoot = makeTempDir("t-aml-001-health-");
  seedCorpus(projectRoot);
  const first = health({ projectRoot: projectRoot });
  const second = health({ projectRoot: projectRoot });
  assert.deepEqual(first, second);
  assert.equal(typeof first.version, "string");
  assert.equal(typeof first.totals.total_entries, "number");
});

test("health: 真实仓库语料可生成结构完整的报告", () => {
  const report = health({ projectRoot: REPO_ROOT });
  assert.equal(typeof report.version, "string");
  assert.equal(typeof report.totals.total_entries, "number");
});

test("health: 运行前后工作区快照一致（排除运行时易变目录）", () => {
  const projectRoot = makeTempDir("t-aml-001-health-snapshot-");
  seedCorpus(projectRoot);
  const excluded = [
    ".agent/runtime-continuity",
    ".agent/locks",
    ".agent/artifacts",
    ".agent/debug/temp",
    ".git",
    "node_modules",
  ];
  const before = digestTree(projectRoot, excluded);
  health({ projectRoot: projectRoot });
  const after = digestTree(projectRoot, excluded);
  assert.equal(before, after, "health 改变了工作区");
});

test("快照排除规则：被排除目录内的变化不改变摘要", () => {
  const root = makeTempDir("t-aml-001-snapshot-");
  fs.mkdirSync(path.join(root, ".agent", "locks"), { recursive: true });
  fs.mkdirSync(path.join(root, ".agent", "runtime-continuity"), { recursive: true });
  fs.writeFileSync(path.join(root, "keep.txt"), "stable", "utf8");
  fs.writeFileSync(path.join(root, ".agent", "locks", "a.lock"), "1", "utf8");

  const excluded = [".agent/runtime-continuity", ".agent/locks"];
  const before = digestTree(root, excluded);
  fs.writeFileSync(path.join(root, ".agent", "locks", "a.lock"), "2", "utf8");
  fs.writeFileSync(path.join(root, ".agent", "runtime-continuity", "log"), "x", "utf8");
  const after = digestTree(root, excluded);

  assert.equal(before, after);

  fs.writeFileSync(path.join(root, "keep.txt"), "changed", "utf8");
  assert.notEqual(digestTree(root, excluded), after, "非排除文件的变化必须体现到摘要");
});

// ── 4. 基线可复算 ────────────────────────────────────────────────────────────

test("fixtures: 8 类各不少于 3 条，总量不少于 24 条", () => {
  const fixtures = JSON.parse(fs.readFileSync(FIXTURES_FILE, "utf8"));
  const counts = new Map();
  for (const fixture of fixtures.fixtures) {
    counts.set(fixture.category, (counts.get(fixture.category) || 0) + 1);
  }
  assert.equal(counts.size, 8, "语料类别数不是 8: " + JSON.stringify([...counts.keys()]));
  for (const [category, count] of counts) {
    assert.ok(count >= 3, "类别 " + category + " 仅 " + count + " 条，少于 3 条");
  }
  assert.ok(fixtures.fixtures.length >= 24, "语料总量不足 24 条");
});

test("baseline: 两次运行数值一致，且与已落盘报告一致", () => {
  const temp = makeTempDir("t-aml-001-baseline-");
  // 零写入校验的对象是一棵隔离的记忆树。真实 .agent/memory/ 树会被并行运行的
  // 其它测试写入，用它做前后 digest 比对会让本用例出现与实现无关的抖动。
  const memoryRoot = path.join(temp, "memory-root");
  fs.mkdirSync(path.join(memoryRoot, "semantic"), { recursive: true });
  fs.writeFileSync(
    path.join(memoryRoot, "semantic", "MEM-SEED-001.json"),
    JSON.stringify({ memory_id: "MEM-SEED-001", type: "semantic" }) + "\n",
    "utf8"
  );
  const runOnce = function (index) {
    return baseline.run({
      fixtures_dir: FIXTURES_DIR,
      out_json: path.join(temp, "report-" + index + ".json"),
      out_md: path.join(temp, "report-" + index + ".md"),
      sandbox_root: path.join(temp, "sandbox-" + index),
      memory_root: memoryRoot,
      keep_sandbox: false,
      only: null,
      stdout: false,
    }).report;
  };

  const first = runOnce(1);
  const second = runOnce(2);
  assert.deepEqual(first.metrics, second.metrics);
  assert.deepEqual(first.per_query, second.per_query);
  assert.deepEqual(first.per_category, second.per_category);
  assert.deepEqual(first.health_report, second.health_report);
  assert.equal(first.zero_mutation.verified, true);
  assert.equal(first.zero_mutation.root, memoryRoot);

  const archived = path.join(REPO_ROOT, ".agent", "artifacts", "T-AML-001", "baseline-report.json");
  if (fs.existsSync(archived)) {
    const onDisk = JSON.parse(fs.readFileSync(archived, "utf8"));
    assert.deepEqual(first.metrics, onDisk.metrics, "与已落盘基线报告的数值不一致");
  }
});

test("baseline: 默认零写入校验目标是真实 .agent/memory 树", () => {
  const options = baseline.parseArgs([]);
  assert.equal(path.resolve(options.memory_root), path.resolve(baseline.REAL_MEMORY_ROOT));
  assert.equal(
    path.resolve(options.memory_root),
    path.resolve(REPO_ROOT, ".agent", "memory")
  );
});

