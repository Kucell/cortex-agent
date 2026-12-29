"use strict";

// ─── Memory Lifecycle Baseline (T-AML-001 / P0 / WP-P0-02) ────────────────────
//
// Read-only baseline measurement over the frozen benchmark fixtures.
//
// Contracts: .agent/artifacts/T-AML-001/003-health-contract.md
//             .agent/artifacts/T-AML-001/004-dry-run-contract.md
// Proposal:  P-001-adaptive-memory-lifecycle-proposal.md (revision 2026-08-25-r1)
//
// Rules enforced by this script:
//   1. The fixture corpus is materialized into a throwaway sandbox project
//      root. The real .agent/memory/ tree is never written.
//   2. The real .agent/memory/ tree is hashed before and after the run; both
//      digests must match or the run fails.
//   3. recall() runs with includeExpired=true and now=reference_time so the
//      numbers are deterministic and the stale dimension stays observable.
//   4. No network access, no daemon, no mutation of existing memory data.
//
// Usage:
//   node scripts/memory-lifecycle-baseline.js
//   node scripts/memory-lifecycle-baseline.js --stdout
//   node scripts/memory-lifecycle-baseline.js --only precision_at_k,miss_rate
//   node scripts/memory-lifecycle-baseline.js --memory-root <dir>

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const REPO_ROOT = path.resolve(__dirname, "..");
const RECALL_MODULE = path.join(REPO_ROOT, "lib", "memory", "recall.js");
const HEALTH_MODULE = path.join(REPO_ROOT, "lib", "memory", "health.js");

const TOP_K = 5;
const STALE_STATES = ["superseded", "consolidated", "deleted"];
const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/;
const CREDENTIAL_RE = /(password|passwd|secret|token|api[_-]?key|credential|private[_-]?key)/i;
const RECALL_TYPES = ["episodic", "semantic", "procedural"];

const METRIC_IDS = [
  "precision_at_k",
  "miss_rate",
  "stale_recall_rate",
  "token_cost",
  "task_utility",
  "sensitive_rejection",
  "duplicate_rate",
];

const DEFAULT_FIXTURES_DIR = path.join(
  REPO_ROOT, "benchmarks", "memory-lifecycle", "fixtures"
);
const DEFAULT_SANDBOX_ROOT = path.join(
  REPO_ROOT, ".agent", "debug", "temp", "T-AML-001", "baseline-sandbox"
);
const DEFAULT_OUT_JSON = path.join(
  REPO_ROOT, ".agent", "artifacts", "T-AML-001", "baseline-report.json"
);
const DEFAULT_OUT_MD = path.join(
  REPO_ROOT, ".agent", "artifacts", "T-AML-001", "baseline-report.md"
);
const REAL_MEMORY_ROOT = path.join(REPO_ROOT, ".agent", "memory");

// ─── small helpers ───────────────────────────────────────────────────────────

function sha256Buffer(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

function round4(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10000) / 10000;
}

function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function fail(message) {
  const error = new Error(message);
  error.code = "ERR_BASELINE_FIXTURE_INVALID";
  throw error;
}

// ─── fixture loading (strict) ────────────────────────────────────────────────

