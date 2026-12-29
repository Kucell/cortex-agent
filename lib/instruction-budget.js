"use strict";

// ─── Instruction file budget ──────────────────────────────────────────────────
//
// Root AGENTS.md (and CLAUDE.md / GEMINI.md) is loaded into the prompt of every
// agent session. It must stay a small router; implementation records belong in
// docs/ or .agent/ and are reached through a link. See
// templates/_shared/.agent/rules/instruction-file-budget.md.
//
// The byte count is normalized to LF so a Windows CRLF checkout does not report
// a different budget from a Unix checkout.

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_INSTRUCTION_BUDGET_BYTES = 24 * 1024;
const INSTRUCTION_FILE_NAMES = Object.freeze(["AGENTS.md", "CLAUDE.md", "GEMINI.md"]);

function measureInstructionBytes(bytes) {
  let normalized = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x0d && bytes[i + 1] === 0x0a) continue;
    normalized++;
  }
  return normalized;
}

function measureInstructionText(text) {
  return measureInstructionBytes(Buffer.from(String(text), "utf8"));
}

function inspectInstructionFiles(root, options = {}) {
  const limitBytes = Number.isInteger(options.limitBytes)
    ? options.limitBytes
    : DEFAULT_INSTRUCTION_BUDGET_BYTES;
  const files = [];
  for (const name of INSTRUCTION_FILE_NAMES) {
    const file = path.join(root, name);
    let stat;
    try {
      stat = fs.statSync(file);
    } catch (_) {
      continue;
    }
    if (!stat.isFile()) continue;
    let raw;
    try {
      raw = fs.readFileSync(file);
    } catch (_) {
      continue;
    }
    const bytes = measureInstructionBytes(raw);
    files.push({ name, bytes, limit_bytes: limitBytes, over_budget: bytes > limitBytes });
  }
  return {
    limit_bytes: limitBytes,
    files,
    over_budget: files.some((file) => file.over_budget),
  };
}

module.exports = {
  DEFAULT_INSTRUCTION_BUDGET_BYTES,
  INSTRUCTION_FILE_NAMES,
  measureInstructionBytes,
  measureInstructionText,
  inspectInstructionFiles,
};
