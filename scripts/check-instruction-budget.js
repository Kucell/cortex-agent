#!/usr/bin/env node
"use strict";

// ─── Check Instruction File Budget ───────────────────────────────────────────
//
// Mechanical gate for the L1 rule `instruction-file-budget.md`: the root
// AGENTS.md (and CLAUDE.md / GEMINI.md) and the instruction files cortex-agent
// ships under templates/** must stay within 24 KiB.
//
// A root AGENTS.md is loaded into every agent session's prompt. Append-only
// "implementation record" sections can grow it from a few KB to hundreds of
// KB without any test failing; hosts then truncate the tail while the head
// still costs tokens on every request. This gate measures bytes.
//
// Run:
//   node scripts/check-instruction-budget.js [--root <dir>] [--verbose]
//
// Exit codes: 0 = all within budget, 1 = at least one file is over budget.

const fs = require("node:fs");
const path = require("node:path");
const {
  DEFAULT_INSTRUCTION_BUDGET_BYTES,
  INSTRUCTION_FILE_NAMES,
  measureInstructionBytes,
} = require("../lib/instruction-budget");

const DEFAULT_ROOT = path.resolve(__dirname, "..");
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "coverage"]);

function isInstructionFile(name) {
  return INSTRUCTION_FILE_NAMES.includes(name);
}

function walk(dir, acc) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return acc;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name), acc);
    } else if (entry.isFile() && isInstructionFile(entry.name)) {
      acc.push(path.join(dir, entry.name));
    }
  }
  return acc;
}

function listTargets(root) {
  const targets = [];
  for (const name of INSTRUCTION_FILE_NAMES) {
    const file = path.join(root, name);
    try {
      if (fs.statSync(file).isFile()) targets.push(file);
    } catch (_) {
      /* absent is fine here: the presence checks live elsewhere */
    }
  }
  const templatesDir = path.join(root, "templates");
  if (fs.existsSync(templatesDir)) walk(templatesDir, targets);
  return [...new Set(targets)].sort();
}

function main() {
  const args = process.argv.slice(2);
  const verbose = args.includes("--verbose") || args.includes("-v");
  const rootIndex = args.indexOf("--root");
  const root = rootIndex >= 0 && args[rootIndex + 1]
    ? path.resolve(args[rootIndex + 1])
    : DEFAULT_ROOT;

  const limit = DEFAULT_INSTRUCTION_BUDGET_BYTES;
  const targets = listTargets(root);
  if (targets.length === 0) {
    console.log("❌ instruction-file-budget: no instruction files found; refusing an empty scan");
    console.log("  Checked the repository root and templates/ for AGENTS.md, CLAUDE.md, GEMINI.md.");
    process.exitCode = 1;
    return;
  }
  const over = [];
  for (const file of targets) {
    const bytes = measureInstructionBytes(fs.readFileSync(file));
    const rel = path.relative(root, file).split(path.sep).join("/");
    if (bytes > limit) over.push({ rel, bytes });
    if (verbose) console.log(`  ${bytes > limit ? "❌" : "✅"} ${rel}: ${bytes} B / ${limit} B`);
  }

  if (over.length > 0) {
    console.log(`❌ instruction-file-budget: ${over.length} file(s) over ${limit} B`);
    for (const item of over) {
      console.log(`  - ${item.rel}: ${item.bytes} B (limit ${limit} B)`);
    }
    console.log("  Move implementation records to docs/ or .agent/ and keep a link in the router.");
    console.log("  See templates/_shared/.agent/rules/instruction-file-budget.md");
    process.exitCode = 1;
    return;
  }

  console.log(`✅ instruction-file-budget: ${targets.length} instruction file(s) within ${limit} B`);
}

main();
