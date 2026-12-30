---
name: worktree
description: "使用 Git worktree 隔离多个 Agent 的并行开发，并通过 registry、locks、handoff 和 artifacts 做状态协调。"
type: procedure
applicable_to:
  - all
inputs: []
outputs: []
linked_skills: []
linked_rules: []
linked_workflows: []
owner: Kucell
last_verified: 2026-08-06
status: stable
---

<!-- EN translation pending: structural English skeleton; detailed Chinese body below is the source of truth. TODO: translate the PLAN/CREATE/STATUS/HANDOFF/SYNC/COMMIT/MERGE/VALIDATE steps, the merge approval resource binding, the downstream independent verification section, and the runtime-state sections fully into English. -->

# Worktree Collaboration Workflow (/worktree)

## Goal

Use Git worktrees to provide each Agent with an isolated workspace while keeping task state, locks, handoffs, and merge order recoverable.

`/worktree` does not replace `/parallel`, `/mission`, `/handoff`, or `/ship`. It adds workspace isolation and state synchronization between those workflows.

## Usage

```text
/worktree plan T-001 T-002
/worktree create T-001 --branch agent/T-001-auth
/worktree status
/worktree audit --dirty-only
/worktree reconcile <workspace-id>
/worktree handoff T-001 --to ../project-T-001
/worktree sync
/worktree commit T-001
/worktree merge T-001
/worktree validate T-001
```

## Core Rules

- 先读取 `.agent/rules/worktree-collaboration.md`。
- 每个 worktree 对应一个任务、一个分支、一个 Agent owner。
- 写入前必须获取 Progress Lock。
- handoff 必须记录 worktree path、branch、base commit、HEAD commit 和 git status。
- worktree 内完成一个可验证任务后必须及时 `/ship` 或 `/commit`。
- Hooks, sweepers, and Agents must not silently commit, stash, drop stashes, abort/continue Git operations, or clean dirty files.
- 合并前必须确认 registry、locks、artifacts、handoff 和 git 状态一致。
- 合并后必须在目标主线 worktree 重新验证功能。
- 若 Management API 存在，worktree 创建、锁获取、提交、合并、验证都必须写入 Run journal。
- worktree 创建或进入后调用 `cortex-agent dashboard ensure --project . --reason worktree`；shared `.agent` 必须复用已绑定 owner 的同一 Supervisor。

## PLAN

在创建 worktree 前：

1. 读取 `.agent/rules/task-decomposition.md` 和 `.agent/rules/worktree-collaboration.md`。
2. 读取 `.agent/plans/task-progress.md` 或 mission plan。
3. 判断哪些任务适合 worktree 并行。
4. 输出计划：

```text
Worktree 计划：
  T-001 → ../project-worktrees/T-001 → branch agent/T-001-auth → implementer
  T-002 → ../project-worktrees/T-002 → branch agent/T-002-ui → implementer

串行任务：
  T-000 contract baseline，必须先完成

共享风险：
  src/types/api.ts，禁止多个 worktree 同时修改
```

## CREATE

创建 worktree：

```bash
node .agent/workspaces/scripts/worktree-layout.js resolve --repo "$(pwd)" --task-id <task-id>
mkdir -p ../<repo>-worktrees
git worktree add ../<repo>-worktrees/<task-id> -b agent/<task-id>-<slug>
```

For an explicitly configured multi-repository workspace, pass `--root <workspace-root>/.worktrees/<repo>` (or set `CORTEX_WORKTREE_ROOT`) so the target becomes `<workspace-root>/.worktrees/<repo>/<task-id>`. The root must be outside the repository; a soft-link placeholder that resolves to the primary repository is blocked and must not be followed or replaced automatically.

默认目录必须是 `<repo-parent>/<repo>-worktrees/<task-id>[-slug]`，不得继续在项目父目录平铺 `<repo>-<task-id>`。迁移旧 worktree 前先运行只读 `plan` 审计 dirty 状态和活动进程，然后使用 `git worktree move`，不得用 Finder 或 `mv`。

