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

function classify(files) {
  if (!files.length) return { state: "clean", reasons: [], next_action: "No action required." };
  if (files.some((file) => file.unmerged)) {
    return {
      state: "recovery_required",
      reasons: ["Unmerged paths indicate an interrupted merge, rebase, or cherry-pick."],
      next_action: "The owner must explicitly resolve and continue, or explicitly abort the Git operation. Do not commit or merge this worktree first.",
    };
  }
  const reasons = [];
  if (files.some((file) => isDist(file))) reasons.push("dist changes require repository-specific tracked/generated-artifact review.");
  if (files.some((file) => file.untracked)) reasons.push("Untracked files require an owner decision before handoff or cleanup.");
  if (files.some((file) => !file.untracked && !isDist(file))) reasons.push("Tracked source changes require an explicit commit or handoff.");
  return { state: "owner_action_required", reasons, next_action: "Record an explicit owner decision: commit verified changes, create a handoff, or preserve the worktree for later recovery." };
}

function canonicalPath(value) {
  try { return fs.realpathSync(value); } catch { return path.resolve(value); }
}

function readAgentRegistry(repo) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(repo, ".agent", "registry", "agents.json"), "utf8"));
    return Array.isArray(parsed.agents) ? parsed.agents : [];
  } catch {
    return [];
  }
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
  return {
    path: cwd,
    branch: record.branch ? record.branch.replace(/^refs\/heads\//, "") : record.detached ? "detached" : "",
    head: record.HEAD || "",
    file_count: files.length,
    oldest_observed_file_mtime: files.map((file) => file.modified_at).filter(Boolean).sort()[0] || null,
    files,
    ...classify(files),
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
    if (worktree.state === "clean" && !identityMissing) continue;
    if (worktree.state !== "clean") {
      console.log(`${worktree.state}: ${worktree.path} (${worktree.file_count || 0} files)`);
      for (const reason of worktree.reasons || []) console.log(`  - ${reason}`);
      console.log(`  next: ${worktree.next_action || worktree.error}`);
    }
    if (identityMissing) {
      console.log(`identity_missing: ${worktree.path} (${worktree.branch || "detached"})`);
      console.log("  next: check in with --worktree-path, --branch, --base-branch, --base-commit, --agent-state-path and --purpose.");
    }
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
  const requireIdentity = process.argv.includes("--require-identity");
  const identityRoot = option("--identity-root");
  const scopeRoot = identityRoot ? path.resolve(identityRoot) : null;
  const value = report(option("--repo", process.cwd()));
  let missingPaths = new Set();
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
