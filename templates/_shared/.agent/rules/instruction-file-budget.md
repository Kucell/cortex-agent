---
title: "Instruction File Budget"
description: 'Root AGENTS.md (and CLAUDE.md / GEMINI.md) is a router loaded into every agent session. Keep it within 24 KiB; implementation records and lessons belong in docs/ or .agent/, linked from the router.'
type: rule
scope: L1
applicable_to:
  - all
linked_workflows: []
linked_skills: []
owner: Kucell
last_verified: 2026-12-23
status: stable
---

# Instruction File Budget — the router, not the log

> **Core rule**: the root `AGENTS.md` is a router that every agent session loads.
> Keep it within **24 KiB**; never let implementation records or lessons grow there.
> Put details in a linked document and leave a one-line search pointer.

## Why this is a gate

- Codex, Claude, DSH and other hosts load root `AGENTS.md` (and `CLAUDE.md` /
  `GEMINI.md`) into the prompt on every session. It is part of the prompt floor:
  every byte is re-sent regardless of the task.
- A single append-only "implementation record" section can grow without bound.
  One project went from ~3 KB to ~180 KB this way. Clients that truncate long
  instruction files then silently hide the tail while the head still costs
  tokens on every request.
- The loss is silent: it reads like documentation and no test fails. Measure
  bytes, not intent.

## Budgets

| File | Budget |
|---|---|
| root `AGENTS.md` | ≤ 24 KiB (24,576 bytes, CRLF normalized) |
| root `CLAUDE.md` / `GEMINI.md` | same 24 KiB budget |
| instruction files shipped under `templates/**` | same 24 KiB budget (framework CI) |

`cortex-agent doctor` prints an **instruction file budget** section and warns
when a project's root instruction file is over budget. `cortex-agent doctor
--json` exposes the same facts as
`instruction_budget { limit_bytes, files[], over_budget }`. The warning is
advisory; a project may also make it a hard CI gate (a byte check), as the
framework does for itself.

## What belongs where

| Content | Where |
|---|---|
| load order, rule entry points, hard constraints | root `AGENTS.md` (bounded) |
| implementation records, pitfalls, history | `docs/<topic>.md` (version controlled) |
| cross-session memory / handoff / run state | `.agent/memory/`, `.agent/runtime-continuity/` |
| long reference material | `.agent/references/` or `docs/` |

Keep the router entry short and link to the document. Example:

```markdown
## Implementation log

Full records: [docs/development/implementation-log.md](docs/development/implementation-log.md).
Search first: `rg -n "keyword" docs/development/implementation-log.md`, then read by line range.
New records go to that document, not this file.
```

## If you are over budget

1. Move the long content verbatim into a `docs/` document; do not drop history.
2. Replace it in the router with a link plus a one-line search instruction.
3. Re-measure, and add a CI byte check if the project can regress.
4. Change the budget only by a reviewed change to the constant
   (`DEFAULT_INSTRUCTION_BUDGET_BYTES` in `lib/instruction-budget.js`), never
   by appending around it.

## Anti-patterns

- Appending "implementation records" bullets to `AGENTS.md`.
- Losing a split because a later merge or snapshot re-introduced the old body;
  byte-check the file in CI.
- Pasting another agent's long instruction archive into the router.
