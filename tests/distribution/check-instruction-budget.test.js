"use strict";

// ---------------------------------------------------------------------------
// Instruction file budget gate — reverse verification.
//
// Root and shipped template instruction files must stay within 24 KiB. The
// gate measures LF-normalized bytes, so a Windows CRLF checkout does not
// false-positive, and it must fail for both the root router and a shipped
// template entry file.
// ---------------------------------------------------------------------------

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const {
  DEFAULT_INSTRUCTION_BUDGET_BYTES,
  measureInstructionText,
} = require("../../lib/instruction-budget");
const setup = require("../../lib/setup/index.js");

const ROOT = path.resolve(__dirname, "..", "..");
const CHECK = path.join(ROOT, "scripts", "check-instruction-budget.js");

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
}

function buildFixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-instruction-budget-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files || {})) write(path.join(root, rel), content);
  return root;
}

function runCheck(root) {
  return spawnSync(process.execPath, [CHECK, "--root", root], {
    encoding: "utf8",
    cwd: ROOT,
  });
}

test("the check passes when root and template instruction files are small", (t) => {
  const root = buildFixture(t, {
    "AGENTS.md": "# Router\n",
    "templates/_shared/.agent/rules/instruction-file-budget.md": "# Rule\n",
    "templates/en/integrations/dsh/AGENTS.md": "# dsh anchor\n",
  });
  const result = runCheck(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /instruction-file-budget: 2 instruction file/);
});

test("a root AGENTS.md over 24 KiB fails", (t) => {
  const root = buildFixture(t, {
    "AGENTS.md": "- " + "x".repeat(DEFAULT_INSTRUCTION_BUDGET_BYTES),
  });
  const result = runCheck(root);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /AGENTS\.md/);
  assert.match(result.stdout, new RegExp(String(DEFAULT_INSTRUCTION_BUDGET_BYTES)));
});

test("the check fails closed when no instruction file is found", (t) => {
  const root = buildFixture(t, {
    "README.md": "# Framework\n",
    "templates/_shared/README.md": "# Template\n",
  });
  const result = runCheck(root);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /no instruction files found/);
});

test("a template instruction file over 24 KiB fails", (t) => {
  const root = buildFixture(t, {
    "AGENTS.md": "# Router\n",
    "templates/zh/integrations/dsh/AGENTS.md": "x".repeat(DEFAULT_INSTRUCTION_BUDGET_BYTES + 1),
  });
  const result = runCheck(root);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /templates\/zh\/integrations\/dsh\/AGENTS\.md/);
});

test("the byte limit is inclusive and CRLF-normalized", (t) => {
  const exact = "a\r\n".repeat(DEFAULT_INSTRUCTION_BUDGET_BYTES / 2);
  const root = buildFixture(t, { "AGENTS.md": exact });
  assert.equal(runCheck(root).status, 0);

  write(path.join(root, "AGENTS.md"), exact + "b");
  const over = runCheck(root);
  assert.equal(over.status, 1);
  assert.match(over.stdout, /over 24576 B/);
});

test("the framework repository itself is within budget", () => {
  const result = runCheck(ROOT);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("the instruction-file-budget rule ships in the shared layer and the zh overlay", () => {
  assert.ok(fs.existsSync(path.join(ROOT, "templates/_shared/.agent/rules/instruction-file-budget.md")));
  assert.ok(fs.existsSync(path.join(ROOT, "templates/zh/.agent/rules/instruction-file-budget.md")));
});

test("a freshly generated root AGENTS.md stays within the budget", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-agents-md-generated-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cwd, ".agent", "hooks"), { recursive: true });
  setup.ensureAgentEntryFile({
    cwd,
    lang: "en",
    templateDir: path.join(ROOT, "templates", "en"),
  });
  const bytes = measureInstructionText(fs.readFileSync(path.join(cwd, "AGENTS.md"), "utf8"));
  assert.ok(bytes <= DEFAULT_INSTRUCTION_BUDGET_BYTES, `generated AGENTS.md is ${bytes} B`);
});