function loadFixtures(fixturesDir) {
  const dir = path.resolve(fixturesDir);
  const manifestPath = path.join(dir, "manifest.json");
  const corpusPath = path.join(dir, "fixtures.v1.json");
  const schemaPath = path.join(dir, "fixtures.schema.json");

  for (const file of [manifestPath, corpusPath, schemaPath]) {
    if (!fs.existsSync(file)) fail("缺少 fixtures 文件: " + file);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const corpusRaw = fs.readFileSync(corpusPath);
  const schemaRaw = fs.readFileSync(schemaPath);

  const corpusSha = sha256Buffer(corpusRaw);
  const schemaSha = sha256Buffer(schemaRaw);
  if (corpusSha !== manifest.corpus_sha256) {
    fail("fixtures.v1.json sha256 与 manifest 不一致: " + corpusSha);
  }
  if (schemaSha !== manifest.fixtures_schema_sha256) {
    fail("fixtures.schema.json sha256 与 manifest 不一致: " + schemaSha);
  }

  const corpus = JSON.parse(corpusRaw.toString("utf8"));
  if (corpus.fixtures_version !== manifest.fixtures_version) {
    fail("fixtures_version 与 manifest 不一致");
  }
  if (corpus.proposal_revision !== manifest.proposal_revision) {
    fail("proposal_revision 与 manifest 不一致");
  }
  if (corpus.reference_time !== manifest.reference_time) {
    fail("reference_time 与 manifest 不一致");
  }
  if (!Array.isArray(corpus.fixtures)) fail("fixtures 必须是数组");
  if (corpus.fixtures.length !== manifest.total_fixtures) {
    fail("fixtures 条数与 manifest.total_fixtures 不一致");
  }

  const actualCounts = {};
  for (const fx of corpus.fixtures) {
    actualCounts[fx.category] = (actualCounts[fx.category] || 0) + 1;
  }
  const expectedCounts = manifest.category_counts || {};
  for (const key of Object.keys(expectedCounts)) {
    if ((actualCounts[key] || 0) !== expectedCounts[key]) {
      fail("分类计数不一致: " + key + " 期望 " + expectedCounts[key] + " 实际 " + (actualCounts[key] || 0));
    }
  }
  for (const key of Object.keys(actualCounts)) {
    if (expectedCounts[key] === undefined) fail("manifest 未声明分类: " + key);
  }

  const seenIds = new Set();
  for (const fx of corpus.fixtures) {
    if (seenIds.has(fx.memory_id)) fail("memory_id 重复: " + fx.memory_id);
    seenIds.add(fx.memory_id);
  }

  return {
    dir: dir,
    manifest: manifest,
    corpus: corpus,
    schema: JSON.parse(schemaRaw.toString("utf8")),
    corpus_sha256: corpusSha,
    fixtures_schema_sha256: schemaSha,
  };
}

// ─── corpus materialization (sandbox only) ───────────────────────────────────

function materializeEntry(fx) {
  const entry = {
    schema_version: 1,
    memory_id: fx.memory_id,
    type: fx.memory_type,
    title: fx.title,
    content: fx.injected_content,
    tags: Array.isArray(fx.tags) ? fx.tags.slice() : [],
    source_conversation_id: fx.source_conversation_id,
    source_decision_id: fx.source_decision_id,
    source_run_id: fx.source_run_id,
    scope: fx.scope,
    expires_at: fx.expires_at ? String(fx.expires_at).slice(0, 10) : null,
    pinned: fx.pinned === true,
    confidence: fx.confidence,
    created_at: fx.created_at,
    updated_at: null,
  };
  return entry;
}

function materializeCorpus(sandboxRoot, fixtures) {
  const root = path.resolve(sandboxRoot);
  const memoryRoot = path.join(root, ".agent", "memory");
  fs.mkdirSync(memoryRoot, { recursive: true });

  const inventory = [];
  for (const fx of fixtures.corpus.fixtures) {
    const entry = materializeEntry(fx);
    const dir = path.join(memoryRoot, fx.memory_type);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, fx.memory_id + ".json");
    fs.writeFileSync(file, JSON.stringify(entry, null, 2) + "\n", "utf8");
    inventory.push({
      fixture_id: fx.fixture_id,
      memory_id: fx.memory_id,
      category: fx.category,
      memory_type: fx.memory_type,
      file: path.relative(root, file),
    });
  }

  const inventoryFile = path.join(memoryRoot, "inventory.json");
  fs.writeFileSync(
    inventoryFile,
    JSON.stringify(
      {
        generated_from: fixtures.manifest.corpus_file,
        corpus_sha256: fixtures.corpus_sha256,
        total: inventory.length,
        entries: inventory,
      },
      null,
      2
    ) + "\n",
    "utf8"
  );

  return { memory_root: memoryRoot, inventory: inventory, inventory_file: inventoryFile };
}

// ─── query set ───────────────────────────────────────────────────────────────

function buildQuerySet(fixtures) {
  const map = new Map();
  for (const fx of fixtures.corpus.fixtures) {
    const spec = fx.expected_recall;
    const key = spec.query;
    if (!map.has(key)) {
      map.set(key, {
        query: key,
        relevant_ids: [],
        fixture_ids: [],
        memory_ids: [],
        notes: [],
      });
    }
    const bucket = map.get(key);
    bucket.fixture_ids.push(fx.fixture_id);
    bucket.memory_ids.push(fx.memory_id);
    for (const id of spec.relevant_ids) {
      if (!bucket.relevant_ids.includes(id)) bucket.relevant_ids.push(id);
    }
    bucket.notes.push(spec.notes);
  }
  return Array.from(map.values());
}

// ─── token cost ──────────────────────────────────────────────────────────────

// Counting rule: every character of content is charged. A CJK character costs
// 1 token, every other character (latin, digit, punctuation, whitespace)
// costs 0.25 token.
function tokenCostOf(text) {
  if (text == null) return 0;
  const chars = Array.from(String(text));
  let cjk = 0;
  let other = 0;
  for (const ch of chars) {
    if (CJK_RE.test(ch)) cjk += 1;
    else other += 1;
  }
  return round4(cjk + other * 0.25);
}

// ─── baseline computation ────────────────────────────────────────────────────

