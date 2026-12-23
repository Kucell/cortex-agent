"use strict";

// Exercise the project template resolver before testing the installed subset.
// This covers source layers, not npm packaging or a live GovernanceStore.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { projectTemplateLayers, resolveTemplateLayers } = require("../../lib/template-layers");

const templates = path.resolve(__dirname, "../../templates");
const skill = "skills/management-api/";
const scripts = skill + "scripts/";
const files = [
  skill + "SKILL.md", "tasks/scripts/task-state.js",
  ...["index.js", "normalize-token-usage.js", "query-activity.js",
    "query-dispatch-state.js", "projection-registry.json"].map(name => scripts + name),
];

function snapshot(root) {
  const state = new Map();
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else state.set(path.relative(root, file), fs.readFileSync(file));
    }
  }
  walk(root);
  return state;
}

for (const lang of ["en", "zh"]) {
  test(lang + ": resolved management template keeps rejected work blocked", t => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-layers-"));
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));
    const agent = path.join(project, ".agent");
    const resolved = resolveTemplateLayers(projectTemplateLayers(templates, lang));
    for (const rel of files) {
      const source = resolved.get(rel);
      // Both languages receive shared scripts. Only zh overrides the manifest.
      const layer = lang === "zh" && rel === skill + "SKILL.md" ? "zh" : "_shared";
      assert.equal(source, path.join(templates, layer, ".agent", rel), rel);
      const target = path.join(agent, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
    }
    function run(expected, ...args) {
      const r = spawnSync(process.execPath, [path.join(agent, scripts, "index.js"), ...args], {
        cwd: project, env: { ...process.env, CORTEX_STATE_SYNC: "off" },
        timeout: 10000, encoding: "utf8",
      });
      assert.ifError(r.error);
      assert.equal(r.status, expected, r.stderr + r.stdout);
      return JSON.parse(r.stdout);
    }
    const id = "D-layers";
    const ref = "proposal:layers#digest:0123456789abcdef";
    run(0, "decisions", "request", "--decision-id", id, "--gate", "mission",
      "--type", "approval", "--requested-by", "test", "--prompt", "Approve?",
      "--gate-action", "architecture", "--resource-ref", ref, "--options", '["approve","reject"]');
    const wp = { schema_version: 1, waitpoint_id: "WP-layers", status: "blocked",
      decision_id: id, owner_workflow: "/mission", workflow_gate: "mission",
      reason: "test", gate: { action: "architecture", resource_ref: ref },
      created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
      evidence_refs: [], relations: {}, expires_at: null, release_note: null,
      released_by: null, released_at: null };
    const dir = path.join(agent, "waitpoints");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "WP-layers.json"), JSON.stringify(wp));
    fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify({ waitpoints: [
      { waitpoint_id: wp.waitpoint_id, status: wp.status, owner_workflow: wp.owner_workflow },
    ] }));
    const before = snapshot(agent);
    const result = run(0, "decisions", "resolve", "--decision-id", id, "--gate", "user",
      "--status", "rejected", "--selected-option", "reject",
      "--resolved-by", "interactive-user", "--rationale", "test");
    assert.equal(result.decision.status, "rejected");
    const rejected = snapshot(agent);
    for (const rel of ["waitpoints/WP-layers.json", "waitpoints/index.json"]) {
      assert.deepEqual(rejected.get(path.normalize(rel)), before.get(path.normalize(rel)));
    }
    const denied = run(1, "waitpoints", "release", "--waitpoint-id", wp.waitpoint_id,
      "--gate", "owner", "--owner-workflow", wp.owner_workflow, "--decision-id", id,
      "--released-by", "mission-coordinator");
    assert.equal(denied.error, "decision_not_approved");
    assert.deepEqual(snapshot(agent), rejected);
  });
}
