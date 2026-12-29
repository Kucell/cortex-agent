"use strict";

// P-002 G1 evidence only. These fixtures measure what Git and the existing
// store return. They do not grant authority, run a Host or export a reader.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createGitGovernanceStore } = require("../../lib/governance/git-store");

const payload = { fixture: "read-only-test" };
const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
const plan = "continuation/plans/" + digest + ".json";
const anchor = "continuation/anchors/" + digest + ".json";
const ref = "refs/heads/fixture";

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "continuation-history-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Do not let an inherited hook environment redirect writes out of the fixture.
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"]) {
    assert.ok(!process.env[key], "run Git fixtures outside a Git hook: " + key);
  }
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  git("init", "-q", "-b", "fixture");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.test");
  git("config", "commit.gpgSign", "false");
  git("config", "core.hooksPath", path.join(dir, "no-hooks"));
  const store = createGitGovernanceStore(dir, { ref });
  const initial = store.writeJson(plan, payload, { expected_revision: null });
  const pinned = store.writeJson(anchor, { [plan]: initial.blob }, { expected_revision: initial.revision });
  const auth = pinned.commit;
  git("reset", "--hard", auth);
  function commit(message) {
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD").trim();
  }
  function put(name, value) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, value);
    git("add", "--", name);
    return commit("fixture " + name);
  }
  // Use the explicit revision even when the checkout is on a different branch.
  function history(revision) {
    const additions = git("log", "--full-history", "--diff-filter=A", "--format=%H", revision, "--", anchor);
    const touches = git("rev-list", "--full-history", auth + ".." + revision, "--", anchor);
    const blob = git("rev-parse", revision + ":" + anchor).trim();
    return { additions: additions.split("\n").filter(Boolean), touches: touches.split("\n").filter(Boolean), blob };
  }
  return { dir, git, store, initial, pinned, auth, history, put, commit };
}

test("G1: pinned anchor and protected plan survive an unrelated ledger update", (t) => {
  const { git, store, initial, pinned, auth, history, put } = fixture(t);
  const revision = put("continuation/evidence/progress.json", "{}");
  assert.equal(git("merge-base", "--is-ancestor", auth, revision), "");
  assert.equal(git("rev-parse", auth + ":" + anchor).trim(), pinned.blob);
  assert.deepEqual(history(revision), { additions: [auth], touches: [], blob: pinned.blob });
  const record = store.readJson(anchor);
  assert.equal(record.revision.store_kind, "git");
  assert.equal(record.revision.value, revision);
  assert.equal(record.value[plan], initial.blob);
  assert.equal(store.readJson(plan).blob, record.value[plan]);

  // The anchor can stay byte-identical while a protected object changes.
  const changed = put(plan, '{"fixture":"changed"}');
  assert.deepEqual(history(changed), history(revision));
  assert.notEqual(store.readJson(plan).blob, record.value[plan]);
});

test("G1: restoring identical bytes cannot hide a post-anchor edit, even through a merge", (t) => {
  const { git, auth, pinned, put, history } = fixture(t);
  git("checkout", "-qb", "edited");
  const changed = put(anchor, "{}");
  assert.notEqual(history(changed).blob, pinned.blob);
  git("checkout", auth, "--", anchor);
  git("commit", "-qm", "restore anchor");
  git("checkout", "-q", "fixture");
  put("unrelated", "another change");
  git("merge", "-q", "--no-ff", "-m", "merge edited history", "edited");
  const facts = history(git("rev-parse", "HEAD").trim());
  assert.equal(facts.blob, pinned.blob);
  assert.deepEqual(facts.additions, [auth]);
  assert.ok(facts.touches.includes(changed));
});

for (const kind of ["rename", "delete"]) {
  test("G1: " + kind + " and restoration leave multiple introductions", (t) => {
    const { git, auth, pinned, history, commit } = fixture(t);
    if (kind === "rename") git("mv", anchor, "moved.json");
    else git("rm", "-q", "--", anchor);
    const removed = commit("remove original path");
    if (kind === "rename") git("mv", "moved.json", anchor);
    else git("checkout", auth, "--", anchor);
    const restored = commit("restore original path");
    const facts = history(restored);
    assert.equal(facts.blob, pinned.blob);
    assert.deepEqual(facts.additions, [restored, auth]);
    assert.ok(facts.touches.includes(removed));
    assert.deepEqual(history(auth), { additions: [auth], touches: [], blob: pinned.blob });
  });
}

test("G1: a merge introducing the anchor can touch its path despite a unique addition", (t) => {
  const { git, auth, initial, pinned, put, history } = fixture(t);
  git("checkout", "-qb", "diverged", initial.commit);
  put("other", "before merge");
  git("merge", "-q", "--no-ff", "-m", "bring in anchor", "fixture");
  const merge = git("rev-parse", "HEAD").trim();
  assert.equal(git("merge-base", "--is-ancestor", auth, merge), "");
  const facts = history(merge);
  assert.equal(facts.blob, pinned.blob);
  assert.deepEqual(facts.additions, [auth]);
  // The no-touch rule rejects this topology. Do not silently relax it.
  assert.ok(facts.touches.includes(merge));
});

test("G1: identical anchors added independently on two branches are ambiguous", (t) => {
  const { git, auth, initial, pinned, put, history, commit } = fixture(t);
  git("checkout", "-qb", "independent", initial.commit);
  put("other", "different parent");
  git("checkout", auth, "--", anchor);
  const second = commit("independent add");
  git("merge", "-q", "--no-ff", "-m", "combine histories", "fixture");
  const facts = history(git("rev-parse", "HEAD").trim());
  assert.equal(facts.blob, pinned.blob);
  assert.deepEqual(facts.additions.sort(), [auth, second].sort());
});