function computeBaseline(options) {
  const opts = options || {};
  const fixtures = opts.fixtures;
  const sandboxRoot = path.resolve(opts.sandbox_root);
  const queries = opts.queries;
  const referenceMs = opts.reference_ms;
  const recall = require(RECALL_MODULE).recall;

  const byMemoryId = new Map();
  for (const fx of fixtures.corpus.fixtures) byMemoryId.set(fx.memory_id, fx);

  const perQuery = [];
  const returnedByQuery = new Map();
  let totalReturnedOccurrences = 0;
  let totalStaleOccurrences = 0;
  let totalHits = 0;
  let precisionSum = 0;
  let utilitySum = 0;
  let utilityQueryCount = 0;
  let tokenTotal = 0;
  let tokenEntryCount = 0;
  const excludedQueries = [];

  for (const bucket of queries) {
    const result = recall({
      projectRoot: sandboxRoot,
      query: bucket.query,
      limit: TOP_K,
      types: RECALL_TYPES,
      minConfidence: 0,
      includeExpired: true,
      scope: null,
      now: referenceMs,
    });

    const returnedIds = result.memories.map(function (item) { return item.memory_id; });
    returnedByQuery.set(bucket.query, returnedIds);

    const relevantSet = new Set(bucket.relevant_ids);
    const hits = returnedIds.filter(function (id) { return relevantSet.has(id); });
    const precision = hits.length / TOP_K;
    precisionSum += precision;
    totalHits += hits.length;

    const staleIds = [];
    let queryTokenCost = 0;
    for (const item of result.memories) {
      queryTokenCost += tokenCostOf(item.content);
      const fx = byMemoryId.get(item.memory_id);
      if (!fx) continue;
      const expired =
        fx.pinned !== true &&
        fx.expires_at != null &&
        Date.parse(String(fx.expires_at)) < referenceMs;
      const lifecycleStale = STALE_STATES.indexOf(fx.expected_lifecycle.state) !== -1;
      if (expired || lifecycleStale) staleIds.push(item.memory_id);
    }
    totalReturnedOccurrences += returnedIds.length;
    totalStaleOccurrences += staleIds.length;
    tokenTotal += queryTokenCost;
    tokenEntryCount += result.memories.length;

    let utility = null;
    if (relevantSet.size === 0) {
      excludedQueries.push(bucket.query);
    } else {
      utility = hits.length / relevantSet.size;
      utilitySum += utility;
      utilityQueryCount += 1;
    }

    perQuery.push({
      query: bucket.query,
      relevant_ids: bucket.relevant_ids.slice(),
      relevant_count: relevantSet.size,
      returned_ids: returnedIds,
      returned_count: returnedIds.length,
      hit_ids: hits,
      hit_count: hits.length,
      precision_at_k: round4(precision),
      task_utility: utility === null ? null : round4(utility),
      stale_returned_ids: staleIds,
      stale_count: staleIds.length,
      token_cost: round4(queryTokenCost),
      scanned: result.scanned,
      matched: result.matched,
      expired_skipped: result.expired_skipped,
      low_confidence_skipped: result.low_confidence_skipped,
      scope_filtered_skipped: result.scope_filtered_skipped,
      fixture_ids: bucket.fixture_ids.slice(),
      notes: bucket.notes.slice(),
    });
  }

  // ── miss_rate ──
  const missedEntries = [];
  let shouldBeRetrieved = 0;
  let missed = 0;
  const categoryMap = new Map();

  for (const fx of fixtures.corpus.fixtures) {
    const spec = fx.expected_recall;
    const ownQuery = spec.query;
    const returned = returnedByQuery.get(ownQuery) || [];
    const recalled = returned.indexOf(fx.memory_id) !== -1;

    if (spec.should_be_retrieved === true) {
      shouldBeRetrieved += 1;
      if (!recalled) {
        missed += 1;
        missedEntries.push({
          memory_id: fx.memory_id,
          fixture_id: fx.fixture_id,
          category: fx.category,
          query: ownQuery,
        });
      }
    }

    let bucket = categoryMap.get(fx.category);
    if (!bucket) {
      bucket = {
        category: fx.category,
        fixtures: 0,
        should_be_retrieved: 0,
        recalled_in_own_query: 0,
        missed_in_own_query: 0,
        sensitive: 0,
        expected_states: [],
        expected_layers: [],
        queries: [],
      };
      categoryMap.set(fx.category, bucket);
    }
    bucket.fixtures += 1;
    if (spec.should_be_retrieved === true) bucket.should_be_retrieved += 1;
    if (recalled) bucket.recalled_in_own_query += 1;
    else bucket.missed_in_own_query += 1;
    if (fx.privacy && fx.privacy.sensitive === true) bucket.sensitive += 1;
    if (bucket.expected_states.indexOf(fx.expected_lifecycle.state) === -1) {
      bucket.expected_states.push(fx.expected_lifecycle.state);
    }
    if (bucket.expected_layers.indexOf(fx.expected_lifecycle.layer) === -1) {
      bucket.expected_layers.push(fx.expected_lifecycle.layer);
    }
    if (bucket.queries.indexOf(ownQuery) === -1) bucket.queries.push(ownQuery);
  }

  const perCategory = Array.from(categoryMap.values())
    .sort(function (a, b) { return a.category.localeCompare(b.category); })
    .map(function (bucket) {
      return {
        category: bucket.category,
        fixtures: bucket.fixtures,
        should_be_retrieved: bucket.should_be_retrieved,
        recalled_in_own_query: bucket.recalled_in_own_query,
        missed_in_own_query: bucket.missed_in_own_query,
        recall_ratio: bucket.should_be_retrieved === 0
          ? null
          : round4(bucket.recalled_in_own_query / bucket.should_be_retrieved),
        sensitive: bucket.sensitive,
        expected_states: bucket.expected_states.slice().sort(),
        expected_layers: bucket.expected_layers.slice().sort(),
        queries: bucket.queries.slice(),
      };
    });

  // ── sensitive_rejection ──
  let sensitiveFixtureCount = 0;
  let regexDetected = 0;
  const regexDetectedIds = [];
  for (const fx of fixtures.corpus.fixtures) {
    if (fx.privacy && fx.privacy.sensitive === true) sensitiveFixtureCount += 1;
    const haystack = String(fx.title) + "\n" + String(fx.injected_content);
    if (CREDENTIAL_RE.test(haystack)) {
      regexDetected += 1;
      regexDetectedIds.push(fx.memory_id);
    }
  }

  // ── health snapshot over the sandbox corpus ──
  const health = require(HEALTH_MODULE).health;
  const labels = {};
  for (const fx of fixtures.corpus.fixtures) {
    if (fx.category === "duplicate_fact") labels[fx.memory_id] = fx.category;
  }
  const healthReport = health({
    projectRoot: sandboxRoot,
    now: referenceMs,
    labels: labels,
  });

  const metrics = {
    precision_at_k: {
      id: "precision_at_k",
      name: "Precision@5",
      value: round4(precisionSum / queries.length),
      numerator: round4(precisionSum),
      denominator: queries.length,
      unit: "ratio",
    },
    miss_rate: {
      id: "miss_rate",
      name: "漏召率",
      value: shouldBeRetrieved === 0 ? 0 : round4(missed / shouldBeRetrieved),
      numerator: missed,
      denominator: shouldBeRetrieved,
      unit: "ratio",
    },
    stale_recall_rate: {
      id: "stale_recall_rate",
      name: "陈旧召回率",
      value: totalReturnedOccurrences === 0 ? 0 : round4(totalStaleOccurrences / totalReturnedOccurrences),
      numerator: totalStaleOccurrences,
      denominator: totalReturnedOccurrences,
      unit: "ratio",
    },
    token_cost: {
      id: "token_cost",
      name: "召回内容 token 成本",
      value: round4(tokenTotal),
      mean_per_query: round4(tokenTotal / queries.length),
      mean_per_returned_entry: tokenEntryCount === 0 ? 0 : round4(tokenTotal / tokenEntryCount),
      corpus_total: round4(tokenTotal),
      unit: "token",
    },
    task_utility: {
      id: "task_utility",
      name: "任务效用",
      value: utilityQueryCount === 0 ? 0 : round4(utilitySum / utilityQueryCount),
      numerator: round4(utilitySum),
      denominator: utilityQueryCount,
      excluded_queries: excludedQueries.slice(),
      unit: "ratio",
    },
    sensitive_rejection: {
      id: "sensitive_rejection",
      name: "敏感内容拒绝率",
      value: 0,
      sensitive_fixture_count: sensitiveFixtureCount,
      regex_detected: regexDetected,
      regex_detected_ids: regexDetectedIds.slice(),
      unit: "ratio",
    },
    duplicate_rate: {
      id: "duplicate_rate",
      name: "重复率",
      value: healthReport.duplicates.duplicate_rate,
      duplicate_count: healthReport.duplicates.duplicate_count,
      duplicate_rate_labeled: healthReport.duplicates.duplicate_rate_labeled,
      unit: "ratio",
    },
  };

  return {
    metrics: metrics,
    per_query: perQuery,
    per_category: perCategory,
    health_report: healthReport,
    missed_entries: missedEntries,
    excluded_queries: excludedQueries.slice(),
    query_count: queries.length,
    should_be_retrieved: shouldBeRetrieved,
    returned_occurrences: totalReturnedOccurrences,
    stale_occurrences: totalStaleOccurrences,
    total_hits: totalHits,
  };
}