然后在新 worktree 中：

1. 将子 worktree 的 `.agent` 链接到主 worktree 的同一份 `.agent`：

```bash
rm -rf ../<repo>-worktrees/<task-id>/.agent
ln -s "$(pwd)/.agent" ../<repo>-worktrees/<task-id>/.agent
```

2. 在子 worktree 中确认 `.agent` 指向共享目录：

```bash
test -L .agent && readlink .agent
```

3. 确认 `base_branch`、`base_commit`、`branch`、`worktree_path`、`agent_state_path` 与 `purpose`（一句话说明这个分支要完成什么）。
4. 在 registry 中 check-in，并把工作树身份一并写入：

```bash
node .agent/registry/scripts/agent-registry.js check-in \
  --agent-id <agent-id> \
  --role <role> \
  --model <model> \
  --task-id <task-id> \
  --owned-files <paths> \
  --worktree-path <worktree_path> \
  --branch <branch> \
  --base-branch <base-branch> \
  --base-commit <base-commit> \
  --agent-state-path <agent_state_path> \
  --purpose "<该分支的目标>"
```

`check-in` 会把这些字段持久化到 `.agent/registry/agents.json`；同一 agent 再次 check-in 时省略这些参数不会清除已记录值。创建完成后运行 `node .agent/skills/worktree-audit/scripts/index.js --require-identity`，确认非主 worktree 都已有匹配的 `worktree_path` + `branch` 记录。使用自定义 worktree 根时加 `--identity-root "$CORTEX_WORKTREE_ROOT"`，只校验该范围内的 worktree；detached worktree 只需 `worktree_path` 匹配。

5. 获取任务锁：

```bash
node .agent/locks/scripts/progress-lock.js acquire \
  --scope task:<task-id> \
  --agent-id <agent-id> \
  --ttl-seconds 3600 \
  --metadata-json '{"worktree_path":"../repo-T-001","branch":"agent/T-001-auth","agent_state_path":"../repo/.agent"}'
```

6. 记录 worktree 创建和锁获取事件：

```bash
cortex-agent runs checkpoint --project . \
  --run-id R-<task-id> \
  --task-id <task-id> \
  --agent-id <agent-id> \
  --role <role> \
  --kind implement \
  --status running \
  --phase acquiring_lock \
  --type lock_acquired \
  --worktree-path ../<repo>-<task-id> \
  --branch agent/<task-id>-<slug> \
  --activity "Worktree created and task lock acquired" \
  --message "Task lock acquired for worktree"
```

## STATUS

汇总所有 worktree 状态：

1. `git worktree list --porcelain`
2. 每个 worktree 的 `git status --short --branch`
3. registry active agents
4. held locks
5. latest Artifact Bus state
6. open handoffs

必须输出状态机结果，而不是固定建议：

| `worktree_state` | 判定条件 | `next_action` |
| :--- | :--- | :--- |
| `idle` | 没有非主 worktree、没有 active lock、没有 active agent | `/worktree plan <tasks>` |
| `planned` | 已有任务拆分或计划，但尚未创建 worktree | `/worktree create <task-id>` |
| `worktree_created` | worktree 已创建但无写入和无 lock | 获取 task/file lock 后 `/start-task` |
| `in_progress` | worktree 有改动、active agent 或 held lock | 达到可验证点后 `/worktree commit <task-id>` |
| `handoff_required` | 存在待接收 handoff 或状态不一致 | `/handoff resume <handoff>` |
| `merge_ready` | 源 worktree 干净且已有提交，验证已记录 | `/worktree merge <task-id>` |
| `merged` | 分支已合并但主线未验证 | `/worktree validate <task-id>` |
| `validation_failed` | 主线验证失败 | 修复或创建 `/handoff` |
| `validated` | 主线验证通过 | `/sync-plans`、`/update-refs` |
| `closed` | 任务已关闭，locks 已释放 | 清理或保留 worktree |

