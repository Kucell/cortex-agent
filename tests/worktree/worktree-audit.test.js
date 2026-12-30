"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const test = require("node:test");

const root = path.resolve(__dirname, "..", "..");
const audit = path.join(root, "templates/_shared/.agent/skills/worktree-audit/scripts/index.js");

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function run(repo) {
  return JSON.parse(execFileSync(process.execPath, [audit, "--repo", repo, "--dirty-only", "--json"], { encoding: "utf8" }));
}

function initRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-worktree-audit-"));
  git(repo, "init", "-q", "--initial-branch=main");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test");
  fs.writeFileSync(path.join(repo, "README.md"), "base\n");
  git(repo, "add", "README.md");
  git(repo, "commit", "-qm", "base");
  return repo;
}

function writeCleanupState(repo, worktree, branch, taskId, options = {}) {
  const agent = {
    agent_id: "cleanup-test-agent",
    status: options.agentStatus || "handed_off",
    worktree_path: worktree,
    branch,
    task_id: taskId,
  };
  const registryDir = path.join(repo, ".agent", "registry");
  const tasksDir = path.join(repo, ".agent", "tasks");
  fs.mkdirSync(registryDir, { recursive: true });
  fs.mkdirSync(tasksDir, { recursive: true });
  fs.writeFileSync(path.join(registryDir, "agents.json"), JSON.stringify({ version: 1, agents: [agent] }));
  fs.writeFileSync(path.join(tasksDir, "index.json"), JSON.stringify({
    tasks: [{ task_id: taskId, status: options.taskStatus || "completed", stage: "done" }],
  }));
}

function cleanupReport(repo) {
  const result = spawnSync(process.execPath, [audit, "--repo", repo, "--cleanup-plan", "--json"], { encoding: "utf8", cwd: repo });
  return { result, report: JSON.parse(result.stdout) };
}

test("worktree audit classifies tracked, dist, and untracked changes without mutation", () => {
  const repo = initRepo();
  fs.writeFileSync(path.join(repo, "README.md"), "changed\n");
  fs.mkdirSync(path.join(repo, "dist"));
  fs.writeFileSync(path.join(repo, "dist", "bundle.js"), "generated\n");
  fs.writeFileSync(path.join(repo, "notes.txt"), "untracked\n");
  const before = git(repo, "status", "--porcelain");

  const report = run(repo);
  const item = report.worktrees.find((worktree) => worktree.path === fs.realpathSync(repo));
  assert.equal(report.read_only, true);
  assert.equal(item.state, "owner_action_required");
  assert.deepEqual(item.files.map((file) => file.category).sort(), ["dist", "tracked", "untracked"]);
  assert.equal(git(repo, "status", "--porcelain"), before, "audit must not mutate Git state");
  fs.rmSync(repo, { recursive: true, force: true });
});

test("worktree audit blocks unmerged paths as recovery_required", () => {
  const repo = initRepo();
  git(repo, "checkout", "-qb", "feature");
  fs.writeFileSync(path.join(repo, "README.md"), "feature\n");
  git(repo, "commit", "-am", "feature change");
  git(repo, "checkout", "-q", "main");
  fs.writeFileSync(path.join(repo, "README.md"), "main\n");
  git(repo, "commit", "-am", "main change");
  try { git(repo, "merge", "feature"); } catch {}

  const report = run(repo);
  const item = report.worktrees.find((worktree) => worktree.path === fs.realpathSync(repo));
  assert.equal(item.state, "recovery_required");
  assert.ok(item.files.some((file) => file.category === "unmerged"));
  assert.match(item.next_action, /explicitly resolve|explicitly abort/);
  git(repo, "merge", "--abort");
  fs.rmSync(repo, { recursive: true, force: true });
});

test("runtime and distributed worktree audit scripts remain identical", () => {
  const runtime = path.join(root, ".agent/skills/worktree-audit/scripts/index.js");
  assert.equal(fs.readFileSync(runtime, "utf8"), fs.readFileSync(audit, "utf8"));
});

