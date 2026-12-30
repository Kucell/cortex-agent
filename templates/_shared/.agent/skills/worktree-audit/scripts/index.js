#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const UNMERGED = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

function option(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index === -1 || !process.argv[index + 1] ? fallback : process.argv[index + 1];
}

function git(cwd, args, encoding = "utf8") {
  try {
    return { ok: true, stdout: execFileSync("git", args, { cwd, encoding, stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (error) {
    return { ok: false, stdout: encoding === "buffer" ? Buffer.alloc(0) : "", error: String(error.stderr || error.message || error).trim() };
  }
}

function parseWorktrees(raw) {
  return String(raw).split(/\n(?=worktree )/).filter(Boolean).map((block) => {
    const record = {};
    for (const line of block.split(/\r?\n/)) {
      const [key, ...rest] = line.split(" ");
      if (key === "detached") record.detached = true;
      else if (key) record[key] = rest.join(" ");
    }
    return record;
  });
}

function parseStatus(buffer) {
  const fields = Buffer.from(buffer).toString("utf8").split("\0");
  const files = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (!field) continue;
    const code = field.slice(0, 2);
    const file = { code, path: field.slice(3), untracked: code === "??", ignored: code === "!!", unmerged: UNMERGED.has(code) };
    files.push(file);
    if (/[RC]/.test(code[0])) index += 1;
  }
  return files.filter((file) => !file.ignored);
}

function fileTime(cwd, relativePath) {
  try { return fs.statSync(path.join(cwd, relativePath)).mtime.toISOString(); } catch { return null; }
}

function isDist(file) {
  return file.path === "dist" || file.path.startsWith("dist/") || file.path.includes("/dist/");
}

function classify(files, submodules = []) {
  if (!files.length) return { state: "clean", reasons: [], next_action: "No action required." };
  if (files.some((file) => file.unmerged)) {
    return {
      state: "recovery_required",
      reasons: ["Unmerged paths indicate an interrupted merge, rebase, or cherry-pick."],
      next_action: "The owner must explicitly resolve and continue, or explicitly abort the Git operation. Do not commit or merge this worktree first.",
    };
  }
  const reasons = [];
  const submodulePaths = new Set(submodules.map((submodule) => submodule.path));
  if (files.some((file) => isDist(file))) reasons.push("dist changes require repository-specific tracked/generated-artifact review.");
  if (files.some((file) => file.untracked)) reasons.push("Untracked files require an owner decision before handoff or cleanup.");
  if (files.some((file) => !file.untracked && !isDist(file) && !submodulePaths.has(file.path))) reasons.push("Tracked source changes require an explicit commit or handoff.");
  for (const submodule of submodules.filter((item) => item.dirty)) {
    reasons.push(
      `Submodule ${submodule.path} is dirty: ${submodule.tracked_changes} tracked change(s), ` +
      `${submodule.untracked_count} untracked entries, ${submodule.size_bytes} bytes; ` +
      `HEAD ${submodule.head_matches ? "matches" : "does not match"} the gitlink. ` +
      "Owner must decide whether to commit, archive, or keep it before cleanup.",
    );
  }
  return { state: "owner_action_required", reasons, next_action: "Record an explicit owner decision: commit verified changes, create a handoff, or preserve the worktree for later recovery." };
}

function canonicalPath(value) {
  try { return fs.realpathSync(value); } catch { return path.resolve(value); }
}

function directoryStats(root) {
  let sizeBytes = 0;
  let newestMtime = null;
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.name === ".git") continue;
      const absolute = path.join(current, entry.name);
      let stats;
      try { stats = fs.lstatSync(absolute); } catch { continue; }
      if (stats.isDirectory()) {
        stack.push(absolute);
      } else if (stats.isFile()) {
        sizeBytes += stats.size;
        if (newestMtime === null || stats.mtimeMs > newestMtime) newestMtime = stats.mtimeMs;
      }
    }
  }
  return { size_bytes: sizeBytes, newest_observed_file_mtime: newestMtime === null ? null : new Date(newestMtime).toISOString() };
}

function submoduleGitlinks(cwd) {
  const result = git(cwd, ["ls-files", "--stage", "-z"], "buffer");
  if (!result.ok) return [];
  const gitlinks = [];
  for (const field of Buffer.from(result.stdout).toString("utf8").split("\0")) {
    if (!field) continue;
    const match = field.match(/^(\d{6})\s+([0-9a-f]{40})\s+\d+\t(.+)$/);
    if (match && match[1] === "160000") gitlinks.push({ path: match[3], expected_head: match[2] });
  }
  return gitlinks;
}