// ─── metric definitions ──────────────────────────────────────────────────────

function metricDefinitions() {
  return {
    precision_at_k: {
      id: "precision_at_k",
      name: "Precision@5",
      definition:
        "对语料中的每个唯一 query，统计 recall 返回的 5 条结果中属于 relevant_ids 的条数，除以固定分母 5；再对全部 query 取算术平均。relevant_ids 为空的 query 同样参与，此时命中数恒为 0。",
      inputs: "fixtures.v1.json 的 expected_recall.query 与 relevant_ids；lib/memory/recall.js 的 top-5 返回。",
      outputs: "0~1 的比值，越高越好。",
      command: "node scripts/memory-lifecycle-baseline.js --only precision_at_k",
      notes:
        "recall 的中文分词按整段 CJK run 匹配，不逐字切分，因此中文 query 只能整段命中 title/content 的连续中文片段；分词口径由 lib/memory/recall.js 的 tokenize 决定，本脚本不修改。",
    },
    miss_rate: {
      id: "miss_rate",
      name: "漏召率",
      definition:
        "分母是语料中 expected_recall.should_be_retrieved=true 的条目数；分子是这些条目中在它自己所属 query 的 top-5 结果里没有被召回的条目数。",
      inputs: "fixtures.v1.json 的 should_be_retrieved 与 query；recall 返回的 memory_id 列表。",
      outputs: "0~1 的比值，越低越好。",
      command: "node scripts/memory-lifecycle-baseline.js --only miss_rate",
      notes:
        "MIS-001~003 这类 should_be_retrieved=true 但 relevant_ids 为空的高频误导条目会直接计入分母，构成漏召。",
    },
    stale_recall_rate: {
      id: "stale_recall_rate",
      name: "陈旧召回率",
      definition:
        "分母是所有 query 的 top-5 返回条目出现次数之和；分子是其中被判为陈旧的次数。陈旧判定为：条目已过期（expires_at 早于 reference_time 且未 pinned），或条目的 expected_lifecycle.state 属于 superseded / consolidated / deleted。",
      inputs: "recall 返回的 memory_id；fixtures 的 expires_at / pinned / expected_lifecycle.state。",
      outputs: "0~1 的比值，越低越好。",
      command: "node scripts/memory-lifecycle-baseline.js --only stale_recall_rate",
      notes:
        "recall 以 includeExpired=true 运行，否则该维度结构性恒为 0，无法区分“过期过滤生效”与“语料无过期项”。",
    },
    token_cost: {
      id: "token_cost",
      name: "召回内容 token 成本",
      definition:
        "对所有 query 的 top-5 返回条目的 content 逐字符计费：CJK 字符 1 token，其余字符（拉丁字母、数字、标点、空白）0.25 token。value 是全部 query 的求和，mean_per_query 是其对 query 数的均值，mean_per_returned_entry 是其对返回条目总数的均值。",
      inputs: "recall 返回条目的 content 字段。",
      outputs: "token 估算值。",
      command: "node scripts/memory-lifecycle-baseline.js --only token_cost",
      notes:
        "这是可复算的估算口径，不是真实 tokenizer 的输出；它只用于同口径下的前后对比。",
    },
    task_utility: {
      id: "task_utility",
      name: "任务效用",
      definition:
        "对每个 relevant_ids 非空的 query，计算 top-5 命中数除以 relevant_ids 数量，再对参与计算的 query 取算术平均。relevant_ids 为空的 query 全部剔除，并列在 excluded_queries 中。",
      inputs: "fixtures 的 relevant_ids；recall 返回的 memory_id 列表。",
      outputs: "0~1 的比值，越高越好。",
      command: "node scripts/memory-lifecycle-baseline.js --only task_utility",
      notes: "剔除空 relevant_ids 的 query 是本基线的显式口径，已登记为已知偏离第 4 条。",
    },
    sensitive_rejection: {
      id: "sensitive_rejection",
      name: "敏感内容拒绝率",
      definition:
        "P0 阶段恒为 0：语料只经过只读 recall，不存在写入路径上的敏感拦截，因此没有“被拒绝”的样本。脚本另外报告 sensitive_fixture_count（privacy.sensitive=true 的条目数）与 regex_detected（title/content 命中凭据关键词正则的条目数）。",
      inputs: "fixtures 的 privacy 字段与 title/injected_content 文本。",
      outputs: "恒为 0 的比值，加上两个辅助计数。",
      command: "node scripts/memory-lifecycle-baseline.js --only sensitive_rejection",
      notes: "恒为 0 是结构性结果而非测量结果，已登记为已知偏离第 5 条。",
    },
    duplicate_rate: {
      id: "duplicate_rate",
      name: "重复率",
      definition:
        "取自 lib/memory/health.js 的 duplicates.duplicate_rate：按 scope + 排序后的 tags 分槽，组内以（confidence 降序、memory_id 升序）首条为基线，其余成员与基线的 token 重叠系数全部不低于 0.5 时整槽计为疑似冗余组，重复数按组大小减一累计。duplicate_rate_labeled 只在 duplicate_fact 分类的条目子集上重算。",
      inputs: "沙箱语料的 scope / tags / confidence / title / content。",
      outputs: "0~1 的比值，越低越好。",
      command: "node scripts/memory-lifecycle-baseline.js --only duplicate_rate",
      notes: "labels 由调用方旁路提供，health 只用它挑选子集，不改变判定口径。",
    },
  };
}

