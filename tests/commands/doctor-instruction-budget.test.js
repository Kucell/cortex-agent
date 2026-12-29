"use strict";

// ─── doctor instruction-file budget surface ───────────────────────────────────
//
// Root AGENTS.md is loaded into every session's prompt, so doctor reports its
// size against the 24 KiB budget (rule instruction-file-budget.md). The JSON
// envelope pins the machine-readable contract; the helper test covers the
// CRLF-normalized byte count.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { doctor } = require("../../lib/commands/doctor");
const {
  DEFAULT_INSTRUCTION_BUDGET_BYTES,
  inspectInstructionFiles,
} = require("../../lib/instruction-budget");

function mkRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "cortex-doctor-budget-"));
}

function captureStdout() {
  const chunks = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => { chunks.push(String(chunk)); return true; };
  return { restore: () => { process.stdout.write = orig; return chunks.join(""); } };
}

async function doctorJson(root) {
  const ctx = {
    cwd: root,
    lang: "en",
    templateDir: path.join(root, "no-such-template"),
    options: { json: true },
  };
  const captured = captureStdout();
  let out = "";
  try {
    await doctor(ctx);
  } finally {
    out = captured.restore();
  }
  return JSON.parse(out.slice(out.indexOf("{")));
}

test("doctor --json exposes instruction_budget for a normal AGENTS.md", async (t) => {
  const root = mkRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
  fs.writeFileSync(path.join(root, "AGENTS.md"), "# Router\n\nLoad .agent/rules.\n", "utf8");

  const parsed = await doctorJson(root);
  assert.ok(parsed.instruction_budget, "instruction_budget field is required");
  assert.equal(parsed.instruction_budget.limit_bytes, DEFAULT_INSTRUCTION_BUDGET_BYTES);
  const agents = parsed.instruction_budget.files.find((file) => file.name === "AGENTS.md");
  assert.ok(agents, "AGENTS.md must be listed");
  assert.equal(agents.bytes, Buffer.byteLength("# Router\n\nLoad .agent/rules.\n", "utf8"));
  assert.equal(agents.over_budget, false);
  assert.equal(parsed.instruction_budget.over_budget, false);
});

test("doctor --json reports an AGENTS.md over the 24 KiB budget", async (t) => {
  const root = mkRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
  fs.writeFileSync(path.join(root, "AGENTS.md"), "- " + "x".repeat(DEFAULT_INSTRUCTION_BUDGET_BYTES), "utf8");

  const parsed = await doctorJson(root);
  assert.equal(parsed.instruction_budget.over_budget, true);
  const agents = parsed.instruction_budget.files.find((file) => file.name === "AGENTS.md");
  assert.equal(agents.over_budget, true);
  assert.ok(agents.bytes > DEFAULT_INSTRUCTION_BUDGET_BYTES);
});

test("instruction budget normalizes CRLF before counting bytes", (t) => {
  const root = mkRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  // normalized "a\n" repeated: 2 bytes each. At the limit the CRLF file is
  // 1.5x bigger on disk but must still be accepted.
  const lines = DEFAULT_INSTRUCTION_BUDGET_BYTES / 2;
  fs.writeFileSync(path.join(root, "AGENTS.md"), "a\r\n".repeat(lines), "utf8");
  const atLimit = inspectInstructionFiles(root);
  assert.equal(atLimit.files[0].bytes, DEFAULT_INSTRUCTION_BUDGET_BYTES);
  assert.equal(atLimit.files[0].over_budget, false);

  fs.writeFileSync(path.join(root, "AGENTS.md"), "a\r\n".repeat(lines) + "b", "utf8");
  const over = inspectInstructionFiles(root);
  assert.equal(over.over_budget, true);
});

test("instruction budget counts raw bytes instead of decoding replacement characters", (t) => {
  const root = mkRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "AGENTS.md"), Buffer.from([0x61, 0xff, 0x0d, 0x0a]));
  const result = inspectInstructionFiles(root);
  assert.equal(result.files[0].bytes, 3);
});

test("instruction budget only counts files that exist", (t) => {
  const root = mkRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "AGENTS.md"), "small\n", "utf8");
  const result = inspectInstructionFiles(root);
  assert.deepEqual(result.files.map((file) => file.name), ["AGENTS.md"]);
  assert.equal(result.over_budget, false);
});
