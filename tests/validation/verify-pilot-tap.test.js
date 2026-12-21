"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { inspect } = require("./verify-pilot-tap.cjs");

const location = require("node:path").resolve("tests/secrets/keychain-account-isolation.test.js");
const title = "a failed backend update restores both scripts, prior backups and ownership before retry";
const baseline = "375f333c59307a0aebd3d7ca2bf64b13c7d6cb24";
const repaired = "b4a7b3144e3e0fcd1209970a1728a095b9a9ac75";
function sample(red) {
  return {
    phase: red ? "T1" : "T2", exit: red ? 1 : 0,
    testBlob: "4e028581dd6e3d7e1d5d3e142708d402413a1193",
    sourceBlob: red ? baseline : repaired, repairBlob: red ? undefined : repaired,
    tap: ["TAP version 13", "# Subtest: " + title, (red ? "not ok" : "ok") + " 1 - " + title,
      "  ---", "  duration_ms: 20.05", "  type: 'test'",
      ...(red ? ["  location: '" + location + ":178:1'", "  failureType: 'testCodeFailure'", "  error: |-",
        "    The expression evaluated to a falsy value:", "    ",
        "      assert.ok(!result.applied.includes(rel) && !result.backedUp.includes(rel))", "    ",
        "  code: 'ERR_ASSERTION'", "  name: 'AssertionError'", "  expected: true", "  actual: false",
        "  operator: '=='", "  stack: |-", "    TestContext.<anonymous> (" + location + ":211:14)",
        "    Test.run (node:internal/test_runner/test:1292:17)"] : []),
      "  ...", "1..1", "# tests 1", "# suites 0", "# pass " + Number(!red), "# fail " + Number(red),
      "# cancelled 0", "# skipped 0", "# todo 0", "# duration_ms 100.00", ""].join("\n"),
  };
}

test("observations cannot advance tasks or authenticate a host", () => {
  for (const phase of ["T1", "T2", "T3", "rollback"]) {
    const result = inspect({ ...sample(phase === "T1" || phase === "rollback"), phase });
    assert.equal(result.hostVerified, false);
    assert.equal(result.executionAuthorized, false);
    assert.equal(result.authority, "none");
    assert.match(result.tapSha256, /^[a-f0-9]{64}$/);
  }
});

test("reject a file-only green result, a skip, partial or multiple runs", () => {
  const event = sample(false);
  for (const tap of [event.tap.replaceAll(title, "tests/secrets/keychain-account-isolation.test.js"),
    event.tap.replace("# skipped 0", "# skipped 1"), event.tap.replace("ok 1", "not ok 1"),
    event.tap.replace(title, title + " # SKIP"), event.tap + event.tap, event.tap.slice(0, -40),
    event.tap.replace("  ---", "Bail out!"), event.tap.replace("  ...", "  ok 2 - extra\n  ..."),
    event.tap.replace("  type: 'test'", "  code: 'ERR_ASSERTION'"), "x".repeat(65537)]) {
    assert.throws(() => inspect({ ...event, tap }));
  }
});

test("reject unrelated failures and mismatched test, baseline or candidate inputs", () => {
  const red = sample(true);
  for (const change of [{ exit: 0 }, { phase: "unsupported" }, { sourceBlob: repaired },
    { testBlob: "9760e06511c754a5ca2cf6817129d54414829da5" },
    { tap: red.tap.replace("211:14", "212:14") }, { tap: red.tap.replace("ERR_ASSERTION", "ENOENT") },
    { tap: red.tap.replace("result.applied", "other.applied") }]) {
    assert.throws(() => inspect({ ...red, ...change }));
  }
  const fixed = sample(false);
  for (const change of [{ exit: 1 }, { repairBlob: undefined }, { phase: "T3", repairBlob: "1".repeat(40) },
    { repairBlob: baseline, sourceBlob: baseline }]) {
    assert.throws(() => inspect({ ...fixed, ...change }));
  }
});

test("failure and rollback require the exact error block, test location and first stack frame", () => {
  const event = sample(true);
  const original = event.tap;
  for (const phase of ["T1", "rollback"]) {
    for (const tap of [
      original.replace("  stack: |-", "  other: |-"),
      original.replace("    TestContext.", "    wrong (unrelated.js:5:7)\n    TestContext."),
      original.replaceAll("keychain-account-", "other-keychain-account-"),
      original.replace(":178:1", ":179:1"),
      original.replace("      assert.ok", "  comment: |-\n      assert.ok"),
      original.replace("  code: ", "  code: 'EIO'\n  code: "),
      original.replace("  stack: |-", "  stack: |-\n  stack: |-"),
      original.replace("  error: |-", "  error: |-\n    unrelated failure"),
    ]) assert.throws(() => inspect({ ...event, phase, tap }));
  }
});