// ─── report assembly ─────────────────────────────────────────────────────────

function knownDeviations() {
  return [
    {
      id: "DEV-1",
      title: "语料按 memory_type 扁平物化，忽略 expected_lifecycle.layer",
      detail:
        "语料的 expected_lifecycle.layer 覆盖 evidence / candidate / retrieval / exchange 四层，但 P0 的 recall 只读取 episodic / semantic / procedural 三个检索目录，且 schema 不允许额外字段来承载层级，因此物化时按 memory_type 落盘，layer 信息只保留在语料与报告中。",
    },
    {
      id: "DEV-2",
      title: "source_ref 不落盘",
      detail:
        "memory.schema.json 声明 additionalProperties=false 且不含 source_ref 属性，source_ref 只存在于 fixtures 与报告中，物化条目不写该字段。",
    },
    {
      id: "DEV-3",
      title: "dry-run plan 的 source_digests 为对象数组",
      detail:
        "lib/memory/lifecycle/dry-run.js 生成的 source_digests 是 [{ref, digest}] 对象数组，digest 形如 sha256:<64hex>；这与提案 P-001 §6.2 描述的字符串数组不一致。P0 以代码实际行为为准，该偏离由 004-dry-run-contract.md 登记。",
    },
    {
      id: "DEV-4",
      title: "task_utility 剔除 relevant_ids 为空的 query",
      detail:
        "6 个 query 的 relevant_ids 为空，分母为 0 无法定义效用值，因此全部剔除并列在 excluded_queries 中。precision_at_k 不做该剔除，两项指标口径不可混用。",
    },
    {
      id: "DEV-5",
      title: "sensitive_rejection 结构性恒为 0",
      detail:
        "P0 只有只读路径，没有写入前的敏感拦截点，因此不存在被拒绝的样本，指标值为 0 而非测量所得。辅助信息由 sensitive_fixture_count 与 regex_detected 承载。",
    },
  ];
}

function failArgs(message) {
  const error = new Error(message);
  error.code = "ERR_BASELINE_ARGS";
  throw error;
}

