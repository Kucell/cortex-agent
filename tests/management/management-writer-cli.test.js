"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const CLI = path.join(ROOT, "bin", "cli.js");
const FILES = ["index.js", "normalize-token-usage.js", "projection-registry.json", "query-activity.js", "query-dispatch-state.js"];

function createProject() {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-writer-cli-"));
  const scripts = path.join(project, ".agent", "skills", "management-api", "scripts");
  fs.mkdirSync(scripts, { recursive: true });
  for (const file of FILES) fs.copyFileSync(path.join(ROOT, "templates", "_shared", ".agent", "skills", "management-api", "scripts", file), path.join(scripts, file));
  const taskScripts = path.join(project, ".agent", "tasks", "scripts");
  fs.mkdirSync(taskScripts, { recursive: true });
  fs.copyFileSync(path.join(ROOT, "templates", "_shared", ".agent", "tasks", "scripts", "task-state.js"), path.join(taskScripts, "task-state.js"));
  for (const dir of ["runs", "queues", "sessions", "decisions", "inbox", "waitpoints"]) fs.mkdirSync(path.join(project, ".agent", dir), { recursive: true });
  return project;
}

function run(cwd, project, args) {
  return spawnSync(process.execPath, [CLI, ...args, "--project", project], { cwd, encoding: "utf8", env: { ...process.env, LANG: "en_US.UTF-8" } });
}

test("explicit writer actions preserve project scope and owner lifecycle exits", (t) => {
  const project = createProject();
  const caller = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-writer-caller-"));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  t.after(() => fs.rmSync(caller, { recursive: true, force: true }));

  let result = run(caller, project, ["sessions", "open", "--session-id", "S-1", "--agent-id", "owner", "--role", "worker"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).project.root, fs.realpathSync(project));

  result = run(caller, project, ["sessions", "heartbeat", "--session-id", "S-1", "--agent-id", "other"]);
  assert.equal(result.status, 4);
  assert.equal(JSON.parse(result.stdout).error.code, "SESSION_OWNER_MISMATCH");

  result = run(caller, project, ["sessions", "close", "--session-id", "S-1", "--agent-id", "owner", "--gate", "owner"]);
  assert.equal(result.status, 0, result.stderr);
  result = run(caller, project, ["sessions", "heartbeat", "--session-id", "S-1", "--agent-id", "owner"]);
  assert.equal(result.status, 5);
  assert.equal(JSON.parse(result.stdout).error.code, "SESSION_CLOSED");
});

test("writer gates and atomic failures use stable exit classes", (t) => {
  const project = createProject();
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  let result = run(project, project, ["queues", "upsert", "--queue-id", "Q-1", "--name", "Queue"]);
  assert.equal(result.status, 4);
  assert.equal(JSON.parse(result.stdout).error.code, "WORKFLOW_GATE_REQUIRED");

  fs.rmSync(path.join(project, ".agent", "runs"), { recursive: true, force: true });
  fs.writeFileSync(path.join(project, ".agent", "runs"), "not-a-directory", "utf8");
  result = run(project, project, ["runs", "checkpoint", "--run-id", "R-1", "--status", "running"]);
  assert.equal(result.status, 5, result.stderr);
  assert.equal(JSON.parse(result.stdout).error.code, "ATOMIC_WRITE_FAILED");
});

test("decisions request help and writer accept the documented gate-action and options contract", (t) => {
  const project = createProject();
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));

  const help = spawnSync(process.execPath, [CLI, "help", "--json"], {
    cwd: project,
    encoding: "utf8",
    env: { ...process.env, LANG: "en_US.UTF-8" },
  });
  assert.equal(help.status, 0, help.stderr);
  const usage = JSON.parse(help.stdout).contract.management.writer_usage["decisions request"];
  assert.match(usage, /--gate-action <action>/);
  assert.match(usage, /--options <json-array>/);
  assert.match(usage, /--action <action> legacy alias/);
  assert.match(usage, /--mission-id <id>/);
  assert.match(usage, /--artifact-ref <ref>/);

  let result = run(project, project, [
    "decisions", "request", "--decision-id", "D-GATE-ACTION", "--gate", "mission",
    "--type", "architecture", "--requested-by", "coordinator", "--prompt", "Approve?",
    "--gate-action", "architecture", "--resource-ref", "proposal:test", "--options", '["approve","reject"]',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).decision.gate.action, "architecture");

  result = run(project, project, [
    "decisions", "request", "--decision-id", "D-GATE-ACTION-PRIORITY", "--gate", "mission",
    "--type", "architecture", "--requested-by", "coordinator", "--prompt", "Approve?",
    "--gate-action", "architecture", "--action", "merge", "--resource-ref", "proposal:priority", "--options", '["approve","reject"]',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).decision.gate.action, "architecture");

  result = run(project, project, [
    "decisions", "request", "--decision-id", "D-LEGACY-ACTION", "--gate", "mission",
    "--type", "architecture", "--requested-by", "coordinator", "--prompt", "Approve?",
    "--action", "architecture", "--resource-ref", "proposal:legacy", "--options", '["approve","reject"]',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).decision.gate.action, "architecture");
});