function inspectSubmodules(cwd, files) {
  const dirtyPaths = new Set(files.map((file) => file.path));
  return submoduleGitlinks(cwd).filter((link) => dirtyPaths.has(link.path)).map(({ path: relativePath, expected_head: expectedHead }) => {
    const absolute = path.join(cwd, relativePath);
    const base = { path: relativePath, expected_head: expectedHead };
    if (!fs.existsSync(absolute)) {
      return { ...base, initialized: false, head: null, head_matches: false, dirty: true, tracked_changes: 0, untracked_count: 0, size_bytes: 0, newest_observed_file_mtime: null };
    }
    const headResult = git(absolute, ["rev-parse", "HEAD"]);
    if (!headResult.ok) {
      return { ...base, initialized: false, head: null, head_matches: false, dirty: true, tracked_changes: 0, untracked_count: 0, size_bytes: 0, newest_observed_file_mtime: null, error: headResult.error };
    }
    const head = headResult.stdout.trim();
    const headMatches = head === expectedHead;
    const statusResult = git(absolute, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], "buffer");
    if (!statusResult.ok) {
      return { ...base, initialized: true, head, head_matches: headMatches, dirty: true, tracked_changes: 0, untracked_count: 0, size_bytes: 0, newest_observed_file_mtime: null, error: statusResult.error };
    }
    const innerFiles = parseStatus(statusResult.stdout);
    const innerDirty = innerFiles.length > 0 || !headMatches;
    const stats = innerDirty ? directoryStats(absolute) : { size_bytes: null, newest_observed_file_mtime: null };
    return {
      ...base,
      initialized: true,
      head,
      head_matches: headMatches,
      dirty: innerDirty,
      tracked_changes: innerFiles.filter((file) => !file.untracked).length,
      untracked_count: innerFiles.filter((file) => file.untracked).length,
      ...stats,
    };
  });
}

function readAgentRegistry(repo) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(repo, ".agent", "registry", "agents.json"), "utf8"));
    return Array.isArray(parsed.agents) ? parsed.agents : [];
  } catch {
    return [];
  }
}

const ACTIVE_AGENT_STATUSES = new Set(["running", "paused", "active"]);
const CLOSED_TASK_STATUSES = new Set(["completed", "done", "canceled", "cancelled", "archived"]);

function readJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

function readTaskRecords(repo) {
  const tasks = new Map();
  const index = readJsonFile(path.join(repo, ".agent", "tasks", "index.json"));
  for (const task of (index && Array.isArray(index.tasks) ? index.tasks : [])) {
    if (task && typeof task.task_id === "string") {
      tasks.set(task.task_id, { task_id: task.task_id, status: task.status || null, stage: task.stage || null, exists: true });
    }
  }
  return tasks;
}

function taskFor(identity, tasks, repo) {
  if (!identity || identity.state !== "recorded" || !identity.task_id) return null;
  if (tasks.has(identity.task_id)) return tasks.get(identity.task_id);
  const direct = readJsonFile(path.join(repo, ".agent", "tasks", `${identity.task_id}.json`));
  if (direct && direct.task_id === identity.task_id) {
    return { task_id: identity.task_id, status: direct.status || null, stage: direct.stage || null, exists: true };
  }
  return { task_id: identity.task_id, status: null, stage: null, exists: false };
}

function readLocks(repo) {
  const dir = path.join(repo, ".agent", "locks");
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  const locks = [];
  for (const name of names.filter((item) => item.endsWith(".json")).sort()) {
    const data = readJsonFile(path.join(dir, name));
    if (!data || typeof data !== "object" || Array.isArray(data) || typeof data.scope !== "string") continue;
    if (!("held_by" in data) && !("expires_at" in data)) continue;
    locks.push({ ...data, file: name });
  }
  return locks;
}

function readHandoffs(repo) {
  const dir = path.join(repo, ".agent", "handoffs");
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  const handoffs = [];
  for (const name of names.filter((item) => /^H-.*\.json$/.test(item)).sort()) {
    const data = readJsonFile(path.join(dir, name));
    if (!data || typeof data !== "object" || typeof data.task_id !== "string") continue;
    handoffs.push({ handoff_id: data.handoff_id || name.replace(/\.json$/, ""), task_id: data.task_id });
  }
  return handoffs;
}