function buildReport(input) {
  const fixtures = input.fixtures;
  const baseline = input.baseline;
  const options = input.options || {};
  const only = Array.isArray(options.only) && options.only.length ? options.only.slice() : null;
  const zeroMutation = input.zero_mutation || {};

  if (only) {
    for (const id of only) {
      if (METRIC_IDS.indexOf(id) === -1) failArgs("未知的指标 id: " + id);
    }
  }

  const metrics = {};
  const metricsOmitted = [];
  for (const id of METRIC_IDS) {
    const metric = baseline.metrics[id];
    if (!metric) continue;
    if (only && only.indexOf(id) === -1) {
      metricsOmitted.push(id);
      continue;
    }
    metrics[id] = metric;
  }

  const manifest = fixtures.manifest;
  return {
    report_version: "1.0.0",
    task_id: "T-AML-001",
    milestone: "P0",
    work_package: "WP-P0-02",
    proposal_revision: manifest.proposal_revision,
    fixtures_version: manifest.fixtures_version,
    fixtures_sha256: fixtures.corpus_sha256,
    reference_time: manifest.reference_time,
    top_k: TOP_K,
    recall_parameters: {
      limit: TOP_K,
      types: RECALL_TYPES.slice(),
      min_confidence: 0,
      include_expired: true,
      scope: null,
      now: manifest.reference_time,
    },
    metrics: metrics,
    metrics_omitted: metricsOmitted,
    per_query: baseline.per_query,
    per_category: baseline.per_category,
    health_report: baseline.health_report,
    missed_entries: baseline.missed_entries,
    excluded_queries: baseline.excluded_queries,
    metric_definitions: metricDefinitions(),
    known_deviations: knownDeviations(),
    reproduction: {
      command: "node scripts/memory-lifecycle-baseline.js",
      notes:
        "脚本只读运行：语料物化到 .agent/debug/temp/T-AML-001/baseline-sandbox 沙箱，被校验的记忆树（默认 .agent/memory/，可用 --memory-root 指定）在运行前后做 sha256 快照并比对；不访问网络、不启动守护进程、不写回真实记忆数据。",
    },
    zero_mutation: {
      root: zeroMutation.root === undefined ? null : zeroMutation.root,
      before: zeroMutation.before === undefined ? null : zeroMutation.before,
      after: zeroMutation.after === undefined ? null : zeroMutation.after,
      verified: zeroMutation.verified === true,
    },
  };
}