test("decisions request accepts user gate and persists repeatable relations", (t) => {
  const project = createProject();
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));

  const help = run(project, project, ["decisions", "request", "--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /mission \| agent \| user/);

  const result = run(project, project, [
    "decisions", "request", "--decision-id", "D-RELATIONS", "--gate", "user",
    "--gate-action", "architecture", "--type", "approval", "--requested-by", "tester",
    "--prompt", "Approve?", "--resource-ref", "mission:M-053@sha256:example",
    "--options", '["approve","reject"]',
    "--mission-id", "M-053", "--mission-id", "M-053",
    "--artifact-ref", "mission:M-053@sha256:example", "--artifact-ref", "source:branch@sha:path@sha256:example",
    "--worktree-path", "/tmp/m053-worktree", "--task-id", "T-1",
    "--run-id", "R-1", "--queue-id", "Q-1", "--session-id", "S-1",
  ]);
  assert.equal(result.status, 0, result.stderr);
  const decision = JSON.parse(result.stdout).decision;
  assert.equal(decision.workflow_gate, "user");
  assert.deepEqual(decision.relations.mission_ids, ["M-053"]);
  assert.deepEqual(decision.relations.artifact_refs, ["mission:M-053@sha256:example", "source:branch@sha:path@sha256:example"]);
  assert.deepEqual(decision.relations.worktree_paths, ["/tmp/m053-worktree"]);
  assert.deepEqual(decision.relations.task_ids, ["T-1"]);
  assert.deepEqual(decision.relations.run_ids, ["R-1"]);
  assert.deepEqual(decision.relations.queue_ids, ["Q-1"]);
  assert.deepEqual(decision.relations.session_ids, ["S-1"]);
  const saved = JSON.parse(fs.readFileSync(path.join(project, ".agent", "decisions", "D-RELATIONS.json"), "utf8"));
  assert.deepEqual(saved.relations, decision.relations);
  const activity = run(project, project, ["query", "activity"]);
  assert.equal(activity.status, 0, activity.stderr);
  const projected = JSON.parse(activity.stdout).data.activity.find((item) => item.resource_id === "D-RELATIONS");
  assert.equal(projected.relations.mission_id, "M-053");
});

test("decisions request rejects a relation flag without a value before writing", (t) => {
  const project = createProject();
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const result = run(project, project, [
    "decisions", "request", "--decision-id", "D-MISSING-RELATION", "--gate", "mission",
    "--gate-action", "architecture", "--type", "approval", "--requested-by", "tester",
    "--prompt", "Approve?", "--resource-ref", "mission:M-053@sha256:example",
    "--options", '["approve","reject"]', "--mission-id", "--artifact-ref", "artifact:example",
  ]);
  assert.notEqual(result.status, 0);
  assert.equal(JSON.parse(result.stdout).error.code, "INVALID_DECISION_RELATIONS");
  assert.equal(fs.existsSync(path.join(project, ".agent", "decisions", "D-MISSING-RELATION.json")), false);
});


