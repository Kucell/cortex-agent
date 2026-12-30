---
name: worktree-audit
description: Read-only worktree dirty-state and cleanup-readiness audit; it classifies recovery-required, tracked, dist, untracked, and submodule changes without mutating Git state.
---

# Worktree Audit

Use this skill to inspect dirty worktrees before a handoff, commit, merge, cleanup, or recovery operation.

```bash
node .agent/skills/worktree-audit/scripts/index.js --dirty-only
node .agent/skills/worktree-audit/scripts/index.js --dirty-only --json
node .agent/skills/worktree-audit/scripts/index.js --repo /path/to/repository
node .agent/skills/worktree-audit/scripts/index.js --require-identity --json
node .agent/skills/worktree-audit/scripts/index.js --require-identity --identity-root ../repo-worktrees --json
node .agent/skills/worktree-audit/scripts/index.js --require-clean --json
node .agent/skills/worktree-audit/scripts/index.js --cleanup-plan --json
node .agent/skills/worktree-audit/scripts/index.js --cleanup-plan --base-ref origin/main --json
```

The command is strictly read-only. It never stages, commits, stashes, resolves conflicts, aborts an operation, removes files, or changes branches.

Interpret `recovery_required` as a hard stop: the owning agent must explicitly resolve or abort the interrupted Git operation before `/worktree commit` or `/worktree merge` may continue.

`--require-identity` checks every non-primary worktree against the shared Agent Registry. A normal worktree is recorded when an agent entry has both a matching `worktree_path` and `branch`; a detached worktree matches on `worktree_path` only. The command exits 2 when any in-scope worktree lacks that record. Pass `--identity-root <dir>` to limit the gate to worktrees under the project worktree root; worktrees managed by other tools outside that root are not counted. Record the identity with `/worktree create` (see `workflows/worktree.md`) before doing work.

`--require-clean` is the dirty-state gate: when any worktree is not `clean` (including `recovery_required` or `unavailable`), the command sets `clean_check.ok=false`, lists `clean_check.dirty`, and exits 2. Without this flag, reporting a dirty worktree still exits 0.

Dirty submodules (for example `.agent`) include a `submodules[]` detail object: expected gitlink and actual HEAD, `head_matches`, `tracked_changes`, `untracked_count`, `size_bytes`, and `newest_observed_file_mtime`. Size and newest-time scanning covers the submodule working tree (the `.git` directory is excluded) only when it is dirty. Untracked content inside a submodule is owner-visible dirt, not a clean result; the owner must archive, commit, or preserve it deliberately.

`--cleanup-plan` is a read-only checklist, not permission to delete. Each worktree gains a `cleanup` object and the report gains `cleanup_plan` (`counts` plus path lists under `states`). The four possible states are:

- `protected`: primary/current worktree, or a worktree checked out on `main`/`master`; never auto-clean it.
- `in_progress`: an active Agent Registry entry, an unexpired matching lock, matching handoff evidence for an open task, or an open task blocks cleanup.
- `owner_action_required`: dirty/unreadable worktree, no merge evidence, missing identity/task, or missing task closure evidence. Resolve or archive before cleanup.
- `cleanup_ready`: non-protected, HEAD is an ancestor of the base ref, worktree is clean, registered identity has a closed task, and no active state matched.

Merge evidence uses Git ancestry via `--base-ref` (default tries `origin/main`, `main`, `origin/master`, then `master`). A squash-merged branch is not an ancestor: the plan reports `merge.state=not_ancestor` and leaves it as `owner_action_required` for explicit verification; never force it into `cleanup_ready`. `--cleanup-plan` evaluates all worktrees before an optional `--dirty-only` display filter; a `cleanup_ready` candidate still needs explicit user confirmation and `git worktree remove` without `--force`. This script itself never removes anything.
