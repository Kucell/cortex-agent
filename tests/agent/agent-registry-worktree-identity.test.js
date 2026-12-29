"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const test = require("node:test");

const root = path.resolve(__dirname, "..", "..");
const script = path.join(root, "templates/_shared/.agent/registry/scripts/agent-registry.js");

function checkIn(cwd, extra = []) {
  execFileSync(process.execPath, [script, "check-in", "--agent-id", "implementer-1", "--role", "implementer",
    "--model", "codex", "--task-id", "T-1", "--owned-files", "a.ts", ...extra], { cwd, encoding: "utf8" });
}

test("agent registry check-in persists worktree identity and purpose", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-agent-registry-worktree-"));
  try {
    checkIn(cwd, ["--worktree-path", "../repo-worktrees/T-1", "--branch", "agent/T-1-auth",
      "--base-branch", "main", "--base-commit", "a".repeat(40), "--agent-state-path", "../repo/.agent",
      "--purpose", "实现认证入口"]);
    let registry = JSON.parse(fs.readFileSync(path.join(cwd, ".agent", "registry", "agents.json"), "utf8"));
    let agent = registry.agents.find((entry) => entry.agent_id === "implementer-1");
    assert.equal(agent.worktree_path, "../repo-worktrees/T-1");
    assert.equal(agent.branch, "agent/T-1-auth");
    assert.equal(agent.base_branch, "main");
    assert.equal(agent.base_commit, "a".repeat(40));
    assert.equal(agent.agent_state_path, "../repo/.agent");
    assert.equal(agent.purpose, "实现认证入口");

    checkIn(cwd); // a later heartbeat-style check-in without identity flags must not erase them
    registry = JSON.parse(fs.readFileSync(path.join(cwd, ".agent", "registry", "agents.json"), "utf8"));
    agent = registry.agents.find((entry) => entry.agent_id === "implementer-1");
    assert.equal(agent.branch, "agent/T-1-auth");
    assert.equal(agent.worktree_path, "../repo-worktrees/T-1");
    assert.equal(agent.purpose, "实现认证入口");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("agent registry schema accepts the optional worktree identity fields", () => {
  const schema = JSON.parse(fs.readFileSync(path.join(root, "templates/_shared/.agent/registry/agent-registry.schema.json"), "utf8"));
  const properties = schema.properties.agents.items.properties;
  for (const field of ["worktree_path", "branch", "base_branch", "base_commit", "agent_state_path", "purpose"]) {
    assert.ok(properties[field], `schema should declare ${field}`);
  }
});

test("runtime and distributed agent registry scripts remain identical", () => {
  const runtime = path.join(root, ".agent/registry/scripts/agent-registry.js");
  assert.equal(fs.readFileSync(runtime, "utf8"), fs.readFileSync(script, "utf8"));
});
