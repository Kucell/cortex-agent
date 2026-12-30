"use strict";

// Inspect one observation from the #44 pilot. This helper never runs the
// candidate, authenticates a host, advances a task or grants authority.
// From each isolated checkout with the test overlay already applied:
// node /trusted/verify-pilot-tap.cjs T1 "$exit_code" < observation.tap
// T2 and T3 additionally require the same independently recorded repair blob.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const title = "a failed backend update restores both scripts, prior backups and ownership before retry";
const overlay = "4e028581dd6e3d7e1d5d3e142708d402413a1193";
const original = "375f333c59307a0aebd3d7ca2bf64b13c7d6cb24";
const maxBytes = 65536;

function check(condition, reason) {
  if (!condition) throw new Error(reason);
}

function inspect({ phase, exit, tap, testBlob, sourceBlob, repairBlob }) {
  check(["T1", "T2", "T3", "rollback"].includes(phase), "phase");
  const red = phase === "T1" || phase === "rollback";
  check(testBlob === overlay, "test_blob");
  if (red) check(sourceBlob === original && repairBlob === undefined, "baseline_blob");
  else check(typeof repairBlob === "string" && /^[0-9a-f]{40}$/.test(repairBlob) &&
    repairBlob !== original && sourceBlob === repairBlob, "repair_blob");
  check(exit === (red ? 1 : 0), "exit_code");
  check(typeof tap === "string" && Buffer.byteLength(tap) <= maxBytes, "tap_size");
  const lines = tap.replace(/\r\n/g, "\n").trimEnd().split("\n");
  check(lines[0] === "TAP version 13" && lines[1] === "# Subtest: " + title &&
    lines[2] === (red ? "not ok" : "ok") + " 1 - " + title, "case_name");
  check(lines[3] === "  ---" && lines[lines.length - 10] === "  ...", "diagnostics");
  const fields = lines.slice(4, -10);
  check(fields.every(s => s.startsWith("  ") && !/^\s*(?:(?:not )?ok\b|Bail out!|# Subtest:|1\.\.)/i.test(s)),
    "unexpected_result");
  check(fields.filter(s => s === "  type: 'test'").length === 1 &&
    fields.filter(s => /^  duration_ms: [0-9]+(?:\.[0-9]+)?$/.test(s)).length === 1, "case_type");
  if (red) {
    // This is a contract for one fixed Node 24 fixture, not a generic TAP parser.
    // Match the diagnostic block in order. A substring in another field or a
    // later frame must never stand in for the assertion at the failure site.
    const file = path.resolve("tests/secrets/keychain-account-isolation.test.js");
    const diagnostic = [
      "  type: 'test'", "  location: '" + file + ":178:1'", "  failureType: 'testCodeFailure'",
      "  error: |-", "    The expression evaluated to a falsy value:", "",
      "      assert.ok(!result.applied.includes(rel) && !result.backedUp.includes(rel))", "",
      "  code: 'ERR_ASSERTION'", "  name: 'AssertionError'", "  expected: true", "  actual: false",
      "  operator: '=='", "  stack: |-", "    TestContext.<anonymous> (" + file + ":211:14)",
    ];
    check(diagnostic.every((value, index) => fields[index + 1]?.trimEnd() === value) &&
      fields.slice(1 + diagnostic.length).every(s => /^    [^ ]/.test(s)), "wrong_failure");
  } else {
    check(fields.length === 2, "unexpected_diagnostic");
  }
  const summary = ["1..1", "# tests 1", "# suites 0", "# pass " + Number(!red),
    "# fail " + Number(red), "# cancelled 0", "# skipped 0", "# todo 0"];
  check(lines.slice(-9, -1).join("\n") === summary.join("\n") &&
    /^# duration_ms [0-9]+(\.[0-9]+)?$/.test(lines.at(-1)), "tap_summary");
  return { phase, observation: red ? "expected_assertion" : "named_case_passed",
    sourceBlob, testBlob, tapSha256: createHash("sha256").update(tap).digest("hex"),
    authority: "none", hostVerified: false, executionAuthorized: false };
}

function fileBlob(relative) {
  let file = process.cwd();
  for (const name of relative.split("/")) {
    file = path.join(file, name);
    check(!fs.lstatSync(file).isSymbolicLink(), "linked_input");
  }
  const st = fs.statSync(file);
  check(st.isFile() && st.size <= maxBytes, "input_file");
  const bytes = fs.readFileSync(file);
  return createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
}

async function main() {
  const [phase, status, repairBlob] = process.argv.slice(2);
  check(process.argv.length <= 5 && /^[01]$/.test(status), "arguments");
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    check(size <= maxBytes, "tap_size");
    chunks.push(chunk);
  }
  const result = inspect({ phase, exit: Number(status), repairBlob,
    tap: Buffer.concat(chunks).toString("utf8"),
    testBlob: fileBlob("tests/secrets/keychain-account-isolation.test.js"),
    sourceBlob: fileBlob("lib/script/manifest.js") });
  console.log(JSON.stringify(result));
}

if (require.main === module) main().catch(error => {
  console.error(JSON.stringify({ rejected: error.code || error.message, executionAuthorized: false }));
  process.exitCode = 2;
});
module.exports = { inspect };