输出 JSON：

```json
{
  "type": "worktree_coordination_report",
  "worktree_state": "idle | planned | worktree_created | in_progress | handoff_required | merge_ready | merged | validation_failed | validated | closed",
  "status": "ready | blocked | merge_ready | validated",
  "worktrees": [],
  "locks": [],
  "handoffs": [],
  "human_summary": "一句话说明当前进度",
  "blocked_reasons": [],
  "next_action": "唯一推荐下一步",
  "next_actions": ["可选后续动作"]
}
```

同时输出一段人类可读摘要，说明为什么给出该 next_action。

## AUDIT

Before handoff, `/worktree commit`, `/worktree merge`, or any cleanup/migration, run the read-only audit:

```bash
node .agent/skills/worktree-audit/scripts/index.js --dirty-only --json
```

The audit reports state only and never changes Git or worktree contents.

| Audit state | Meaning | Gate / next action |
| :--- | :--- | :--- |
| `clean` | No uncommitted changes | Continue the normal state machine |
| `recovery_required` | Unmerged paths, normally from an interrupted merge/rebase/cherry-pick | Block `/commit` and `/merge`; the owner explicitly resolves+continues or explicitly aborts, then re-audits |
| `owner_action_required` | Tracked, untracked, or `dist/` changes | Owner explicitly commits verified changes, creates a handoff, or preserves the worktree for later recovery |
| `unavailable` | Worktree status cannot be read | Block cleanup/migration until it is readable |

- Whether `dist/` is ignored, rebuilt, or committed is decided by the target repository's delivery policy. Cortex does not add `.gitignore` rules or commit build output automatically.
- `oldest_observed_file_mtime` is filesystem evidence, not a proven dirty-state start time.
- After writes begin, the owner should produce a recoverable checkpoint within 30 minutes (a verified commit or handoff/Run journal). Without managed timestamps, report only `stale-suspected`; never mutate the worktree.

### CLEANUP PLAN (read-only)

Before any cleanup, run:

```bash
node .agent/skills/worktree-audit/scripts/index.js --require-clean --json
node .agent/skills/worktree-audit/scripts/index.js --cleanup-plan --base-ref origin/main --json
```

`--require-clean` sets `clean_check.ok=false` and exits 2 when any worktree is not `clean` (including `recovery_required` or `unavailable`). `--cleanup-plan` computes `cleanup.state` for every worktree without deleting anything, with top-level `cleanup_plan.counts` and `states` path lists:

- `protected`: primary/current worktree, or a worktree checked out on `main`/`master`; never auto-clean it.
- `in_progress`: an active Agent Registry entry, an unexpired matching lock, matching handoff evidence for an open task, or an open task.
- `owner_action_required`: dirty/unreadable worktree, no merge evidence, missing identity or task record, or unprovable task closure; the owner must resolve or archive first.
- `cleanup_ready`: not protected, HEAD is an ancestor of the base ref, worktree is clean, the registered task is closed, and no active evidence matched.

Default base ref tries `origin/main`, `main`, `origin/master`, then `master`; override with `--base-ref`. Merge evidence is Git ancestry only: a squash-merged branch is not an ancestor and stays `owner_action_required` for explicit verification, never force it. `cleanup_ready` is still a read-only candidate: require user confirmation, then run `git worktree remove` without `--force`.

Dirty submodules expose expected/actual HEAD, `head_matches`, `tracked_changes`, `untracked_count`, `size_bytes`, and `newest_observed_file_mtime` in `submodules[]`. Untracked content inside `.agent` is still dirty; the owner must decide whether to archive or keep it. A submodule without tracked-file changes must not be treated as clean while it contains untracked entries.

## HANDOFF

跨 worktree 交接时，先运行 `/handoff create`，并确保 Markdown 和 JSON payload 包含：

