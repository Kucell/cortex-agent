"use strict";

// ─── upgrade + runSelfCheck + runScriptReconcile (T-FOLLOW-002 v2) ────────────
//
// Originally lived in lib/commands.js. The three functions below are kept
// byte-identical to the original bodies; only the imports change so that the
// moved-out helpers (applyPatches, writeVersionFile) and the still-residing
// report/verification helpers (updateReportJson, runUpdateVerification, etc.)
// resolve to the right modules.
//
// `__dirname` adjustments: the new file lives at lib/commands/upgrade.js
// (one level deeper than the original lib/commands.js), so every
// `path.join(__dirname, "..", "templates", ...)` becomes
// `path.join(__dirname, "..", "..", "templates", ...)`. This keeps the
// resolved template root identical to the original.

const fs = require("node:fs");
const path = require("node:path");
const { execSync, spawnSync } = require("node:child_process");

// T-FOLLOW-002 v2: 16 helpers that the upgrade body used to reach through
// `lib/commands.js`'s own module.exports are now first-class modules under
// lib/commands/. Pull them from their final homes so this file is the only
// place that needs to know about the migration.
const {
  updateReportJson,
  updateProjectDescriptor,
  buildDryRunUpdateReport,
  updateReportId,
  writeUpdateReport,
  buildAppliedUpdateReport,
} = require("./update/report");
const {
  collectSemanticMergeCandidates,
  runUpdateVerification,
  printUpdateVerification,
  verificationCheck,
  parseJsonCheck,
  runNodeJsonCheck,
  managementQueryCheck,
  withoutProjectArgs,
  runRuntimeLayoutVerification,
} = require("./update/verify");

// MS-002: Runtime layout migration planner and apply
const {
  buildMigrationPlan,
  applyMigration,
  buildMigrationReport,
} = require("./update/runtime-layout-migration");
const { applyPlanToProject, writeConflictArtifact } = require("../team-pack/index");
const { printManagementPayload } = require("./management/api-helpers");

const scriptManifest = require("../script/manifest");
const { PLATFORM_REGISTRY } = require("../registry/index");
const teamPack = require("../team-pack/index");
const { applyPatches, writeVersionFile } = require("./patches");
const legacyMigrator = require("./migrate-legacy-memory");
const memoryValidate = require("../memory-validate");
const {
  getInstalledPlatforms,
  installPlatform,
  selectPlatformsInteractive,
} = require("../platform/index");
const {
  isGitRepo,
  hasTrackedPath,
  getIgnoreSource,
  applyGitExclusion,
  untrackGeneratedFilesFromGit,
} = require("../git/index");
const {
  copyRecursive,
  migrateOldConfigs,
  promoteImportedClaudeContext,
  ensureAgentEntryFile,
  ensureSessionBootstrapEntry,
  ensureGeminiEntryFile,
  ensureClaudeEntryFile,
  ensureAgentHooks,
  ensureClaudeSettings,
  ensureProjectionRegistry,
  ensureProjectAgentReadme,
  linkGlobalConfig,
  needsHookMerge,
  needsProjectionRegistryMerge,
  needsSessionBootstrapMerge,
  ensureCompatibilityAdapterBootstrapEntry,
  ensureMemoryBootstrapEntry,
  needsCompatibilityAdapterBootstrapMerge,
} = require("../setup/index");

// Lazy require: keep lib/commands.js startup cheap and avoid loading
// governed-tool (which transitively imports capability-aware-dispatch
// and operation-lifecycle) when only print/help/version are invoked.
let registerMinimaxCliDiscovery = null;
try {
  registerMinimaxCliDiscovery = require("../runtime-adapters/minimax-cli-governed-tool").registerWithInitUpdateDoctor;
} catch (_) {
  registerMinimaxCliDiscovery = null;
}

