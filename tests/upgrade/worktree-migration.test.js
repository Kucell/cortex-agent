"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { reconcileScripts, readManifest } = require("../../lib/script/manifest");

const rel = "workflows/worktree.md";
const current = lang => path.resolve(__dirname, "../../templates", lang, ".agent", rel);

function project(t, lang) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "worktree-migration-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const target = path.join(cwd, ".agent", rel);
  const old = fs.readFileSync(path.resolve(__dirname, "../fixtures/worktree-1.16.0", lang + ".md"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, old);
  const templateDir = path.join(cwd, "templates", lang);
  const source = path.join(templateDir, ".agent", rel);
  fs.mkdirSync(path.dirname(source), { recursive: true });
  fs.copyFileSync(current(lang), source);
  const run = options => reconcileScripts({ cwd, templateDir, lang, apply: true, updateWorktree: true, ...options });
  return { cwd, target, source, old, run };
}

for (const lang of ["zh", "en"]) {
  test(lang + " migrates only the 1.16.0 worktree instructions on explicit update", t => {
    const { cwd, target, old, run } = project(t, lang);
    assert.match(old.toString(), /--gate worktree \\/);
    assert.deepEqual(run({ updateWorktree: false }).applied, []);
    assert.ok(run({ apply: false }).updates.some(u => u.path === rel));
    assert.deepEqual(fs.readFileSync(target), old);
    assert.equal(fs.existsSync(target + ".bak"), false);
    const report = run();
    assert.deepEqual(report.applied, [rel]);
    assert.deepEqual(report.backedUp, [rel]);
    assert.deepEqual(fs.readFileSync(target), fs.readFileSync(current(lang)));
    assert.match(fs.readFileSync(target, "utf8"), /--gate-action merge/);
    assert.deepEqual(run().applied, []);
    assert.deepEqual(fs.readFileSync(target + ".bak"), old);
    assert.equal(readManifest(cwd).scripts[rel], undefined);
  });

  test(lang + " preserves local instructions and the other locale even with --force-scripts", t => {
    const { target, old, run } = project(t, lang);
    const other = lang === "zh" ? "en" : "zh";
    for (const bytes of [Buffer.concat([old, Buffer.from("\nlocal policy\n")]),
      fs.readFileSync(path.resolve(__dirname, "../fixtures/worktree-1.16.0", other + ".md"))]) {
      fs.writeFileSync(target, bytes);
      assert.deepEqual(run({ force: true }).applied, []);
      assert.deepEqual(fs.readFileSync(target), bytes);
      assert.equal(fs.existsSync(target + ".bak"), false);
    }
  });
}

test("a linked backup cannot redirect the worktree update", t => {
  const { target, old, run } = project(t, "en");
  const local = target + ".local";
  fs.writeFileSync(local, "keep");
  fs.linkSync(local, target + ".bak");
  assert.deepEqual(run().applied, []);
  assert.deepEqual(fs.readFileSync(target), old);
  assert.equal(fs.readFileSync(local, "utf8"), "keep");
});

test("existing backup history belongs to the project", t => {
  const { target, old, run } = project(t, "zh");
  for (const suffix of [".bak.prev", ".bak"]) {
    fs.writeFileSync(target + suffix, suffix);
    assert.deepEqual(run({ force: true }).applied, []);
    assert.deepEqual(fs.readFileSync(target), old);
    assert.equal(fs.readFileSync(target + suffix, "utf8"), suffix);
  }
  assert.equal(fs.readFileSync(target + ".bak.prev", "utf8"), ".bak.prev");
});

test("a private workflow and its backup remain private", { skip: process.platform === "win32" }, t => {
  const { target, run } = project(t, "zh");
  fs.chmodSync(target, 0o600);
  assert.deepEqual(run().applied, [rel]);
  for (const f of [target, target + ".bak"]) assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});

test("a failed rename leaves the original intact and can be retried", t => {
  const { target, old, run } = project(t, "zh");
  const rename = fs.renameSync;
  const fault = t.mock.method(fs, "renameSync", (src, dest, ...args) => {
    if (dest === target) throw new Error("test rename failure");
    return rename(src, dest, ...args);
  });
  const failed = run();
  fault.mock.restore();
  assert.equal(failed.failed[0]?.path, rel);
  assert.deepEqual(failed.applied, []);
  assert.equal(fs.existsSync(target + ".bak"), false);
  assert.deepEqual(fs.readdirSync(path.dirname(target)), ["worktree.md"]);
  assert.deepEqual(fs.readFileSync(target), old);
  assert.deepEqual(run().applied, [rel]);
});

test("a prior managed script failure blocks the workflow migration", t => {
  const { target, source, old, run } = project(t, "en");
  const script = path.resolve(path.dirname(source), "../skills/example/scripts/index.js");
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, "module.exports = {};\n");
  const copy = fs.copyFileSync;
  t.mock.method(fs, "copyFileSync", (src, ...args) => {
    if (src === script) throw new Error("test script failure");
    return copy(src, ...args);
  });
  const report = run();
  assert.equal(report.failed[0]?.path, "skills/example/scripts/index.js");
  assert.ok(!report.applied.includes(rel));
  assert.deepEqual(fs.readFileSync(target), old);
  assert.equal(fs.existsSync(target + ".bak"), false);
});