- `source_worktree`
- `target_worktree`
- `branch`
- `base_commit`
- `head_commit`
- `git_status`
- `locks_to_release`
- `locks_to_acquire`
- `artifact_refs`

Before creating a handoff, `/worktree` must run the owner- and Git-verified checkpoint, then the read-only reconcile:

```bash
node .agent/workspaces/scripts/workspace-runtime.js workspace checkpoint --payload-json '{"workspace_id":"WS-...","agent_id":"...","head_commit":"<git-head>","queue_item_id":"...","lock_scope":"task:...","artifact_ref":".agent/artifacts/..."}'
node .agent/workspaces/scripts/workspace-runtime.js workspace reconcile --id WS-...
```

When `reconciled=false`, do not hand off, merge, or mark the task complete. Correct the identity projection via the owner-owned checkpoint first. The interface only appends Queue/Lock/Artifact references and a verified current HEAD; it cannot arbitrarily overwrite an Identity.

交接完成后，来源 Agent 应释放不再持有的 lock，目标 Agent 在写入前重新获取 lock。

## SYNC

用于同步状态，不合并代码：

1. 扫描 worktree 列表。
2. 标记 stale registry entries。
3. 清理过期 locks。
4. 校验 handoff JSON。
5. 对比 task-progress / mission state / artifacts。
6. 输出需要人工处理的分歧。

## COMMIT

用于在 worktree 内及时收口一个可验证任务：

1. 确认当前 worktree 对应的 `task_id`、`branch`、`base_commit`。
2. 运行任务级验证命令，并把结果写入 Artifact Bus 或 mission milestone。
3. 执行 `/ship <task-id>`；若只是中间检查点，执行 `/commit`。
   - 验证命令开始/结束时追加 `command_started` / `command_finished`。
   - 验证通过追加 `validation_passed`；失败追加 `validation_failed` 并保持 run `status=running` 或 `failed`（按任务是否还能继续决定）。
4. 提交后记录：

```text
task_id: T-001
worktree_path: ../repo-T-001
branch: agent/T-001-auth
commit: <HEAD>
validation: <commands and exit codes>
```

5. 更新 handoff 或 coordination report，让 coordinator 知道该 worktree 已进入 `merge_ready` 或 `continue`。
6. 更新 Run journal：

```bash
cortex-agent runs checkpoint --project . \
  --run-id R-<task-id> \
  --type command_finished \
  --phase running_command \
  --message "Worktree commit completed"
```

## MERGE

合并前 gate：

- 源 worktree 工作区干净；如果不干净，先回到 `COMMIT` 或创建 handoff 说明原因。
- 源分支至少有一个清晰提交，且提交来自 `/ship` 或 `/commit`。
- 任务 lock 由当前 Agent 持有，或已经释放/转移。
- `/ship` 已完成或有明确豁免。
- worktree 内验证命令已记录。
- 没有未处理 handoff。
- 已通过只读 diff/status 和必要的项目验证评估冲突风险；如果需要 fetch/rebase，必须在冻结合并候选前完成。

### 资源绑定审批 (Resource-bound approval)

`/worktree` 是单任务分支合并的 owning workflow。先读取仓库规则、分支保护与任务计划，确定已批准的 integration strategy：`fast-forward`、`squash`、`local-merge` 或 `pr-handoff`。不得自行默认为某一种策略。

策略尚未冻结时，先提出一个明确策略并创建独立 Decision/Waitpoint；其 `resource_ref` 必须包含 proposed strategy、source/target branch 与当前 short SHA，ID 使用 `D-worktree-<task-id>-strategy-<source-short-sha>-<target-short-sha>-<resource-digest8>` 和对应 `WP-` ID。该请求使用 `type=merge`、`action=merge`，Waitpoint owner 为 `/worktree`。用户批准并由 `/worktree` 消费后，才把该策略作为本次候选的冻结输入。

完成必要的同步和冲突处理并固定最终 source/target commit 后，计算完整资源摘要，生成精确资源引用：