function referencesWorktree(record, worktree, taskId, repo) {
  const metadata = record.metadata && typeof record.metadata === "object" ? record.metadata : {};
  const actual = canonicalPath(worktree.path);
  for (const candidate of [record.worktree_path, metadata.worktree_path]) {
    if (typeof candidate !== "string" || !candidate) continue;
    const absolute = path.isAbsolute(candidate) ? candidate : path.resolve(repo, candidate);
    if (canonicalPath(absolute) === actual) return true;
  }
  for (const candidate of [record.branch, metadata.branch]) {
    if (typeof candidate === "string" && candidate.replace(/^refs\/heads\//, "") === worktree.branch && worktree.branch !== "detached") return true;
  }
  if (!taskId) return false;
  for (const candidate of [record.task_id, metadata.task_id]) {
    if (candidate === taskId) return true;
  }
  return typeof record.scope === "string" && record.scope.split(":").includes(taskId);
}

function resolveBase(repo, requested) {
  const candidates = requested ? [requested] : ["origin/main", "main", "origin/master", "master"];
  for (const candidate of candidates) {
    const result = git(repo, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]);
    if (result.ok && result.stdout.trim()) return { ref: candidate, commit: result.stdout.trim() };
  }
  return { ref: requested || null, commit: null };
}

function cleanupForWorktree(worktree, isPrimary, repo, context, base) {
  const isCurrent = canonicalPath(process.cwd()) === canonicalPath(worktree.path);
  const protectedReasons = [];
  if (isPrimary) protectedReasons.push("primary worktree");
  if (isCurrent) protectedReasons.push("current working directory");
  if (worktree.branch === "main" || worktree.branch === "master") protectedReasons.push(`protected branch ${worktree.branch}`);

  const identity = worktree.identity && worktree.identity.state === "recorded" ? worktree.identity : null;
  const taskId = identity ? identity.task_id : null;
  const task = taskFor(identity, context.tasks, repo);
  const taskClosed = Boolean(task && task.exists && CLOSED_TASK_STATUSES.has(task.status));
  const activeAgents = context.agents.filter((agent) => ACTIVE_AGENT_STATUSES.has(agent.status) && referencesWorktree(agent, worktree, taskId, repo));
  const activeLocks = context.locks.filter((lock) => {
    const expires = Date.parse(lock.expires_at);
    if (Number.isFinite(expires) && expires <= context.now) return false;
    return referencesWorktree(lock, worktree, taskId, repo);
  });
  const matchingHandoffs = context.handoffs.filter((handoff) => taskId && handoff.task_id === taskId);
  const pendingHandoffs = task && task.exists && !taskClosed ? matchingHandoffs : [];

  let mergeState = "unknown";
  if (base.commit && worktree.head) {
    mergeState = git(repo, ["merge-base", "--is-ancestor", worktree.head, base.commit]).ok ? "ancestor" : "not_ancestor";
  }

  const activeReasons = [];
  if (task && task.exists && !taskClosed) activeReasons.push(`Task ${task.task_id} is ${task.status || "unknown"}; task is not closed.`);
  if (activeAgents.length) activeReasons.push(`Active Agent Registry entries: ${activeAgents.map((agent) => agent.agent_id || "(unknown)").join(", ")}.`);
  if (activeLocks.length) activeReasons.push(`Unexpired matching locks: ${activeLocks.map((lock) => lock.scope).join(", ")}.`);
  if (pendingHandoffs.length) activeReasons.push(`Matching handoff evidence for an open task: ${pendingHandoffs.map((handoff) => handoff.handoff_id).join(", ")}.`);

  const ownerReasons = [];
  if (worktree.state !== "clean") {
    ownerReasons.push(`Worktree audit state is ${worktree.state}${worktree.file_count ? ` with ${worktree.file_count} status entries` : ""}.`);
    for (const reason of worktree.reasons || []) ownerReasons.push(reason);
    if (worktree.error) ownerReasons.push(worktree.error);
  }
  if (mergeState !== "ancestor") {
    ownerReasons.push(base.commit
      ? `HEAD ${worktree.head || "(unknown)"} is not an ancestor of ${base.ref} (${base.commit.slice(0, 12)}); squash merges need explicit verification.`
      : "No base ref is available to establish merge evidence (use --base-ref).");
  }
  if (!identity) ownerReasons.push("No matching Agent Registry identity; task closure cannot be verified.");
  else if (!taskId) ownerReasons.push("Agent Registry identity has no task_id; task closure cannot be verified.");
  else if (!task || !task.exists) ownerReasons.push(`Task record ${taskId} was not found; task closure cannot be verified.`);

  let state;
  if (protectedReasons.length) state = "protected";
  else if (activeReasons.length) state = "in_progress";
  else if (ownerReasons.length) state = "owner_action_required";
  else state = "cleanup_ready";

  const reasons = state === "protected" ? protectedReasons : [...activeReasons, ...ownerReasons];
  const nextAction = {
    protected: "Do not clean automatically: primary, current, and main/master-branch worktrees are protected.",
    in_progress: "Keep the worktree until active agents, locks, handoffs, and the task are closed; then re-run the cleanup plan.",
    owner_action_required: "Owner must resolve the listed blockers (commit, handoff, or archive); do not remove this worktree yet.",
    cleanup_ready: "Read-only candidate only. Ask the user to confirm, then remove explicitly with git worktree remove without --force.",
  }[state];

  return {
    state,
    reasons,
    next_action: nextAction,
    protected: protectedReasons.length > 0,
    protected_reasons: protectedReasons,
    merge: { base_ref: base.ref, base_commit: base.commit, state: mergeState },
    task: task ? { task_id: task.task_id, status: task.status, stage: task.stage, closed: taskClosed, exists: task.exists } : null,
    activity: {
      active_agents: activeAgents.map((agent) => ({ agent_id: agent.agent_id || null, status: agent.status || null, task_id: agent.task_id || null })),
      active_locks: activeLocks.map((lock) => ({ file: lock.file, scope: lock.scope, held_by: lock.held_by || null, expires_at: lock.expires_at || null })),
      matching_handoffs: matchingHandoffs.map((handoff) => handoff.handoff_id),
    },
  };
}

function applyCleanupPlan(value, repo, requestedBase) {
  const base = resolveBase(repo, requestedBase);
  const context = {
    agents: readAgentRegistry(repo),
    locks: readLocks(repo),
    handoffs: readHandoffs(repo),
    tasks: readTaskRecords(repo),
    now: Date.now(),
  };
  const states = { cleanup_ready: [], owner_action_required: [], in_progress: [], protected: [] };
  value.worktrees.forEach((worktree, index) => {
    worktree.cleanup = cleanupForWorktree(worktree, index === 0, repo, context, base);
    states[worktree.cleanup.state].push(worktree.path);
  });
  value.cleanup_plan = {
    read_only: true,
    base_ref: base.ref,
    base_commit: base.commit,
    counts: Object.fromEntries(Object.entries(states).map(([state, paths]) => [state, paths.length])),
    states,
  };
}

function identityFor(worktree, isPrimary, agents, repo) {
  if (isPrimary) return { primary: true };
  const actual = canonicalPath(worktree.path);
  const detached = worktree.branch === "detached";
  const matched = agents.find((agent) => {
    if (!agent || typeof agent.worktree_path !== "string" || !agent.worktree_path) return false;
    if (!detached && (agent.branch || "") !== worktree.branch) return false;
    const recorded = path.isAbsolute(agent.worktree_path)
      ? agent.worktree_path
      : path.resolve(repo, agent.worktree_path);
    return canonicalPath(recorded) === actual;
  });
  if (!matched) return { state: "missing", agent_id: null, task_id: null, purpose: null };
  return {
    state: "recorded",
    agent_id: matched.agent_id || null,
    task_id: matched.task_id || null,
    purpose: matched.purpose || null,
  };
}

function inspectWorktree(record) {
  const cwd = record.worktree;
  const status = git(cwd, ["status", "--porcelain=v1", "-z"], "buffer");
  if (!status.ok) return { path: cwd, state: "unavailable", error: status.error, files: [] };
  const files = parseStatus(status.stdout).map((file) => ({ ...file, modified_at: fileTime(cwd, file.path), category: file.unmerged ? "unmerged" : isDist(file) ? "dist" : file.untracked ? "untracked" : "tracked" }));
  const submodules = inspectSubmodules(cwd, files);
  return {
    path: cwd,
    branch: record.branch ? record.branch.replace(/^refs\/heads\//, "") : record.detached ? "detached" : "",
    head: record.HEAD || "",
    file_count: files.length,
    oldest_observed_file_mtime: files.map((file) => file.modified_at).filter(Boolean).sort()[0] || null,
    files,
    ...classify(files, submodules),
    submodules,
  };
}

function report(repo) {
  const listed = git(repo, ["worktree", "list", "--porcelain"]);
  if (!listed.ok) throw new Error(`Unable to list worktrees: ${listed.error}`);
  const worktrees = parseWorktrees(listed.stdout).map(inspectWorktree);
  const agents = readAgentRegistry(repo);
  worktrees.forEach((worktree, index) => {
    const identity = identityFor(worktree, index === 0, agents, repo);
    if (identity.primary) worktree.is_primary = true;
    else worktree.identity = identity;
  });
  return {
    type: "worktree_dirty_audit",
    observed_at: new Date().toISOString(),
    repository: path.resolve(repo),
    read_only: true,
    note: "oldest_observed_file_mtime is filesystem evidence, not a proven dirty-state start time.",
    worktrees,
  };
}

function printHuman(value) {
  for (const worktree of value.worktrees) {
    const identityMissing = worktree.identity?.state === "missing";
    if (worktree.cleanup) {
      if (worktree.cleanup.state !== "cleanup_ready") {
        console.log(`${worktree.cleanup.state}: ${worktree.path}`);
        for (const reason of worktree.cleanup.reasons || []) console.log(`  - ${reason}`);
        console.log(`  next: ${worktree.cleanup.next_action}`);
      }
    } else if (worktree.state !== "clean") {
      console.log(`${worktree.state}: ${worktree.path} (${worktree.file_count || 0} files)`);
      for (const reason of worktree.reasons || []) console.log(`  - ${reason}`);
      console.log(`  next: ${worktree.next_action || worktree.error}`);
    }
    if (identityMissing && !worktree.cleanup) {
      console.log(`identity_missing: ${worktree.path} (${worktree.branch || "detached"})`);
      console.log("  next: check in with --worktree-path, --branch, --base-branch, --base-commit, --agent-state-path and --purpose.");
    }
  }
  if (value.clean_check && !value.clean_check.ok) {
    console.log(`clean_check FAIL: ${value.clean_check.dirty.length} worktree(s) are not clean.`);
  }
  if (value.identity_check && !value.identity_check.ok) {
    console.log(`identity_check FAIL: ${value.identity_check.missing.length} worktree(s) lack a matching Agent Registry check-in.`);
  }
}

function withinRoot(candidate, root) {
  const actual = canonicalPath(candidate);
  const expected = canonicalPath(root);
  return actual === expected || actual.startsWith(expected + path.sep);
}

try {
  const repoArg = option("--repo", process.cwd());
  const requireIdentity = process.argv.includes("--require-identity");
  const requireClean = process.argv.includes("--require-clean");
  const cleanupPlanRequested = process.argv.includes("--cleanup-plan");
  const identityRoot = option("--identity-root");
  const scopeRoot = identityRoot ? path.resolve(identityRoot) : null;
  const value = report(repoArg);
  let missingPaths = new Set();
  if (cleanupPlanRequested) applyCleanupPlan(value, repoArg, option("--base-ref"));
  if (requireClean) {
    const dirty = value.worktrees.filter((worktree) => worktree.state !== "clean");
    value.clean_check = {
      required: true,
      ok: dirty.length === 0,
      dirty: dirty.map((worktree) => ({ path: worktree.path, state: worktree.state })),
    };
    if (dirty.length) process.exitCode = 2;
  }
  if (requireIdentity) {
    const missing = value.worktrees.filter((worktree) => worktree.identity?.state === "missing"
      && (!scopeRoot || withinRoot(worktree.path, scopeRoot)));
    value.identity_check = {
      required: true,
      ok: missing.length === 0,
      missing: missing.map((worktree) => worktree.path),
      scope_root: scopeRoot,
    };
    missingPaths = new Set(missing.map((worktree) => worktree.path));
    if (missing.length) process.exitCode = 2;
  }
  if (process.argv.includes("--dirty-only")) value.worktrees = value.worktrees.filter((worktree) => worktree.file_count > 0 || worktree.state === "unavailable" || missingPaths.has(worktree.path));
  if (process.argv.includes("--json")) console.log(JSON.stringify(value, null, 2));
  else printHuman(value);
} catch (error) {
  console.error(`worktree audit failed: ${error.message}`);
  process.exitCode = 2;
}