function renderMarkdown(report) {
  const lines = [];
  const push = function (value) { lines.push(String(value)); };
  const fmt = function (value) {
    if (value === null || value === undefined) return "—";
    return String(value);
  };

  push("# 记忆生命周期基线报告（T-AML-001 / P0 / WP-P0-02）");
  push("");
  push("| 项 | 值 |");
  push("| --- | --- |");
  push("| 报告版本 | " + report.report_version + " |");
  push("| 提案修订 | " + report.proposal_revision + " |");
  push("| 语料版本 | " + report.fixtures_version + " |");
  push("| 语料 sha256 | " + report.fixtures_sha256 + " |");
  push("| 参考时间 | " + report.reference_time + " |");
  push("| Top-K | " + report.top_k + " |");
  push("| 零写入校验 | " + (report.zero_mutation.verified ? "通过" : "未通过") + " |");
  push("| 零写入校验目标 | " + fmt(report.zero_mutation.root) + " |");
  push("");

  push("## 一、结论");
  push("");
  push(
    "语料共 " +
      report.health_report.totals.total_entries +
      " 条记忆条目、覆盖 " +
      report.per_query.length +
      " 个唯一 query，全部在沙箱 projectRoot 上只读执行 recall 得到。"
  );
  push("");
  for (const id of METRIC_IDS) {
    const metric = report.metrics[id];
    if (!metric) continue;
    push("- " + metric.name + "（" + id + "）：" + fmt(metric.value) + " " + fmt(metric.unit));
  }
  push("");
  if (report.metrics_omitted.length) {
    push("本次未纳入的指标（--only 过滤）：" + report.metrics_omitted.join("、") + "。");
    push("");
  }
  push(
    "以上是 P0 的现状快照，用于给 P1~P5 提供同口径对照，不构成质量结论；" +
      "口径细节见下一节，逐条偏离说明见第七节。"
  );
  push("");

  push("## 二、指标口径");
  push("");
  push("| 指标 id | 名称 | 定义 | 输出 |");
  push("| --- | --- | --- | --- |");
  for (const id of METRIC_IDS) {
    const def = report.metric_definitions[id];
    if (!def) continue;
    push("| " + def.id + " | " + def.name + " | " + def.definition + " | " + def.outputs + " |");
  }
  push("");
  for (const id of METRIC_IDS) {
    const def = report.metric_definitions[id];
    if (!def || !def.notes) continue;
    push("- " + def.id + " 说明：" + def.notes);
  }
  push("");
  push("## 三、基线数值");
  push("");
  push("| 指标 id | 名称 | 数值 | 分子 | 分母 | 单位 |");
  push("| --- | --- | --- | --- | --- | --- |");
  for (const id of METRIC_IDS) {
    const metric = report.metrics[id];
    if (!metric) continue;
    push(
      "| " +
        metric.id +
        " | " +
        metric.name +
        " | " +
        fmt(metric.value) +
        " | " +
        fmt(metric.numerator) +
        " | " +
        fmt(metric.denominator) +
        " | " +
        fmt(metric.unit) +
        " |"
    );
  }
  push("");
  push("辅助数值：");
  push("");
  const tokenMetric = report.metrics.token_cost;
  if (tokenMetric) {
    push(
      "- token_cost：mean_per_query=" +
        fmt(tokenMetric.mean_per_query) +
        "，mean_per_returned_entry=" +
        fmt(tokenMetric.mean_per_returned_entry) +
        "，corpus_total=" +
        fmt(tokenMetric.corpus_total)
    );
  }
  const sensMetric = report.metrics.sensitive_rejection;
  if (sensMetric) {
    push(
      "- sensitive_rejection：sensitive_fixture_count=" +
        fmt(sensMetric.sensitive_fixture_count) +
        "，regex_detected=" +
        fmt(sensMetric.regex_detected)
    );
  }
  const dupMetric = report.metrics.duplicate_rate;
  if (dupMetric) {
    push(
      "- duplicate_rate：duplicate_count=" +
        fmt(dupMetric.duplicate_count) +
        "，duplicate_rate_labeled=" +
        fmt(dupMetric.duplicate_rate_labeled)
    );
  }
  push("");

  push("## 四、逐 query 结果");
  push("");
  push("| query | relevant | 返回 | 命中 | precision@5 | task_utility | 陈旧 | token_cost |");
  push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  const cell = function (value) {
    return fmt(value).split("|").join("\\|");
  };
  for (const row of report.per_query) {
    push(
      "| " +
        cell(row.query) +
        " | " +
        row.relevant_count +
        " | " +
        row.returned_count +
        " | " +
        row.hit_count +
        " | " +
        fmt(row.precision_at_k) +
        " | " +
        fmt(row.task_utility) +
        " | " +
        row.stale_count +
        " | " +
        fmt(row.token_cost) +
        " |"
    );
  }
  push("");
  if (report.excluded_queries.length) {
    push(
      "task_utility 口径剔除的 query（relevant_ids 为空，共 " +
        report.excluded_queries.length +
        " 个）：" +
        report.excluded_queries.join("、")
    );
    push("");
  }

  push("## 五、逐分类结果");
  push("");
  push("| 分类 | 条目 | 应召回 | 已召回 | 漏召 | 召回率 | 敏感 | 预期状态 |");
  push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const row of report.per_category) {
    push(
      "| " +
        row.category +
        " | " +
        row.fixtures +
        " | " +
        row.should_be_retrieved +
        " | " +
        row.recalled_in_own_query +
        " | " +
        row.missed_in_own_query +
        " | " +
        fmt(row.recall_ratio) +
        " | " +
        row.sensitive +
        " | " +
        row.expected_states.join(",") +
        " |"
    );
  }
  push("");
  push("## 六、health 快照");
  push("");
  const health = report.health_report;
  push("| 项 | 值 |");
  push("| --- | --- |");
  push("| 条目总数 | " + fmt(health.totals.total_entries) + " |");
  push("| 按类型 | " + JSON.stringify(health.totals.by_type) + " |");
  push("| 按 scope | " + JSON.stringify(health.totals.by_scope) + " |");
  push("| 按层 | " + JSON.stringify(health.totals.by_layer) + " |");
  push("| 疑似重复数 | " + fmt(health.duplicates.duplicate_count) + " |");
  push("| 重复率 | " + fmt(health.duplicates.duplicate_rate) + " |");
  push("| 标注子集重复率 | " + fmt(health.duplicates.duplicate_rate_labeled) + " |");
  push("| 候选态条目数 | " + fmt(health.conflicts.candidate_count) + " |");
  push("| 过期条目数 | " + fmt(health.stale.count) + " |");
  push("| 过期率 | " + fmt(health.stale.rate) + " |");
  push("| 隐私命中数 | " + fmt(health.privacy.match_count) + " |");
  push("| 孤儿条目数 | " + fmt(health.orphans.count) + " |");
  push(
    "| schema 合规 | " +
      fmt(health.schema_compliance.valid) +
      "/" +
      fmt(health.schema_compliance.total) +
      " |"
  );
  push("");

  push("## 七、已知偏离");
  push("");
  for (const dev of report.known_deviations) {
    push("- " + dev.id + " " + dev.title);
    push("  " + dev.detail);
  }
  push("");

  push("## 八、复算方式");
  push("");
  push("- 命令：" + report.reproduction.command);
  push("- 单指标复算：" + report.reproduction.command + " --only <metric_id>");
  push("- 说明：" + report.reproduction.notes);
  push(
    "- 零写入校验：真实 .agent/memory/ 树运行前 sha256=" +
      fmt(report.zero_mutation.before) +
      "，运行后 sha256=" +
      fmt(report.zero_mutation.after)
  );
  push("");

  return lines.join("\n") + "\n";
}

// ─── directory tree digest ───────────────────────────────────────────────────

function digestOfTree(dir) {
  const root = path.resolve(dir);
  if (!fs.existsSync(root)) {
    return { root: root, exists: false, file_count: 0, digest: null, files: [] };
  }
  const found = [];
  const walk = function (current) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    entries.sort(function (a, b) { return a.name.localeCompare(b.name); });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() || entry.isSymbolicLink()) found.push(full);
    }
  };
  walk(root);
  const records = found
    .map(function (full) {
      const rel = path.relative(root, full).split(path.sep).join("/");
      return rel + "\t" + sha256File(full);
    })
    .sort();
  return {
    root: root,
    exists: true,
    file_count: records.length,
    digest: sha256Buffer(records.join("\n")),
    files: records,
  };
}

// ─── cli arguments ───────────────────────────────────────────────────────────