function runSelfCheck(cwd, mode, isZh) {
  const selfCheckScript = path.join(cwd, ".agent/skills/self-check/scripts/index.js");
  if (!fs.existsSync(selfCheckScript)) return null;

  const { spawnSync } = require("child_process");
  const label = mode === "check-drift"
    ? (isZh ? "🔍 升级前漂移检测..." : "🔍 Pre-upgrade drift check...")
    : (isZh ? "✅ 升级后自检中..." : "✅ Post-upgrade self-check...");
  console.log(`\n${label}`);

  const result = spawnSync("node", [selfCheckScript, mode], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  let report = null;
  try { report = JSON.parse(result.stdout); } catch { /* non-JSON output */ }

  if (report) {
    const status = report.overall_status || report.status || "unknown";
    const driftLevel = report.drift_level;
    if (status === "fail" || driftLevel === "L2") {
      console.warn(isZh
        ? `  ⚠️  发现严重问题 (${driftLevel || "L2"})：${(report.failed_areas || report.warnings || []).join(", ")}`
        : `  ⚠️  Critical issues found (${driftLevel || "L2"}): ${(report.failed_areas || report.warnings || []).join(", ")}`);
    } else if (status === "warning" || driftLevel === "L1") {
      console.log(isZh
        ? `  ⚠️  轻微偏差 (L1)：${(report.warned_areas || report.warnings || []).join(", ")}`
        : `  ⚠️  Minor drift (L1): ${(report.warned_areas || report.warnings || []).join(", ")}`);
    } else {
      console.log(isZh ? "  ✓ 无问题" : "  ✓ No issues");
    }
  }

  return report;
}

// ─── L1 script reconcile (shared by upgrade / doctor) ──────────────────────────
// Plans or applies safe updates to managed L1 skill scripts. See lib/script-manifest.js.
// apply=false → dry-run (report candidates only). Returns the reconcile report.
// ─── Graphify integration sync (issue #152) ──────────────────────────────────
//
// The project's post-commit hook is a thin wrapper that delegates to the
// shared Graphify implementation. Until the framework installs that
// implementation INTO the project, the wrapper cannot resolve it, exits 0
// in silence, and the knowledge graph stops updating — the exact failure
// issue #152 describes.
//
// `upgrade` stays additive-only and does not touch scripts it cannot prove
// are framework-managed, but the plugin runtime directory is framework-owned
// by construction: it is written by `cortex-agent init` / `doctor --fix`,
// never by the user. Syncing it here means an existing project picks the
// fix up on the next `cortex-agent update`.
//
// The sync is deliberately the WHOLE integration, not just the runtime:
//
//   * the shared runtime (framework-owned, installed verbatim),
//   * the project-owned assets (threshold.json, .gitignore — refreshed
//     additively, so a value the project chose is never overwritten),
//   * the Git post-commit hook (idempotent, never overwrites an unrelated
//     user hook).
//
// Without the last two, an old project keeps a stale configuration and a
// missing hook: the framework version would look upgraded while the
// capability silently was not. That is exactly the "旧版本升级不全面"
// failure this function exists to prevent.
function syncGraphifyIntegration(ctx, { apply }) {
  const { cwd, lang } = ctx;
  const isZh = lang === "zh";
  let graphifySetup;
  try {
    graphifySetup = require("../setup/graphify-hook");
  } catch (_) {
    return null;
  }
  if (!graphifySetup.isGraphifyOptedIn(cwd)) return null;
  if (!apply) {
    // A dry run must not write. Report whether a sync WOULD happen.
    const preview = graphifySetup.planGraphifyIntegration(cwd);
    if (preview.ok && !preview.needsWork) return null;
    // `cortex-agent update` applies by itself; the legacy `upgrade` command
    // stays additive-only unless the scripts flag is given.
    const applyHint = ctx.command === "update"
      ? "去掉 --dry-run 再执行一次 cortex-agent update 即可应用。"
      : "加 --update-scripts 执行。";
    if (!updateReportJson(ctx) && isZh) {
      console.log("\n\ud83e\udde1  Graphify 集成将随升级同步（" + applyHint + "）。");
    } else if (!updateReportJson(ctx)) {
      console.log(
        "\n\ud83e\udde1  Graphify integration would be synced (" +
        (ctx.command === "update"
          ? "re-run cortex-agent update without --dry-run to apply"
          : "run with --update-scripts to apply") +
        ").",
      );
    }
    return { applied: false, preview };
  }
  const result = graphifySetup.ensureGraphifyIntegration(cwd, { apply: true });
  if (!result.ok) {
    if (isZh) {
      console.warn("\u26a0\ufe0f  Graphify 集成同步失败：" + (result.reason || "unknown"));
    } else {
      console.warn("\u26a0\ufe0f  Graphify integration sync failed: " + (result.reason || "unknown"));
    }
    return { applied: false, reason: result.reason || "graphify_sync_failed", result };
  }
  if (isZh) {
    const runtime = result.runtime || {};
    const drifted = (runtime.missing || []).length + (runtime.differing || []).length;
    console.log(
      "\n\ud83e\udde1  Graphify 集成已同步（runtime 差异文件：" +
      String(drifted) +
      "，插件配置：" + (result.assets ? result.assets.action : "n/a") +
      "，post-commit hook：" + (result.hook && result.hook.status ? result.hook.status : "n/a") +
      "）。",
    );
  } else {
    const runtime = result.runtime || {};
    const drifted = (runtime.missing || []).length + (runtime.differing || []).length;
    console.log(
      "\n\ud83e\udde1  Graphify integration synced (runtime drift: " +
      String(drifted) +
      ", assets: " + (result.assets ? result.assets.action : "n/a") +
      ", hook: " + (result.hook && result.hook.status ? result.hook.status : "n/a") +
      ").",
    );
  }
  return { applied: true, result };
}

function runScriptReconcile(ctx, { apply, force }) {
  const { cwd, templateDir, lang } = ctx;
  const isZh = lang === "zh";
  let report;
  try {
    report = scriptManifest.reconcileScripts({ cwd, templateDir, lang, apply, force, updateWorktree: ctx.command === "update" });
  } catch (error) {
    console.warn(isZh ? `⚠️  脚本核对失败：${error.message}` : `⚠️  Script reconcile failed: ${error.message}`);
    return null;
  }

  if (!apply) {
    if (report.updates.length > 0) {
      console.log(isZh
        ? `\n📜 候选脚本更新 (${report.updates.length})（加 --update-scripts 执行）：`
        : `\n📜 Candidate script updates (${report.updates.length}) — run with --update-scripts to apply:`);
      report.updates.forEach((u) => console.log(`   ~ ${u.path}  (${u.reason})`));
    }
    const protectedLocal = report.skipped.filter((s) =>
      ["user_modified", "unmanaged_cold_start", "unverified_legacy_manifest"].includes(s.reason));
    if (protectedLocal.length > 0) {
      console.log(isZh
        ? `   来源未确认或本地已修改、已跳过 (${protectedLocal.length})（核对后才使用 --force-scripts）：`
        : `   Ownership unverified or locally modified, skipped (${protectedLocal.length}) — review before --force-scripts:`);
      protectedLocal.forEach((s) => console.log(`   - ${s.path}  (${s.reason})`));
    }
    return report;
  }

  if (report.applied.length > 0) {
    console.log(isZh ? `\n🩹 已更新脚本 (${report.applied.length})：` : `\n🩹 Updated scripts (${report.applied.length}):`);
    report.applied.forEach((p) => console.log(`   ~ ${p}`));
  }
  const protectedLocal = report.skipped.filter((s) =>
    ["user_modified", "unmanaged_cold_start", "unverified_legacy_manifest"].includes(s.reason));
  if (protectedLocal.length > 0) {
    console.log(isZh
      ? `\n🛡️  已保护本地脚本、未覆盖 (${protectedLocal.length})：`
      : `\n🛡️  Protected local scripts, not overwritten (${protectedLocal.length}):`);
    protectedLocal.forEach((s) => console.log(`   - ${s.path}  (${s.reason})`));
  }
  if (report.failed.length > 0) {
    console.warn(isZh ? `❌ 脚本更新失败，已回滚：` : `❌ Script updates failed (rolled back):`);
    report.failed.forEach((f) => console.warn(`   ! ${f.path}: ${f.error}`));
  }
  return report;
}

// ─── T-TS-002 / MS-2: task-state auto-repair hook ────────────────────────────
//
// Detects the legacy task-progress.md shape and, only when the project opted
// in through `.agent/config/auto-repair.json`, applies the structured-record
// migration. Returns null when there is nothing to report.
//
// The function is deliberately total: every failure path returns a report
// instead of throwing, because `upgrade` must never fail because of an
// optional repair step (P-001 §6.4).
function runTaskStateAutoRepair(ctx, { allowApply = true } = {}) {
  const { cwd, lang } = ctx;
  const isZh = lang === "zh";
  let taskState;
  try {
    taskState = require("./migrate-task-state");
  } catch (_) {
    return null;
  }

  let detection;
  try {
    detection = taskState.detectTaskState({ projectRoot: cwd });
  } catch (_) {
    return null;
  }
  if (!detection || !detection.needsMigration) return null;

  const kinds = detection.findings.map((f) => f.kind).join(", ");

  // Opt-in gate: only an explicit `"task_state": true` in
  // `.agent/config/auto-repair.json` authorizes the mutation. A missing or
  // malformed config leaves the upgrade read-only.
  let enabled = false;
  try {
    enabled = taskState.autoRepairEnabled(cwd) === true;
  } catch (_) {
    enabled = false;
  }

  if (!enabled || !allowApply) {
    console.warn(isZh
      ? "\n⚠️  检测到旧版任务状态布局 (" + kinds + ")。运行 `cortex-agent migrate-task-state detect` 查看，`cortex-agent doctor --fix --yes` 或 `cortex-agent migrate-task-state apply --confirm` 迁移到结构化真源。"
      : "\n⚠️  Legacy task-state layout detected (" + kinds + "). Run `cortex-agent migrate-task-state detect` to inspect, then `cortex-agent doctor --fix --yes` or `cortex-agent migrate-task-state apply --confirm` to migrate to structured task records.");
    return { applied: false, detection };
  }

  let plan;
  try {
    plan = taskState.planMigration({ projectRoot: cwd });
  } catch (error) {
    console.warn(isZh
      ? `\n⚠️  任务状态自动修复失败（无法生成迁移计划）：${error.message}`
      : `\n⚠️  Task-state auto-repair failed (could not build the migration plan): ${error.message}`);
    return { applied: false, detection, error: error.message };
  }
  if (!plan.ok || plan.alreadyMigrated) {
    return { applied: false, detection };
  }

  let result;
  try {
    result = taskState.applyMigration(plan, { confirm: true });
  } catch (error) {
    console.warn(isZh
      ? `\n⚠️  任务状态自动修复失败（迁移异常）：${error.message}`
      : `\n⚠️  Task-state auto-repair failed (migration exception): ${error.message}`);
    return { applied: false, detection, error: error.message };
  }
  if (!result.ok) {
    const message = (result.errors && result.errors[0] && result.errors[0].message) || "unknown error";
    console.warn(isZh
      ? `\n⚠️  任务状态自动修复失败：${message}`
      : `\n⚠️  Task-state auto-repair failed: ${message}`);
    return { applied: false, detection, error: message };
  }
  return { applied: true, detection, written: result.written || [], result };
}

function upgrade(ctx) {
  const { cwd, lang, templateDir, options } = ctx;
  const isZh = lang === "zh";
  const dryRun = options.dryRun === true;
  const fullUpdate = ctx.command === "update" || options.updateScripts === true || options.forceScripts === true;
  const reportJson = updateReportJson(ctx);
  const startedAt = new Date().toISOString();
  const updateId = updateReportId();

  if (!reportJson) {
    console.log(dryRun
      ? (isZh
          ? `🔍 升级 dry-run (语言: ${lang}) — 不会修改任何文件。`
          : `🔍 Upgrade dry-run (Language: ${lang}) — no files will be modified.`)
      : (isZh
          ? `🔄 正在升级 Cortex Agent 框架 (语言: ${lang})...`
          : `🔄 Upgrading Cortex Agent Framework (Language: ${lang})...`));
  }

  if (!fs.existsSync(templateDir)) {
    console.error(`❌ Template directory not found at ${templateDir}`);
    process.exit(1);
  }

  const agentDest = path.join(cwd, ".agent");
  if (!fs.existsSync(agentDest)) {
    console.error(
      isZh
        ? "❌ 当前目录没有找到 .agent 目录。请先运行 cortex-agent init。"
        : "❌ No .agent directory found. Please run cortex-agent init first.",
    );
    process.exit(1);
  }

  if (options.verify === true || options.verifyFull === true) {
    const report = runUpdateVerification(ctx, { full: options.verifyFull === true });
    printUpdateVerification(ctx, report);
    if (!report.ok) process.exitCode = 3;
    return;
  }

  // Pre-upgrade drift check writes self-check-report.json — under --dry-run
  // we must leave no byte-level residue, so skip it and tell the user what
  // we skipped. (A real upgrade would re-run check-drift for an honest baseline.)
  const skippedChecks = [];
  if (!dryRun) {
    runSelfCheck(cwd, "check-drift", isZh);
  } else {
    skippedChecks.push({
      name: "check-drift",
      reason: "dry_run_zero_write",
    });
    if (!reportJson) {
      console.log(isZh
        ? "  · 跳过 check-drift(避免写入 self-check-report.json,符合 dry-run 不修改磁盘)。"
        : "  · Skipping check-drift (would write self-check-report.json; --dry-run must not modify disk).");
    }
  }

  const agentSrc = path.join(templateDir, ".agent");
  const sharedAgentSrc = path.join(__dirname, "..", "..", "templates", "_shared", ".agent");
  const added = [];
  // used by the dry-run path; declared here so the closure-based reportSink
  // can push into it from any recursion depth.
  const wouldAdd = [];
  const selectedAdditions = new Set();

  // Walk `agentSrc` recursively; for each file present in templates but
  // missing on the project side, run `sink.onMissingFile(relPath, src, dest)`.
  // `sink` decides whether to actually copy (apply) or just record (dry-run).
  // Recursive mkdir is done up-front per directory when `sink` returns true
  // for a missing directory; for dry-run we never ask for the dir so no
  // empty directories are created on disk.
  function walkWithSink(srcDir, destDir, relBase, sink, exclude) {
    if (!fs.existsSync(srcDir)) return;
    for (const name of fs.readdirSync(srcDir)) {
      // Skip excluded top-level segments entirely (no mkdir, no copy, no report).
      // Used to leave `.agent/global-shared-skills/` for linkGlobalConfig to
      // symlink to the Agent Skills standard namespace, so subsequent updates
      // flow vendor-skill upgrades through the symlink.
      if (exclude && exclude.has(name)) continue;
      const srcPath = path.join(srcDir, name);
      const destPath = path.join(destDir, name);
      const relPath = relBase ? `${relBase}/${name}` : name;
      let stat;
      try { stat = fs.statSync(srcPath); } catch { continue; }

      if (stat.isDirectory()) {
        const destExisted = fs.existsSync(destPath);
        if (sink.onMissingDir && !destExisted) {
          // Ask sink before deciding to create the directory. Under dry-run
          // sink returns false → we MUST still keep `destDir` pointing at
          // the real project root so nested recursion can correctly test
          // fs.existsSync(destPath) against the project's tree, NOT the
          // template's. Earlier this passed srcPath as a sentinel, which
          // caused nested children to be reported as already-present
          // (looked them up inside the template, where they obviously
          // exist). The fix: recurse with the real destDir; sink just
          // won't copy anything anyway because onMissingFile is log-only.
          const ok = sink.onMissingDir(relPath, srcPath, destPath);
          if (!ok) {
            walkWithSink(srcPath, destPath, relPath, sink);
            continue;
          }
        }
        if (!fs.existsSync(destPath)) fs.mkdirSync(destPath, { recursive: true });
        walkWithSink(srcPath, destPath, relPath, sink);
      } else if (!fs.existsSync(destPath) && !selectedAdditions.has(relPath)) {
        selectedAdditions.add(relPath);
        sink.onMissingFile(relPath, srcPath, destPath);
      }
    }
  }

  // Use the same read-only ownership classification as the apply path.
  function collectReconcileCandidates() {
    const report = scriptManifest.reconcileScripts({ cwd, templateDir, lang, apply: false, force: options.forceScripts === true, updateWorktree: ctx.command === "update" });
    return {
      updates: report.updates,
      protected: report.skipped.filter((s) =>
        ["user_modified", "unmanaged_cold_start", "unverified_legacy_manifest"].includes(s.reason)),
      teamManaged: report.skipped.filter(s => s.reason === "team_pack_managed"),
    };
  }

  // Skip global-shared-skills/ when copying the shared layer: it is
  // owned by linkGlobalConfig as a symlink to the Agent Skills standard
  // namespace (~/.agents/skills/), so subsequent update runs flow vendor
  // upgrades through the symlink instead of refreezing the local copy.
  const UPDATE_SHARED_EXCLUDE = new Set(["global-shared-skills"]);

  // Apply-path sink: actually copy files.
  const applySink = {
    onMissingDir: () => true,
    onMissingFile: (relPath, srcPath, destPath, copyMode = 0) => {
      const dir = path.dirname(destPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      try { fs.copyFileSync(srcPath, destPath, copyMode); }
      catch (error) {
        if (copyMode === fs.constants.COPYFILE_EXCL && error.code === "EEXIST") return;
        throw error;
      }
      if (relPath.endsWith(".sh")) fs.chmodSync(destPath, 0o755);
      added.push(relPath);
    },
  };
  // Dry-run sink: only record; never copy; never mkdir.
  const reportSink = {
    onMissingDir: () => false,
    onMissingFile: (relPath) => {
      wouldAdd.push(relPath);
    },
  };

  // MS-002: Build runtime layout migration plan (used by both dry-run and apply)
  let migrationPlan = null;
  let migrationReport = null;
  function abortMigration(result, { reconcileReport = null, semanticMergePlan = [] } = {}) {
    process.exitCode = 1;
    const failedPlan = migrationPlan || {
      plan_id: null, layout_version: null, has_legacy: null,
      already_migrated: false, is_noop: false, actions: [],
    };
    const failure = {
      ...result,
      ok: false,
      errors: result.errors && result.errors.length ? result.errors : [
        { phase: "migration", error: result.error || "migration_failed" },
      ],
    };
    const failedReport = {
      ...buildAppliedUpdateReport(ctx, {
        updateId, startedAt, agentDest, added, reconcileReport, semanticMergePlan,
        verification: {
          verification: [verificationCheck("runtime layout migration", "failed", "migration", {
            message: failure.errors.map((error) => error.error).join(", "),
          })],
          summary: { failed: 1, skipped: 0 },
        },
        status: "failed",
        migrationReport: buildMigrationReport(ctx, failedPlan, failure),
      }),
      mode: dryRun ? "dry-run" : "apply",
      blocked: failure.errors,
      next_actions: ["Resolve the migration failure before retrying the update."],
    };
    if (!dryRun) writeUpdateReport(cwd, failedReport);
    if (reportJson) printManagementPayload(failedReport);
    else console.error(isZh
      ? "\n❌ 更新已停止：运行时布局迁移失败，未执行后续配置或版本写入。"
      : "\n❌ Update stopped: runtime layout migration failed; later setup and version writes were skipped.");
    return failedReport;
  }
  try {
    migrationPlan = buildMigrationPlan(ctx, { dryRun: true });
  } catch (error) {
    if (!reportJson) {
      console.warn(isZh
        ? `⚠️  无法构建运行时布局迁移计划: ${error.message}`
        : `⚠️  Could not build runtime layout migration plan: ${error.message}`);
    }
    abortMigration({ errors: [{ phase: "planning", error: error.message, code: error.code }] });
    return;
  }

  if (dryRun) {
    // Select locale first; shared only fills gaps, in both preview and apply.
    walkWithSink(agentSrc, agentDest, "", reportSink);
    walkWithSink(sharedAgentSrc, agentDest, "", reportSink, UPDATE_SHARED_EXCLUDE);
    require("./update/static-registry-contracts").addRegistryContracts({
      templateDir, agentDest, selectedAdditions, sink: reportSink,
    });

    const scriptReconcile = collectReconcileCandidates();
    const scriptCandidates = scriptReconcile.updates;
    const candidateCount = scriptCandidates.length;

    // Include migration plan in dry-run report
    const dryRunWithMigration = {
      ...buildDryRunUpdateReport(ctx, {
        agentDest,
        wouldAdd,
        scriptCandidates,
        protectedScripts: scriptReconcile.protected,
        teamManagedScripts: scriptReconcile.teamManaged,
        skippedChecks,
        graphify: syncGraphifyIntegration(ctx, { apply: false }),
      }),
      migration: {
        plan_id: migrationPlan.plan_id,
        layout_version: migrationPlan.layout_version,
        has_legacy: migrationPlan.has_legacy,
        already_migrated: migrationPlan.already_migrated,
        is_noop: migrationPlan.is_noop,
        actions: migrationPlan.actions.map((a) => ({
          id: a.id,
          type: a.type,
          source_ref: a.source_ref,
          target_ref: a.target_ref,
          risk: a.risk,
          conflict_policy: a.conflict_policy,
          rollback_ref: a.rollback_ref,
          verification_ids: a.verification_ids,
          phase: a.phase,
        })),
      },
    };

    if (reportJson) {
      printManagementPayload(dryRunWithMigration);
      ctx.options.dryRunReport = {
        wouldAdd,
        candidateScripts: candidateCount,
        protectedScripts: scriptReconcile.protected.length,
        migrationPlan,
      };
      return;
    }

    console.log(isZh
      ? `\n📋 计划新增 (${wouldAdd.length})：`
      : `\n📋 Would add (${wouldAdd.length}):`);
    wouldAdd.forEach((f) => console.log(`   + ${f}`));
    if (wouldAdd.length === 0) {
      console.log(isZh
        ? "  (无 — 项目已是最新。)"
        : "  (none — already up to date.)");
    }

    if (candidateCount > 0) {
      console.log(isZh
        ? `\n📜 候选脚本更新 (${candidateCount})：`
        : `\n📜 Candidate script updates (${candidateCount}):`);
      console.log(isZh
        ? `   (--dry-run 不展开脚本级细节；执行 \`cortex-agent update\` 安全同步。)`
        : `   (--dry-run does not enumerate script-level details; run \`cortex-agent update\` to sync safely.)`);
    }

    if (scriptReconcile.protected.length > 0) {
      console.log(isZh
        ? `\n🛡️  需要核对的本地脚本 (${scriptReconcile.protected.length})：`
        : `\n🛡️  Local scripts requiring review (${scriptReconcile.protected.length}):`);
      scriptReconcile.protected.forEach((s) => console.log(`   - ${s.path}  (${s.reason})`));
    }

    // Touch a marker so callers / tests can assert the dry-run path was taken.
    ctx.options.dryRunReport = {
      wouldAdd,
      candidateScripts: candidateCount,
      protectedScripts: scriptReconcile.protected.length,
      migrationPlan,
    };

    // MS-002: Runtime layout migration dry-run output
    if (migrationPlan.has_legacy && !migrationPlan.is_noop) {
      const migrationActions = migrationPlan.actions.filter((a) => a.type !== "report_noop");
      console.log(isZh
        ? `\n🔀 运行时布局迁移计划 (${migrationActions.length} 操作):`
        : `\n🔀 Runtime layout migration plan (${migrationActions.length} actions):`);
      migrationActions.forEach((a) => {
        if (a.source_ref && a.target_ref) {
          console.log(isZh
            ? `   ${a.phase}: ${a.source_ref} → ${a.target_ref}`
            : `   ${a.phase}: ${a.source_ref} → ${a.target_ref}`);
        } else if (a.target_ref) {
          console.log(isZh
            ? `   ${a.phase}: ${a.target_ref} (${a.description})`
            : `   ${a.phase}: ${a.target_ref} (${a.description})`);
        }
      });
    } else if (migrationPlan.is_noop) {
      console.log(isZh
        ? `\n🔀 运行时布局: 已是最新 (无需迁移)`
        : `\n🔀 Runtime layout: already up to date (no migration needed)`);
    }

    console.log(isZh
      ? `\nℹ️  执行 \`cortex-agent ${fullUpdate ? "update" : "upgrade"}\` 应用上述变更。`
      : `\nℹ️  Run \`cortex-agent ${fullUpdate ? "update" : "upgrade"}\` to apply these changes.`);
    return;
  }

  // Locale wins template conflicts; existing project files still win over both.
  walkWithSink(agentSrc, agentDest, "", applySink);
  walkWithSink(sharedAgentSrc, agentDest, "", applySink, UPDATE_SHARED_EXCLUDE);
  require("./update/static-registry-contracts").addRegistryContracts({
    templateDir, agentDest, selectedAdditions, sink: applySink,
  });
  ensureProjectAgentReadme(ctx);

  // Apply incremental rule patches to existing files
  applyPatches(ctx);
  promoteImportedClaudeContext(ctx);

  // `upgrade` remains additive-only. `update` (or the legacy explicit flag)
  // additionally refreshes scripts that are proven framework-managed.
  const reconcileReport = runScriptReconcile(ctx, {
    apply: fullUpdate,
    force: options.forceScripts === true,
  });
  const graphifyReport = syncGraphifyIntegration(ctx, { apply: fullUpdate });
  const semanticMergePlan = collectSemanticMergeCandidates(ctx);

  // MS-002: Apply runtime layout migration
  let migrationApplyResult = null;
  if (migrationPlan && migrationPlan.has_legacy && !migrationPlan.is_noop) {
    if (!reportJson) {
      console.log(isZh
        ? `\n🔀 执行运行时布局迁移...`
        : `\n🔀 Applying runtime layout migration...`);
    }
    try {
      migrationApplyResult = applyMigration(ctx, migrationPlan);
      migrationReport = buildMigrationReport(ctx, migrationPlan, migrationApplyResult);
      if (!reportJson) {
        if (migrationApplyResult.ok) {
          console.log(isZh
            ? `   ✓ 运行时布局迁移完成 (${migrationApplyResult.actions_applied.length} 操作)`
            : `   ✓ Runtime layout migration complete (${migrationApplyResult.actions_applied.length} actions)`);
        } else {
          console.error(isZh
            ? `   ✗ 运行时布局迁移失败: ${migrationApplyResult.errors.map((e) => e.error).join(", ")}`
            : `   ✗ Runtime layout migration failed: ${migrationApplyResult.errors.map((e) => e.error).join(", ")}`);
          if (migrationApplyResult.rollback) {
            console.log(isZh
              ? `   ↩  已回滚: ${migrationApplyResult.rollback.rolled_back.join(", ")}`
              : `   ↩  Rolled back: ${migrationApplyResult.rollback.rolled_back.join(", ")}`);
          }
        }
      }
    } catch (error) {
      if (!reportJson) {
        console.error(isZh
          ? `   ✗ 运行时布局迁移异常: ${error.message}`
          : `   ✗ Runtime layout migration exception: ${error.message}`);
      }
      migrationApplyResult = {
        ok: false,
        errors: [{ phase: "apply", error: error.message, code: error.code }],
      };
      migrationReport = buildMigrationReport(ctx, migrationPlan, migrationApplyResult);
    }
  } else if (migrationPlan && migrationPlan.is_noop) {
    migrationReport = buildMigrationReport(ctx, migrationPlan, { ok: true, noop: true });
    if (!reportJson) {
      console.log(isZh
        ? `\n🔀 运行时布局: 已是最新 (跳过迁移)`
        : `\n🔀 Runtime layout: already up to date (migration skipped)`);
    }
  }

  if (migrationApplyResult && migrationApplyResult.ok !== true) {
    abortMigration(migrationApplyResult, { reconcileReport, semanticMergePlan });
    return;
  }

  if (added.length > 0) {
    console.log(isZh ? `\n✅ 新增文件 (${added.length})：` : `\n✅ Added (${added.length}):`);
    added.forEach((f) => console.log(`   + ${f}`));
  } else {
    console.log(isZh ? "\nℹ️  无新增内容，已是最新。" : "\nℹ️  Nothing new to add. Already up to date.");
  }

  const installed = getInstalledPlatforms(cwd);
  if (installed.length > 0) {
    console.log(isZh ? "\n🔗 检查已安装平台的符号链接..." : "\n🔗 Checking symlinks for installed platforms...");
    installed.forEach((key) => {
      if (PLATFORM_REGISTRY[key]) {
        const postSetup = installPlatform(ctx, key);
        if (postSetup === "claude-settings") ensureClaudeSettings(ctx);
      }
    });
  }

  // Match init: ensure root entry files for Codex / Gemini (additive; skip if present).
  ensureAgentEntryFile(ctx);
  ensureSessionBootstrapEntry(ctx);
  ensureMemoryBootstrapEntry(ctx);
  if (fullUpdate) ensureCompatibilityAdapterBootstrapEntry(ctx);
  ensureGeminiEntryFile(ctx);
  if (installed.includes("claude") || fs.existsSync(path.join(cwd, "CLAUDE.md"))) {
    ensureClaudeEntryFile(ctx);
  }
  ensureAgentHooks(ctx);
  ensureProjectionRegistry(ctx);
  linkGlobalConfig(ctx);
  ensureClaudeSettings(ctx);
  if (!options.track) applyGitExclusion(ctx);
  // The version file is written only after the update passes verification.
  // M-LEGACY-MEM-001 / M-LEGACY-MEM-002: detect legacy-frontmatter topic
  // files (Patterns A/B/C/D/E: legacy keys / no-frontmatter / partial /
  // unknown keys / value violation) and emit a soft warning. Schema
  // validation can flag them later but a one-shot hint here helps operators
  // notice residue before downstream tools hit validation errors.
  try {
    const legacy = legacyMigrator.detectLegacyFiles({ projectRoot: cwd });
    if (legacy.found > 0) {
      const byReason = {};
      for (const f of legacy.files) byReason[f.reason] = (byReason[f.reason] || 0) + 1;
      const reasonSummary = Object.keys(byReason).sort().map(k => `${k}=${byReason[k]}`).join(", ");
      console.warn(isZh
        ? `\n⚠️  检测到 ${legacy.found} 个 schema-invalid 记忆文件 (${reasonSummary}). 运行 \`cortex-agent migrate-legacy-memory detect\` 查看，按提示写 \`memory-legacy-overrides.json\` 后运行 \`... apply --confirm\` 修复到 memory-protocol。`
        : `\n⚠️  Found ${legacy.found} schema-invalid memory file(s) (${reasonSummary}). Run \`cortex-agent migrate-legacy-memory detect\` to inspect, prepare \`memory-legacy-overrides.json\`, then \`... apply --confirm\` to migrate to memory-protocol.`);
    }
  } catch (_) { /* legacy-migration detection is best-effort; never fail the upgrade */ }
  // M-LEGACY-MEM-002: run memory validate as a self-check, surface the
  // drift/missing/schema/orphan/over-cap breakdown so operators see the
  // full picture even on projects with non-frontmatter index issues.
  try {
    const mv = memoryValidate.validateMemory({ projectRoot: cwd });
    const issues = mv.issues || [];
    if (issues.length > 0) {
      const summary = memoryValidate.buildSummary(issues);
      const total = Object.values(summary).reduce((a, b) => a + b, 0);
      const breakdown = Object.entries(summary).filter(([k, v]) => v > 0).sort().map(([k, v]) => `${k}=${v}`).join(", ");
      const autoFixable = summary.drift + (summary.orphan || 0) + (summary.duplicate || 0);
      console.warn(isZh
        ? `\n⚠️  Memory 自检发现 ${total} 条 issue (${breakdown}). 其中 ${autoFixable} 条可自动修复：\`cortex-agent memory validate --fix --yes\`；其余 ${total - autoFixable} 条需要 \`migrate-legacy-memory apply --overrides <json> --confirm\` 手工修复。`
        : `\n⚠️  Memory self-check found ${total} issue(s) (${breakdown}). ${autoFixable} auto-fixable via \`cortex-agent memory validate --fix --yes\`; the remaining ${total - autoFixable} need \`migrate-legacy-memory apply --overrides <json> --confirm\`.`);
    }
  } catch (_) { /* memory self-check is best-effort; never fail the upgrade */ }
  // T-TS-002 / MS-2: detect the legacy task-progress.md shape and emit a soft
  // warning. This hook is READ-ONLY by design: `upgrade` is additive-only
  // (architecture-design.md §3) and must never rewrite user project state.
  // The migration itself runs through `cortex-agent migrate-task-state apply
  // --confirm` or `cortex-agent doctor --fix`.
  //
  // Opt-in exception: when the project pre-authorizes the migration through
  // `.agent/config/auto-repair.json` (`"task_state": true`), the upgrade runs
  // the migration itself. The config is the explicit user consent, so the
  // `--confirm` gate is satisfied by the project owner rather than by an
  // interactive prompt (P-001 §6.4). Default stays read-only.
  try {
    const taskStateRepair = runTaskStateAutoRepair(ctx, { allowApply: !dryRun });
    if (taskStateRepair && taskStateRepair.applied) {
      console.log(isZh
        ? `\n🩹 任务状态已自动迁移到结构化真源 (${taskStateRepair.written.length} 个文件)。`
        : `\n🩹 Task state auto-migrated to structured records (${taskStateRepair.written.length} file(s)).`);
    }
  } catch (_) { /* task-state detection is best-effort; never fail the upgrade */ }
  const verificationReport = runUpdateVerification(ctx, { full: options.verifyFull === true });
  const protectedLocal = (reconcileReport?.skipped || []).filter((s) =>
    ["user_modified", "unmanaged_cold_start", "unverified_legacy_manifest"].includes(s.reason));
  const failedScripts = reconcileReport?.failed || [];
  let updateStatus = failedScripts.length > 0 || verificationReport.summary.failed > 0
    ? "failed"
    : protectedLocal.length > 0
      ? "partial"
      : "passed";
  let versionStamp = null;
  if (updateStatus === "passed") {
    try { versionStamp = writeVersionFile(cwd, { mode: "upgrade" }); }
    catch (error) { versionStamp = { ok: false, outcome: "unknown", phase: "stamp", code: error.code || "ERR_VERSION_STAMP_WRITE" }; }
    if (!versionStamp) versionStamp = { ok: false, outcome: "unknown", phase: "stamp", code: "ERR_VERSION_STAMP_RESULT" };
    if (versionStamp.ok !== true) {
      updateStatus = "failed";
      // Set before report IO too: failure to write the report cannot turn a
      // stamp failure back into a successful command. Earlier writes remain.
      process.exitCode = 1;
    }
  }
  const updateReport = buildAppliedUpdateReport(ctx, {
    updateId,
    startedAt,
    agentDest,
    added,
    reconcileReport,
    semanticMergePlan,
    verification: verificationReport,
    status: updateStatus,
    migrationReport,
    graphify: graphifyReport,
  });
  if (versionStamp) {
    updateReport.version_stamp = versionStamp;
    if (!versionStamp.ok) {
      const failure = { path: ".agent/.cortex-version", layer: "L0", action: "failed", reason: "version_stamp_write_failed", risk: "high" };
      updateReport.changes.failed.push(failure);
      updateReport.plan.push(failure);
      updateReport.summary.failed += 1;
      updateReport.next_actions.push("Inspect the version stamp and prior update changes before retrying; the failed write may have changed the stamp.");
    }
  }
  const updateReportPaths = writeUpdateReport(cwd, updateReport);
  if (!reportJson) {
    console.log(isZh
      ? `\n🧾 已写入升级报告：${path.relative(cwd, updateReportPaths.latest)}`
      : `\n🧾 Wrote update report: ${path.relative(cwd, updateReportPaths.latest)}`);
  }
  if (versionStamp && !versionStamp.ok) {
    console.error(isZh
      ? "\n❌ 更新未完成：版本标记写入失败，未确认版本更新；此前文件修改已保留。"
      : "\n❌ Update incomplete: version stamp write failed; version update is unconfirmed. Earlier file changes were preserved.");
  } else if (failedScripts.length > 0) {
    process.exitCode = 1;
    console.error(isZh ? "\n❌ 更新未完成：部分管理脚本写入失败。" : "\n❌ Update incomplete: some managed scripts failed to write.");
  } else if (verificationReport.summary.failed > 0) {
    process.exitCode = 3;
    console.error(isZh ? "\n❌ 更新验证失败：请查看 .agent/updates/latest.json。" : "\n❌ Update verification failed. See .agent/updates/latest.json.");
  } else if (fullUpdate && protectedLocal.length > 0) {
    process.exitCode = 2;
    if (protectedLocal.some(s => s.path === "workflows/worktree.md")) {
      console.warn(isZh
        ? "\n⚠️  已保留本地流程及备份。请手动对比并合并 workflows/worktree.md。"
        : "\n⚠️  Local workflow and backups preserved. Review and merge workflows/worktree.md manually.");
    } else console.warn(isZh
      ? "\n⚠️  安全更新部分完成：本地修改已保留。确认差异后可使用 --force-scripts 覆盖（会生成 .bak）。"
      : "\n⚠️  Safe update partially complete: local changes were preserved. Review them before using --force-scripts (creates .bak files).");
  } else if (!fullUpdate && (reconcileReport?.updates || []).length > 0) {
    console.log(isZh
      ? "\n✅ 加法升级完成；仍有管理脚本可执行 `cortex-agent update` 安全同步。"
      : "\n✅ Additive upgrade complete; managed script updates remain available through `cortex-agent update`.");
  } else {
    console.log(isZh ? "\n🎉 更新完成！" : "\n🎉 Update complete!");
  }

  // Preserve additive upgrade's historical success behavior while stopping
  // post-upgrade actions when the command reports failure or partial update.
  if (updateStatus === "failed" || process.exitCode) return;

  // Post-upgrade: full self-check (auto-fix L0, prompt for L1+)
  runSelfCheck(cwd, "check", isZh);

  // MiniMax CLI governed-tool adapter hook (ARI P-005 / M-011): refresh the
  // read-only capability snapshot.  Never invokes a forbidden mmx subcommand
  // and never mutates any host file.
  if (registerMinimaxCliDiscovery) {
    try {
      const post = registerMinimaxCliDiscovery({
        projectRoot: cwd,
        templatesRoot: path.join(__dirname, "..", "..", "templates"),
      }).onUpdateComplete({ cwd, lang });
      console.log("");
      console.log("🛰️  MiniMax CLI governed-tool adapter refreshed (ARI P-005 / M-011)");
      console.log(`  - ${isZh ? "二进制可用" : "binary available"}: ${post.binary_available ? (isZh ? "是" : "yes") : (isZh ? "否" : "no")}${post.binary_version ? ` (${post.binary_version})` : ""}`);
      console.log(`  - ${isZh ? "认证状态" : "auth state"}: ${post.auth_state}`);
      console.log(`  - ${isZh ? "探测白名单" : "probe allow-list"}: ${post.probe_families.join(" / ")}`);
    } catch (_) {
      // Non-fatal: upgrade still succeeds without MiniMax discovery output.
    }
  }

  // MS-003: `update --team` chains L1 apply → Team Pack apply. Only run when
  // L1 did not abort with a non-zero process.exitCode.
  if (options.team && !process.exitCode) {
    const packLoaded = teamPack.loadPack(cwd);
    if (packLoaded.ok) {
      console.log(isZh ? "\n📦 Team Pack update:" : "\n📦 Team Pack update:");
      const receipt = teamPack.readReceipt(cwd);
      const plan = teamPack.buildMergePlan(packLoaded.manifest, receipt, cwd, { dryRun });
      if (!dryRun) {
        applyPlanToProject(cwd, packLoaded.manifest, plan);
        const r2 = teamPack.buildReceiptFromPlan(packLoaded.manifest, packLoaded.manifestSha256, plan, receipt);
        teamPack.writeReceiptAtomic(cwd, r2);
        const conflicts = plan.items.filter((it) => it.decision === "conflict");
        if (conflicts.length) writeConflictArtifact(cwd, conflicts.map((c) => ({ path: c.path, base: c.base, local: c.local, incoming: c.incoming })));
      }
      console.log(isZh
        ? `   Team Pack: ${plan.items.length} item(s), ${plan.items.filter((it) => it.decision === "apply" || it.decision === "add").length} apply`
        : `   Team Pack: ${plan.items.length} item(s), ${plan.items.filter((it) => it.decision === "apply" || it.decision === "add").length} to apply`);
    } else {
      console.log(isZh ? "ℹ️  未发现 Team Pack，跳过 L2。" : "ℹ️  No Team Pack manifest found; skipping L2 step.");
    }
  }
}

module.exports = {
  runSelfCheck,
  runScriptReconcile,
  runTaskStateAutoRepair,
  upgrade,
};