test("waitpoint writer rejects non-schema owner workflow and writes schema-complete index entries", (t) => {
  const project = createProject();
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));

  let result = run(project, project, [
    "waitpoints", "create",
    "--waitpoint-id", "WP-OWNER-BAD",
    "--gate", "mission",
    "--owner-workflow", "test",
    "--reason", "schema guard",
    "--action", "architecture",
    "--resource-ref", "mission:M-TEST",
  ]);
  assert.notEqual(result.status, 0);
  assert.equal(JSON.parse(result.stdout).error.code, "INVALID_WAITPOINT_OWNER");

  result = run(project, project, [
    "waitpoints", "create",
    "--waitpoint-id", "WP-OWNER-GOOD",
    "--gate", "mission",
    "--owner-workflow", "/test",
    "--reason", "schema guard",
    "--action", "architecture",
    "--resource-ref", "mission:M-TEST",
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);

  const index = JSON.parse(fs.readFileSync(path.join(project, ".agent", "waitpoints", "index.json"), "utf8"));
  const entry = index.waitpoints.find((item) => item.waitpoint_id === "WP-OWNER-GOOD");
  assert.ok(entry);
  assert.equal(entry.owner_workflow, "/test");
  assert.equal(entry.gate_action, "architecture");
  assert.equal(entry.resource_ref, "mission:M-TEST");
  assert.equal(entry.decision_id, null);
});

for (const lang of ["en", "zh"]) {
  test(`documented ${lang} worktree merge requests and releases the exact resource`, (t) => {
    const project = createProject();
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));

    // Execute the documented examples, not a duplicated list of request flags.
    const doc = fs.readFileSync(path.join(ROOT, "templates", lang, ".agent", "workflows", "worktree.md"), "utf8");
    const resource = `git:example.invalid/fixture#integrate:topic@${"a".repeat(40)}->main@${"b".repeat(40)}#strategy:pr-handoff#digest:${"c".repeat(64)}`;
    assert.doesNotMatch(doc, /--resource-ref merge:<task-id>@/);
    const taskId = "T-WORKTREE-FIXTURE";
    const fixtureSuffix = `${taskId}-aaaaaaa-bbbbbbb-cccccccc`;
    function example(group, action) {
      const lines = doc.split("\n");
      const start = lines.findIndex((line) => line.startsWith(`cortex-agent ${group} ${action} --project .`));
      assert.notEqual(start, -1, `missing ${group} ${action} example`);
      let end = start;
      while (lines[end].endsWith("\\")) end++;
      const command = lines.slice(start, end + 1).join(" ").replace(/\\\s+/g, " ")
        .replaceAll("<task-id>-<source-short-sha>-<target-short-sha>-<resource-digest8>", fixtureSuffix)
        .replaceAll("<task-id>", taskId).replaceAll("<resource-ref>", resource);
      return [...command.matchAll(/"([^"]*)"|'([^']*)'|([^\s"']+)/g)]
        .map((match) => match[1] ?? match[2] ?? match[3]).slice(1);
    }
    function execute(args, expected) {
      const result = run(project, project, args);
      assert.equal(result.status === 0, !expected, result.stderr);
      const payload = JSON.parse(result.stdout);
      if (expected) assert.equal(payload.error.code, expected);
      return payload;
    }
    const request = example("decisions", "request");
    const create = example("waitpoints", "create");
    const release = example("waitpoints", "release");
    const decision = execute(request).decision;
    const waitpoint = execute(create).waitpoint;
    const waitpointPath = path.join(project, ".agent", "waitpoints", `${waitpoint.waitpoint_id}.json`);
    const before = fs.readFileSync(waitpointPath, "utf8");
    assert.deepEqual(decision.gate, { action: "merge", resource_ref: resource });
    assert.deepEqual(decision.relations.task_ids, [taskId]);
    assert.deepEqual(waitpoint.gate, decision.gate);
    assert.equal(waitpoint.decision_id, decision.decision_id);
    assert.equal(waitpoint.owner_workflow, "/worktree");
    assert.equal(waitpoint.status, "blocked");

    execute(release, "DECISION_NOT_APPROVED");
    assert.equal(fs.readFileSync(waitpointPath, "utf8"), before);
    execute(["decisions", "resolve", "--decision-id", decision.decision_id, "--gate", "user",
      "--status", "approved", "--selected-option", "approve", "--resolved-by", "synthetic-test",
      "--rationale", "Synthetic worktree contract test"]);
    const wrongOwner = release.slice();
    wrongOwner[wrongOwner.indexOf("--owner-workflow") + 1] = "/other";
    execute(wrongOwner, "WAITPOINT_OWNER_MISMATCH");
    assert.equal(fs.readFileSync(waitpointPath, "utf8"), before);
    const other = request.slice();
    other[other.indexOf("--decision-id") + 1] = "D-WRONG-SYNTHETIC-RESOURCE";
    other[other.indexOf("--resource-ref") + 1] = resource.replace("topic@", "other@");
    execute(other);
    execute(["decisions", "resolve", "--decision-id", "D-WRONG-SYNTHETIC-RESOURCE", "--gate", "user",
      "--status", "approved", "--selected-option", "approve", "--resolved-by", "synthetic-test",
      "--rationale", "Synthetic different resource"]);
    const wrongResource = release.slice();
    wrongResource[wrongResource.indexOf("--decision-id") + 1] = "D-WRONG-SYNTHETIC-RESOURCE";
    execute(wrongResource, "DECISION_GATE_MISMATCH");
    assert.equal(fs.readFileSync(waitpointPath, "utf8"), before);
    assert.equal(execute(release).waitpoint.status, "released");
  });
}