test("G1: revision-pinned directory listing distinguishes links, unusual names and missing paths", (t) => {
  const { git, auth, put, commit, pinned } = fixture(t);
  const odd = "continuation/evidence/with space.json";
  put(odd, "{}");
  // Stage a symlink by mode only. No link is created or followed on disk.
  git("update-index", "--add", "--cacheinfo", "120000," + pinned.blob + ",continuation/evidence/link.json");
  const current = commit("include non-regular entry");
  const list = (r, dir) => git("ls-tree", "-r", "-z", r, "--", dir).split("\0").filter(Boolean);
  assert.deepEqual(list(auth, "continuation/evidence"), []);
  const rows = list(current, "continuation/evidence");
  assert.equal(rows.length, 2);
  assert.ok(rows.some((entry) => entry.startsWith("100644 blob ") && entry.endsWith("\t" + odd)));
  assert.ok(rows.some((entry) => entry.startsWith("120000 blob ") && entry.endsWith("/link.json")));
  assert.deepEqual(list(current, "continuation/missing"), []);
});

test("G1: Git store reads can straddle revisions and stale operation reservations fail", (t) => {
  const { dir, store, pinned } = fixture(t);
  const second = createGitGovernanceStore(dir, { ref });
  const before = store.getRevision();
  const first = store.readJson(anchor);
  const key = "continuation/operations/fixture.json";
  const winning = second.writeJson(key, { observation: 1 }, { expected_revision: before });
  const last = store.readJson(plan);
  assert.deepEqual(before, pinned.revision);
  assert.equal(first.revision.value, before.value);
  assert.notEqual(last.revision.value, before.value);
  assert.equal(store.getRevision().value, winning.commit);
  assert.throws(() => store.writeJson(key, { observation: 2 }, { expected_revision: before }),
    (error) => error.code === "ERR_GOVERNANCE_REVISION_CONFLICT" && error.actual === winning.commit);
  assert.equal(store.getRevision().value, winning.commit);
  assert.deepEqual(store.readJson(key).value, { observation: 1 });
});

// Run in isolated Node processes. Only the initial revision is sent over IPC.
// The successful writer dies after the ref update, before returning a receipt.
function storeProcess() {
  const [modulePath, dir, ref, key, slot] = process.argv.slice(1);
  const store = require(modulePath).createGitGovernanceStore(dir, { ref });
  if (slot === "read") {
    process.stdout.write(JSON.stringify(store.readJson(key)));
    return;
  }
  const before = store.getRevision();
  process.once("message", () => {
    try {
      store.writeJson(key, { slot }, { expected_revision: before });
    } catch (error) {
      if (error.code !== "ERR_GOVERNANCE_REVISION_CONFLICT") throw error;
      process.stdout.write(error.code);
      process.disconnect();
      return;
    }
    if (process.platform === "win32") process.exit(86);
    process.kill(process.pid, "SIGKILL");
  });
  process.send(before);
}

test("G1: after a lost reply, a fresh process reads exactly one competing Git reservation", async (t) => {
  const { dir, git, pinned, store } = fixture(t);
  const key = "continuation/operations/contested.json";
  const args = ["-e", "(" + storeProcess.toString() + ")()", require.resolve("../../lib/governance/git-store"),
    dir, ref, key];
  const writers = ["first", "second"].map((slot) => {
    const child = spawn(process.execPath, [...args, slot], {
      // Distinct from the successful writer's SIGKILL. A timeout must fail.
      stdio: ["ignore", "pipe", "pipe", "ipc"], timeout: 15000, killSignal: "SIGTERM",
    });
    const result = { slot, output: "", errors: "" };
    child.stdout.setEncoding("utf8").on("data", (data) => { result.output += data; });
    child.stderr.setEncoding("utf8").on("data", (data) => { result.errors += data; });
    const closed = once(child, "close");
    const ready = Promise.race([once(child, "message"), closed.then(() => [])]);
    return { child, ready, closed, result };
  });

  try {
    // Release both writers only after they have observed the same ref.
    const tokens = await Promise.all(writers.map((writer) => writer.ready));
    for (const [token] of tokens) assert.deepEqual(token, pinned.revision);
    for (const { child } of writers) child.send("write");
    const exits = await Promise.all(writers.map((writer) => writer.closed));
    for (const { result } of writers) assert.equal(result.errors, "");
    const stale = exits.findIndex(([code]) => code === 0);
    assert.notEqual(stale, -1);
    assert.equal(writers[stale].result.output, "ERR_GOVERNANCE_REVISION_CONFLICT");
    const winner = 1 - stale;
    assert.deepEqual(exits[winner], process.platform === "win32" ? [86, null] : [null, "SIGKILL"]);
    assert.equal(writers[winner].result.output, "");

    const recovered = JSON.parse(execFileSync(process.execPath, [...args, "read"], {
      encoding: "utf8", timeout: 10000,
    }));
    assert.deepEqual(recovered.value, { slot: writers[winner].result.slot });
    assert.deepEqual(recovered.revision, store.getRevision());
    assert.equal(git("rev-list", "--count", pinned.commit + ".." + ref).trim(), "1");
    assert.equal(git("rev-parse", ref + "^").trim(), pinned.commit);
    assert.equal(git("diff", "--name-only", pinned.commit, ref).trim(), key);
  } finally {
    for (const { child } of writers) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
    await Promise.allSettled(writers.map((writer) => writer.closed));
  }
});