```text
git:<repository>#integrate:<source-branch>@<source-head>-><target-branch>@<target-head>#strategy:<integration-strategy>#digest:<resource-digest>
```

用同一个 `resource_ref` 创建 Decision 和 blocking Waitpoint：

```bash
cortex-agent decisions request --project . \
  --decision-id D-worktree-<task-id>-<source-short-sha>-<target-short-sha>-<resource-digest8> \
  --gate mission \
  --type merge \
  --requested-by worktree-coordinator \
  --task-id "<task-id>" \
  --prompt "Approve this exact worktree merge?" \
  --gate-action merge \
  --options '["approve","reject"]' \
  --resource-ref "<resource-ref>"

cortex-agent waitpoints create --project . \
  --waitpoint-id WP-worktree-<task-id>-<source-short-sha>-<target-short-sha>-<resource-digest8> \
  --gate mission \
  --owner-workflow /worktree \
  --reason "Exact commits and integration strategy require user approval" \
  --action merge \
  --resource-ref "<resource-ref>" \
  --decision-id D-worktree-<task-id>-<source-short-sha>-<target-short-sha>-<resource-digest8>
```

创建后停止，向用户显示包含本次资源摘要的 `/approve decision <decision-id>`。Dashboard 只能展示该请求，不能批准。用户解析后，由 `/worktree merge` 重新读取 Decision，确认状态为 `approved`、选项为 `approve`、用户解析证据完整，且 action/resource 与当前 source/target commit 和 integration strategy 完全一致，再消费 Waitpoint：

```bash
cortex-agent waitpoints release --project . \
  --waitpoint-id WP-worktree-<task-id>-<source-short-sha>-<target-short-sha>-<resource-digest8> \
  --gate owner \
  --owner-workflow /worktree \
  --decision-id D-worktree-<task-id>-<source-short-sha>-<target-short-sha>-<resource-digest8> \
  --released-by worktree-coordinator \
  --release-note "Approved Decision matches commits, strategy and resource digest"
```

若任一 commit 或 strategy 已变化，旧 Decision 不得复用；使用新的 short SHA/resource digest 创建新 Decision/Waitpoint。阶段级、多来源集成只报告“项目级 Checkpoint 集成路由尚未批准”，不得调用尚不存在的工作流。

准备合并候选时可以运行只读检查：

```bash
git diff --check
```

`git status`、`git diff`、`git diff --check` 和本地日志读取是普通只读检查，不需要 Decision。`git fetch` 会访问远端但不重写工作区，应在执行前明确展示远端和目的，并创建 `external_side_effect` Decision/Waitpoint；rebase 会重写 source commits，必须单独走 `destructive` Decision/Waitpoint。二者都必须在 merge Decision 创建前完成。Waitpoint 释放后不得再 rebase 或改变 source/target HEAD。

执行时只采用资源中已批准的仓库策略：

| Strategy | 执行边界 |
| :--- | :--- |
| `fast-forward` | 使用仓库批准的 fast-forward 命令，并验证 target 正好推进到 approved source。 |
| `squash` | 使用仓库批准的 squash 流程；生成提交时转入 `/commit`，不得隐式提交。 |
| `local-merge` | 使用仓库配置的本地 merge 参数，不硬编码 `--no-ff` 或其他策略。 |
| `pr-handoff` | 不在本地合并；创建 PR/handoff 所需证据，push 和创建 PR 分别遵循外部副作用审批。 |

不得自动 reset、revert、push 或强推。合并前后分别追加 `merge_started` / `merge_completed` Run event；如果冲突或失败，追加 `failed` 或 `blocked`。

## VALIDATE

合并后必须在目标主线 worktree 重新验证：

1. 运行项目关键测试、构建、lint 或用户指定验证命令。
2. 对 UI/设备/跨机器项目，按领域验证 skill 或 validation-contract 收集运行证据。
3. 运行 `git diff --check`。
4. 若验证失败：
   - 记录失败命令和证据
   - 优先在目标主线 worktree 修复
   - 若要回源 worktree 继续，创建 `/handoff`