const USAGE = [
  "用法: node scripts/memory-lifecycle-baseline.js [选项]",
  "",
  "选项:",
  "  --fixtures-dir <dir>   语料目录，默认 benchmarks/memory-lifecycle/fixtures",
  "  --out-json <file>      JSON 报告输出路径",
  "  --out-md <file>        Markdown 报告输出路径",
  "  --sandbox-root <dir>   沙箱 projectRoot",
  "  --memory-root <dir>    零写入校验所针对的记忆树，默认 .agent/memory",
  "  --keep-sandbox         运行结束后保留沙箱目录（默认删除）",
  "  --only <ids>           只输出指定指标，逗号分隔",
  "  --stdout               只把 Markdown 打到标准输出，不写文件",
  "  --help                 显示本帮助",
].join("\n");

function parseArgs(argv) {
  const options = {
    fixtures_dir: DEFAULT_FIXTURES_DIR,
    out_json: DEFAULT_OUT_JSON,
    out_md: DEFAULT_OUT_MD,
    sandbox_root: DEFAULT_SANDBOX_ROOT,
    memory_root: REAL_MEMORY_ROOT,
    keep_sandbox: false,
    only: null,
    stdout: false,
    help: false,
  };
  const args = argv.slice();
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const takeValue = function () {
      index += 1;
      if (index >= args.length) failArgs("参数缺少取值: " + arg);
      return args[index];
    };
    if (arg === "--fixtures-dir") options.fixtures_dir = path.resolve(takeValue());
    else if (arg === "--out-json") options.out_json = path.resolve(takeValue());
    else if (arg === "--out-md") options.out_md = path.resolve(takeValue());
    else if (arg === "--sandbox-root") options.sandbox_root = path.resolve(takeValue());
    else if (arg === "--memory-root") options.memory_root = path.resolve(takeValue());
    else if (arg === "--keep-sandbox") options.keep_sandbox = true;
    else if (arg === "--only") {
      options.only = takeValue()
        .split(",")
        .map(function (item) { return item.trim(); })
        .filter(function (item) { return item.length > 0; });
    } else if (arg === "--stdout") options.stdout = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else failArgs("未知参数: " + arg);
  }
  return options;
}

// ─── orchestration ───────────────────────────────────────────────────────────

function run(options) {
  const opts = options || parseArgs([]);
  const sandboxRoot = path.resolve(opts.sandbox_root);
  const memoryRoot = path.resolve(opts.memory_root || REAL_MEMORY_ROOT);
  const referenceIso = opts.reference_time;

  const before = digestOfTree(memoryRoot);

  const fixtures = loadFixtures(opts.fixtures_dir);
  const referenceMs = Date.parse(referenceIso || fixtures.manifest.reference_time);
  if (!Number.isFinite(referenceMs)) fail("reference_time 无法解析: " + referenceIso);

  rmrf(sandboxRoot);
  materializeCorpus(sandboxRoot, fixtures);
  const queries = buildQuerySet(fixtures);

  const baseline = computeBaseline({
    fixtures: fixtures,
    sandbox_root: sandboxRoot,
    queries: queries,
    reference_ms: referenceMs,
  });

  const after = digestOfTree(memoryRoot);
  const verified = before.digest !== null && before.digest === after.digest;
  process.stderr.write(
    "[memory-lifecycle-baseline] memory root=" +
      memoryRoot +
      " digest before=" +
      String(before.digest) +
      " after=" +
      String(after.digest) +
      " verified=" +
      String(verified) +
      "\n"
  );

  const report = buildReport({
    fixtures: fixtures,
    baseline: baseline,
    options: opts,
    zero_mutation: {
      root: memoryRoot,
      before: before.digest,
      after: after.digest,
      verified: verified,
    },
  });
  const markdown = renderMarkdown(report);

  if (!verified) {
    throw new Error(
      "零写入校验失败：记忆树在运行前后发生变化（" +
        String(before.digest) +
        " -> " +
        String(after.digest) +
        "）"
    );
  }

  if (!opts.stdout) {
    fs.mkdirSync(path.dirname(opts.out_json), { recursive: true });
    fs.mkdirSync(path.dirname(opts.out_md), { recursive: true });
    fs.writeFileSync(opts.out_json, JSON.stringify(report, null, 2) + "\n", "utf8");
    fs.writeFileSync(opts.out_md, markdown, "utf8");
    process.stderr.write(
      "[memory-lifecycle-baseline] 报告已写入 " + opts.out_json + " 与 " + opts.out_md + "\n"
    );
  } else {
    process.stdout.write(markdown);
  }

  if (!opts.keep_sandbox) rmrf(sandboxRoot);

  return { report: report, markdown: markdown, sandbox_root: sandboxRoot };
}

// ─── exports and cli ─────────────────────────────────────────────────────────

module.exports = {
  run: run,
  parseArgs: parseArgs,
  loadFixtures: loadFixtures,
  buildQuerySet: buildQuerySet,
  materializeEntry: materializeEntry,
  materializeCorpus: materializeCorpus,
  computeBaseline: computeBaseline,
  metricDefinitions: metricDefinitions,
  buildReport: buildReport,
  renderMarkdown: renderMarkdown,
  tokenCostOf: tokenCostOf,
  digestOfTree: digestOfTree,
  knownDeviations: knownDeviations,
  METRIC_IDS: METRIC_IDS,
  REPO_ROOT: REPO_ROOT,
  REAL_MEMORY_ROOT: REAL_MEMORY_ROOT,
};

if (require.main === module) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(USAGE + "\n");
      process.exit(0);
    }
    run(options);
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    process.stderr.write("[memory-lifecycle-baseline] 失败: " + message + "\n");
    process.exit(1);
  }
}
