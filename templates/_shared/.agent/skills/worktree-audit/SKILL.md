---
name: worktree-audit
description: Read-only worktree dirty-state audit that classifies recovery-required, tracked, dist, and untracked changes without mutating Git state.
---

# Worktree Audit

Use this skill to inspect dirty worktrees before a handoff, commit, merge, cleanup, or recovery operation.

```bash
node .agent/skills/worktree-audit/scripts/index.js --dirty-only
node .agent/skills/worktree-audit/scripts/index.js --dirty-only --json
node .agent/skills/worktree-audit/scripts/index.js --repo /path/to/repository
node .agent/skills/worktree-audit/scripts/index.js --require-identity --json
```

The command is strictly read-only. It never stages, commits, stashes, resolves conflicts, aborts an operation, removes files, or changes branches.

Interpret `recovery_required` as a hard stop: the owning agent must explicitly resolve or abort the interrupted Git operation before `/worktree commit` or `/worktree merge` may continue.

`--require-identity` checks every non-primary worktree against the shared Agent Registry. A worktree is recorded when an agent entry has both a matching `worktree_path` and `branch`; the command exits 2 when any worktree lacks that record. Record the identity with `/worktree create` (see `workflows/worktree.md`) before doing work.