5. 若验证通过：
   - 标记任务可关闭或已合并
   - 更新 Artifact Bus / mission milestone
   - 将 Run journal 更新为 `status=completed`、`phase=completed`，并追加 `completed` event。

合并并验证通过后：

1. 更新 `/sync-plans`。
2. 运行 `/update-refs`。
3. 必要时运行 `/publish-docs`。
4. check-out registry。
5. 释放 locks。
6. 清理或保留 worktree，按用户确认执行。

## Downstream Independent Verification

跨 worktree / 跨 agent 传递的产出在采信前必须独立验证，禁止链式信任（Cascade Failure 阻断）：

1. **核对上游 command-log 的 exit code**：采信上游 worktree 的产出前，核对上游 command-log 中对应命令的 exit code；只有 exit code 0 + 可见产物的结论才可作事实输入。
2. **核对 diff 或产物文件**：检查上游实际写入的 diff / 产物文件（`git diff`、`git show`、产物内容抽样），确认产出真实存在且与声称一致。
3. **验证后再依赖**：下游 worktree 基于上游产出做假设前，先跑最小验证动作（读取产物、运行针对性命令）。
4. **收口交叉复核**：合并后的主线验证阶段，对跨 worktree 传递的结论做交叉复核；发现问题即回退到出错节点修复，而非在错误基础上继续合并或放大。
5. **记录验证证据**：独立验证动作与结果写入 handoff、milestone 或 Run journal，与既有证据链一致。

> 参见 `.agent/rules/judgment-risks.md`（Cascade Failure 风险与针对性检查）。本小节不改变本工作流的状态机与 Gate ownership。

## 与其他工作流的协作 (Collaboration with Other Workflows)

- `/plan`：决定任务拆分和 worktree 候选。
- `/parallel`：可选择 worktree 作为并行执行载体。
- `/mission`：每个 milestone 可映射到一个或多个 worktree。
- `/handoff`：跨 worktree 转移上下文的唯一正式入口。
- `/ship`：每个 worktree 的任务收口入口。
- 项目级 Checkpoint、多来源排序集成：相关提案仍待批准；当前只报告待路由状态，不引用或执行不存在的工作流。

## Queue / Session 运行态写入 (Queue / Session Runtime Writes)

- `/worktree plan` 使用 `queues upsert --gate worktree` 建立批次；创建 worktree 并取得锁后，使用 `queues item --gate worktree` 写入 `running`、worktree path、agent 和 run。
- `/worktree commit` 仅在验证证据已记录后把 item 更新为 `done`；失败时写 `blocked`，不得删除 item 隐藏失败。
- 长时间持有 worktree 的 owner 可以 `sessions open` 并定期 heartbeat；handoff 或结束时通过 owner/handoff gate pause 或 close。
- 每次 Queue/Session 写入必须与对应 Run checkpoint 和 lock 状态一致。

## Communication Runtime Integration

`/worktree merge` 必须在合并策略与精确资源所有权的 Checkpoint 待批准时通过 decisions / waitpoints gate：

- 支持的 integration strategy：`fast-forward`、`squash`、`local-merge`、`pr-handoff`，每次合并必须记录 `#strategy:<integration-strategy>#digest:<resource-digest>` 作为资源指纹。
- Follow the full `--type merge` example above. Bind the Decision and Waitpoint to the same exact Git resource. The task link is for checkpoint tracking only. Merge approval cannot authorize dispatch.
- `waitpoints release --gate owner` 只能消费 matching approved Decision。
- 单任务（single-task）合并：必须显式 lock + handoff，避免多任务并发合并导致资源所有权漂移；其余策略仅作为 fallback。
- Checkpoint 状态挂在 Decision 的 `relations.task_ids` 上，pending approval 时标记 `Checkpoint`，用户批准后才进入合并步骤。
