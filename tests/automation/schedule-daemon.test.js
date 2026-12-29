"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const scheduler = require("../../lib/automation/scheduler");

const root = path.resolve(__dirname, "../..");

function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "schedule-daemon-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// No IPC channel, inherited stdin or keep-alive timer in the child.
for (const pending of [false, true]) {
  test("daemon stays alive while " + (pending ? "nothing is due" : "empty"), async (t) => {
    const dir = project(t);
    if (pending) {
      const def = scheduler.validateSchedule({
        id: "later", agent_id: "dsh:worker", task: "later", every: "1d",
      });
      scheduler.writeSchedule(dir, { ...def, last_run_at: new Date().toISOString() });
    }

    const child = spawn(process.execPath, [
      "bin/cli.js", "schedule", "daemon", "--project", dir, "--interval", "1",
    ], { cwd: root, stdio: ["ignore", "pipe", "pipe"], timeout: 15000, killSignal: "SIGKILL" });
    let stdout = "";
    let stderr = "";
    let stopped = false;
    child.stderr.setEncoding("utf8").on("data", (data) => { stderr += data; });
    child.stdout.setEncoding("utf8").on("data", (data) => {
      stdout += data;
      if (!stopped && stdout.split("\n").length > 3) {
        stopped = child.kill(pending && process.platform !== "win32" ? "SIGINT" : "SIGTERM");
      }
    });
    const [code, signal] = await once(child, "close");
    assert.equal(stderr, "");
    const ticks = stdout.trim().split("\n");
    assert.equal(ticks.length, 3);
    assert.ok(stopped);
    // Windows forcibly terminates child processes on kill. The isolated
    // signal test below exercises graceful shutdown on all platforms.
    if (process.platform !== "win32") assert.deepEqual([code, signal], [0, null]);
    for (const tick of ticks) {
      assert.ok(tick.startsWith("tick ") && tick.includes("ran 0, skipped " + Number(pending)), tick);
    }
  });
}

// Run in a separate process so signals and clock changes cannot affect
// the test runner. Accelerate only the sleep between real daemon ticks.
async function checkListeners() {
  const assert = require("node:assert/strict");
  const timers = require("node:timers/promises");
  const sleep = timers.setTimeout;
  let failSleep = false;
  timers.setTimeout = async (_, ...args) => {
    if (failSleep) throw new Error("timer fault");
    return sleep(1, ...args);
  };
  const scheduler = require("./lib/automation/scheduler");
  const { scheduleCommand } = require("./lib/commands/schedule-cli");
  const run = (...extra) => scheduleCommand({
    args: ["schedule", "daemon", "--project", process.argv[1], "--json", ...extra],
  });
  const signals = ["SIGINT", "SIGTERM"];
  const external = () => {};
  for (const name of signals) process.on(name, external);
  const listeners = () => signals.map((name) => process.listeners(name));
  const baseline = listeners();
  let count = 0;
  console.log = () => { count++; };
  assert.equal(await run("--once"), 0);
  assert.equal(count, 1);
  assert.deepEqual(listeners(), baseline);
  assert.equal(await run("--once", "--interval", "2147484"), 2);
  const tick = scheduler.tick;
  scheduler.tick = async () => { throw new Error("tick fault"); };
  assert.equal(await run(), 3);
  assert.deepEqual(listeners(), baseline);
  scheduler.tick = tick;
  failSleep = true;
  assert.equal(await run(), 3);
  assert.deepEqual(listeners(), baseline);
  failSleep = false;

  for (const stop of signals) {
    count = 0;
    scheduler.tick = async (options) => {
      listeners().forEach((list, i) => {
        assert.ok(list.includes(external));
        assert.equal(list.length, baseline[i].length + 1);
      });
      const result = await tick(options);
      if (count === 0) result.counts.failed = 1;
      if (count === 99) {
        process.emit(stop);
        process.emit(stop);
      }
      return result;
    };
    assert.equal(await run(), 3);
    assert.equal(count, 100);
    assert.deepEqual(listeners(), baseline);
  }
  process.stdout.write("checked");
}

test("daemon cleans up on once, errors and both signals, retaining the worst exit code", (t) => {
  const probe = spawnSync(process.execPath, [
    "-e", "(" + checkListeners.toString() + ")().catch(e => { console.error(e); process.exitCode = 1; })",
    project(t),
  ], { cwd: root, encoding: "utf8", timeout: 15000 });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stderr, /ERR_SCHEDULE_USAGE/);
  assert.match(probe.stderr, /tick fault/);
  assert.match(probe.stderr, /timer fault/);
  assert.doesNotMatch(probe.stderr, /MaxListenersExceededWarning|TimeoutOverflowWarning/);
  assert.equal(probe.stdout, "checked");
});