test("worktree audit --require-identity reports missing identity and accepts a recorded worktree", () => {
  const repo = initRepo();
  const container = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-worktree-audit-wt-"));
  const worktree = path.join(container, "wt");
  git(repo, "worktree", "add", "-q", worktree, "-b", "agent/T-1-test");
  try {
    let result = spawnSync(process.execPath, [audit, "--repo", repo, "--require-identity", "--json"], { encoding: "utf8" });
    assert.equal(result.status, 2);
    let report = JSON.parse(result.stdout);
    let item = report.worktrees.find((entry) => entry.path === fs.realpathSync(worktree));
    assert.equal(item.identity.state, "missing");
    assert.equal(report.identity_check.ok, false);
    assert.deepEqual(report.identity_check.missing, [fs.realpathSync(worktree)]);

    const registryDir = path.join(repo, ".agent", "registry");
    fs.mkdirSync(registryDir, { recursive: true });
    fs.writeFileSync(path.join(registryDir, "agents.json"), JSON.stringify({
      version: 1,
      updated_at: null,
      agents: [{
        agent_id: "implementer-1",
        worktree_path: worktree,
        branch: "agent/T-1-test",
        task_id: "T-1",
        purpose: "audit identity test",
      }],
      event_log: [],
    }));

    result = spawnSync(process.execPath, [audit, "--repo", repo, "--require-identity", "--json"], { encoding: "utf8" });
    assert.equal(result.status, 0);
    report = JSON.parse(result.stdout);
    item = report.worktrees.find((entry) => entry.path === fs.realpathSync(worktree));
    assert.equal(item.identity.state, "recorded");
    assert.equal(item.identity.task_id, "T-1");
    assert.equal(item.identity.purpose, "audit identity test");
    assert.equal(report.identity_check.ok, true);
    assert.equal(report.worktrees.find((entry) => entry.path === fs.realpathSync(repo)).is_primary, true);
  } finally {
    try { git(repo, "worktree", "remove", "--force", worktree); } catch {}
    fs.rmSync(container, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("worktree audit accepts a path-only identity for a detached worktree", () => {
  const repo = initRepo();
  const container = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-worktree-audit-detached-"));
  const worktree = path.join(container, "wt");
  git(repo, "worktree", "add", "-q", "--detach", worktree, "main");
  try {
    let report = JSON.parse(spawnSync(process.execPath, [audit, "--repo", repo, "--require-identity", "--json"], { encoding: "utf8" }).stdout);
    let item = report.worktrees.find((entry) => entry.path === fs.realpathSync(worktree));
    assert.equal(item.branch, "detached");
    assert.equal(item.identity.state, "missing");

    const registryDir = path.join(repo, ".agent", "registry");
    fs.mkdirSync(registryDir, { recursive: true });
    fs.writeFileSync(path.join(registryDir, "agents.json"), JSON.stringify({
      version: 1,
      updated_at: null,
      agents: [{ agent_id: "detached-owner", worktree_path: worktree, task_id: "T-DETACHED", purpose: "detached baseline" }],
      event_log: [],
    }));
    report = JSON.parse(spawnSync(process.execPath, [audit, "--repo", repo, "--require-identity", "--json"], { encoding: "utf8" }).stdout);
    item = report.worktrees.find((entry) => entry.path === fs.realpathSync(worktree));
    assert.equal(item.identity.state, "recorded");
    assert.equal(item.identity.purpose, "detached baseline");
  } finally {
    try { git(repo, "worktree", "remove", "--force", worktree); } catch {}
    fs.rmSync(container, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("worktree audit --identity-root limits the identity gate to worktrees under that root", () => {
  const repo = initRepo();
  const container = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-worktree-audit-scope-"));
  const worktree = path.join(container, "wt");
  git(repo, "worktree", "add", "-q", worktree, "-b", "agent/T-2-scope");
  try {
    let result = spawnSync(process.execPath, [audit, "--repo", repo, "--require-identity", "--identity-root", path.join(container, "unrelated"), "--json"], { encoding: "utf8" });
    assert.equal(result.status, 0);
    let report = JSON.parse(result.stdout);
    assert.equal(report.identity_check.ok, true);
    assert.equal(report.identity_check.missing.length, 0);

    result = spawnSync(process.execPath, [audit, "--repo", repo, "--require-identity", "--identity-root", container, "--json"], { encoding: "utf8" });
    assert.equal(result.status, 2);
    report = JSON.parse(result.stdout);
    assert.deepEqual(report.identity_check.missing, [fs.realpathSync(worktree)]);
  } finally {
    try { git(repo, "worktree", "remove", "--force", worktree); } catch {}
    fs.rmSync(container, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("worktree audit --require-clean blocks dirty worktrees with exit code 2", () => {
  const repo = initRepo();
  try {
    let result = spawnSync(process.execPath, [audit, "--repo", repo, "--require-clean", "--json"], { encoding: "utf8", cwd: repo });
    assert.equal(result.status, 0);
    let report = JSON.parse(result.stdout);
    assert.equal(report.clean_check.ok, true);
    assert.deepEqual(report.clean_check.dirty, []);

    fs.writeFileSync(path.join(repo, "local-only.txt"), "dirty\n");
    result = spawnSync(process.execPath, [audit, "--repo", repo, "--require-clean", "--json"], { encoding: "utf8", cwd: repo });
    assert.equal(result.status, 2);
    report = JSON.parse(result.stdout);
    assert.equal(report.clean_check.ok, false);
    assert.equal(report.clean_check.dirty.some((item) => item.state === "owner_action_required"), true);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("worktree cleanup-plan returns cleanup_ready only for clean merged closed task; primary is protected", () => {
  const repo = initRepo();
  const container = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-worktree-cleanup-"));
  const worktree = path.join(container, "wt");
  git(repo, "worktree", "add", "-q", worktree, "-b", "agent/T-1-clean", "main");
  try {
    writeCleanupState(repo, worktree, "agent/T-1-clean", "T-1");
    let { result, report } = cleanupReport(repo);
    assert.equal(result.status, 0);
    let item = report.worktrees.find((entry) => entry.path === fs.realpathSync(worktree));
    assert.equal(item.cleanup.state, "cleanup_ready");
    assert.equal(item.cleanup.merge.state, "ancestor");
    assert.equal(item.cleanup.task.closed, true);
    assert.equal(report.cleanup_plan.counts.cleanup_ready, 1);
    const primary = report.worktrees.find((entry) => entry.path === fs.realpathSync(repo));
    assert.equal(primary.cleanup.state, "protected");
    assert.ok(primary.cleanup.protected_reasons.includes("primary worktree"));

    fs.writeFileSync(path.join(worktree, "README.md"), "changed\n");
    ({ report } = cleanupReport(repo));
    item = report.worktrees.find((entry) => entry.path === fs.realpathSync(worktree));
    assert.equal(item.cleanup.state, "owner_action_required");

    git(worktree, "checkout", "--", "README.md");
    writeCleanupState(repo, worktree, "agent/T-1-clean", "T-1", { agentStatus: "running" });
    ({ report } = cleanupReport(repo));
    item = report.worktrees.find((entry) => entry.path === fs.realpathSync(worktree));
    assert.equal(item.cleanup.state, "in_progress");
    assert.equal(item.cleanup.activity.active_agents.length, 1);

    writeCleanupState(repo, worktree, "agent/T-1-clean", "T-1", { taskStatus: "active" });
    ({ report } = cleanupReport(repo));
    item = report.worktrees.find((entry) => entry.path === fs.realpathSync(worktree));
    assert.equal(item.cleanup.state, "in_progress");
    assert.match(item.cleanup.reasons.join(" "), /Task T-1 is active/);

    writeCleanupState(repo, worktree, "agent/T-1-clean", "T-1");
    fs.mkdirSync(path.join(repo, ".agent", "locks"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".agent", "locks", "task-T-1.lock.json"), JSON.stringify({
      scope: "task:T-1",
      held_by: "cleanup-test-agent",
      task_id: "T-1",
      expires_at: "2099-01-01T00:00:00.000Z",
    }));
    ({ report } = cleanupReport(repo));
    item = report.worktrees.find((entry) => entry.path === fs.realpathSync(worktree));
    assert.equal(item.cleanup.state, "in_progress");
    assert.equal(item.cleanup.activity.active_locks.length, 1);

    fs.rmSync(path.join(repo, ".agent", "locks", "task-T-1.lock.json"));
    fs.writeFileSync(path.join(worktree, "README.md"), "unmerged\n");
    git(worktree, "add", "README.md");
    git(worktree, "commit", "-qm", "feature only");
    ({ report } = cleanupReport(repo));
    item = report.worktrees.find((entry) => entry.path === fs.realpathSync(worktree));
    assert.equal(item.cleanup.state, "owner_action_required");
    assert.equal(item.cleanup.merge.state, "not_ancestor");
  } finally {
    try { git(repo, "worktree", "remove", "--force", worktree); } catch {}
    fs.rmSync(container, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("worktree audit reports tracked and untracked dirty submodule details", () => {
  const submoduleOrigin = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-worktree-submodule-origin-"));
  git(submoduleOrigin, "init", "-q", "--initial-branch=main");
  git(submoduleOrigin, "config", "user.email", "test@example.com");
  git(submoduleOrigin, "config", "user.name", "Test");
  fs.writeFileSync(path.join(submoduleOrigin, "README.md"), "submodule base\n");
  git(submoduleOrigin, "add", "README.md");
  git(submoduleOrigin, "commit", "-qm", "submodule base");

  const repo = initRepo();
  try {
    git(repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", submoduleOrigin, "vendor/sub");
    git(repo, "commit", "-qm", "add submodule");
    fs.writeFileSync(path.join(repo, "vendor", "sub", "notes.txt"), "scratch\n");

    let report = run(repo);
    let item = report.worktrees.find((worktree) => worktree.path === fs.realpathSync(repo));
    assert.equal(item.state, "owner_action_required");
    assert.equal(item.submodules.length, 1);
    assert.equal(item.submodules[0].path, "vendor/sub");
    assert.equal(item.submodules[0].head_matches, true);
    assert.equal(item.submodules[0].tracked_changes, 0);
    assert.equal(item.submodules[0].untracked_count, 1);
    assert.equal(item.submodules[0].dirty, true);
    assert.ok(item.submodules[0].size_bytes > 0);
    assert.ok(item.submodules[0].newest_observed_file_mtime);
    assert.match(item.reasons.join(" "), /Submodule vendor\/sub is dirty/);

    fs.writeFileSync(path.join(repo, "vendor", "sub", "README.md"), "submodule changed\n");
    report = run(repo);
    item = report.worktrees.find((worktree) => worktree.path === fs.realpathSync(repo));
    assert.equal(item.submodules[0].tracked_changes, 1);
    assert.equal(item.submodules[0].untracked_count, 1);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(submoduleOrigin, { recursive: true, force: true });
  }
});