test("manual Decision and Waitpoint retain the same task, resource and provenance after release", (t) => {
  // Disposable local records only. Labels are not identity or execution authority.
  const project = createProject();
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const task = "T-FIXTURE";
  const resource = "task:" + task + "@sha256:" + "a".repeat(64);
  const expires = new Date(Date.now() + 3600000).toISOString();
  function write(args) {
    const result = run(project, project, args);
    assert.equal(result.status, 0, result.stderr + result.stdout);
  }
  function read(dir, id) {
    return JSON.parse(fs.readFileSync(path.join(project, ".agent", dir, id + ".json"), "utf8"));
  }
  write([
    "decisions", "request", "--decision-id", "D-FIXTURE", "--gate", "user",
    "--type", "approval", "--requested-by", "fixture", "--prompt", "Local field test",
    "--gate-action", "external_side_effect", "--options", '["approve","reject"]',
    "--resource-ref", resource, "--task-id", task,
  ]);
  write([
    "waitpoints", "create", "--waitpoint-id", "WP-FIXTURE", "--gate", "user",
    "--owner-workflow", "/continuation", "--reason", "Local field test",
    "--action", "external_side_effect", "--resource-ref", resource, "--decision-id", "D-FIXTURE",
    "--expires-at", expires, "--task-id", task, "--task-id", task,
  ]);
  assert.equal(read("waitpoints", "WP-FIXTURE").status, "blocked");
  write([
    "decisions", "resolve", "--decision-id", "D-FIXTURE", "--gate", "user",
    "--status", "approved", "--selected-option", "approve", "--resolved-by", "interactive-user",
  ]);
  assert.equal(read("waitpoints", "WP-FIXTURE").status, "blocked");
  write([
    "waitpoints", "release", "--waitpoint-id", "WP-FIXTURE", "--gate", "owner",
    "--owner-workflow", "/continuation", "--released-by", "/continuation", "--decision-id", "D-FIXTURE",
  ]);
  const d = read("decisions", "D-FIXTURE");
  const w = read("waitpoints", "WP-FIXTURE");
  assert.equal(d.status, "approved");
  assert.equal(d.selected_option, "approve");
  assert.equal(d.workflow_gate, "user");
  assert.equal(d.resolved_by, "interactive-user");
  assert.equal(w.status, "released");
  assert.equal(w.workflow_gate, "owner");
  assert.equal(w.owner_workflow, "/continuation");
  assert.equal(w.released_by, "/continuation");
  assert.equal(w.decision_id, d.decision_id);
  assert.equal(w.expires_at, expires);
  assert.ok(Date.parse(w.released_at) < Date.parse(expires));
  for (const record of [d, w]) {
    assert.equal(record.gate.action, "external_side_effect");
    assert.equal(record.gate.resource_ref, resource);
    assert.deepEqual(record.relations.task_ids, [task]);
  }
});

test("waitpoint task relations reject a missing value before any write", (t) => {
  const project = createProject();
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const result = run(project, project, [
    "waitpoints", "create", "--waitpoint-id", "WP-INVALID", "--gate", "user",
    "--owner-workflow", "/fixture", "--reason", "Local field test",
    "--action", "architecture", "--resource-ref", "task:T-FIXTURE", "--task-id",
  ]);
  assert.notEqual(result.status, 0);
  assert.equal(JSON.parse(result.stdout).error.code, "INVALID_WAITPOINT_RELATIONS");
  assert.deepEqual(fs.readdirSync(path.join(project, ".agent", "waitpoints")), []);
});
