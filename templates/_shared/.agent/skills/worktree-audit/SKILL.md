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
node .agent/skills/worktree-audit/scripts/index.js --require-identity --identity-root ../repo-worktrees --json
```

The command is strictly read-only. It never stages, commits, stashes, resolves conflicts, aborts an operation, removes files, or changes branches.

Interpret `recovery_required` as a hard stop: the owning agent must explicitly resolve or abort the interrupted Git operation before `/worktree commit` or `/worktree merge` may continue.

`--require-identity` checks every non-primary worktree against the shared Agent Registry. A normal worktree is recorded when an agent entry has both a matching `worktree_path` and `branch`; a detached worktree matches on `worktree_path` only. The command exits 2 when any in-scope worktree lacks that record. Pass `--identity-root <dir>` to limit the gate to worktrees under the project worktree root; worktrees managed by other tools outside that root are not counted. Record the identity with `/worktree create` (see `workflows/worktree.md`) before doing work.
