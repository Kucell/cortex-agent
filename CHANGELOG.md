# Changelog

All notable changes to `cortex-agent` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **worktree 清理准备度审计**：`worktree-audit` 新增 `--require-clean`（任一 worktree 不干净时退出 2）与只读 `--cleanup-plan`（`protected` / `in_progress` / `owner_action_required` / `cleanup_ready`，支持 `--base-ref`），统一结合合并祖先证据、身份与任务关闭状态、活跃 agent、未过期 lock 和 handoff 证据给出清理判定；dirty 子模块会报告 expected/actual HEAD、tracked/untracked 数量、大小和最新 mtime。该工具只做判定，不删除 worktree；squash merge 仍需人工核实。

## [1.16.1] - 2026-12-23

> **v1.16.1 是兼容维护版本，不新增公开 L3/执行权限。** 本版本汇总 v1.16.0（`f39f09a8`）到 `ceb6401f` 的 12 个合并：#206、#207、#208、#140、#196、#199、#200、#202、#209、#201、#198、#210。`dispatch execute`、`dispatch <task-id>`、`daemon` 和 `trigger` 仍为 Phase 0 占位入口；真实 Host 执行与自动派发边界保持不变。

### Added

- **Adaptive Memory Lifecycle P0（#206）**：新增 `memory health` 只读契约、lifecycle sidecar schema 与校验器、dry-run 零写入执行入口，以及可复算的基线脚本和固定语料；不改变既有记忆语义与健康判定口径。
- **指令文件预算门禁（#207）**：新增根 `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` 的 24 KiB 规则；`cortex-agent doctor` 输出指令文件预算并让 `doctor --json` 暴露 `instruction_budget`；新增 `check:instruction-budget` 并接入全量 CI，覆盖 `templates/**` 分发内容。
- **工作树身份记录与审计（#208）**：`agent-registry.js check-in` 支持 `worktree_path`、`branch`、`base_branch`、`base_commit`、`agent_state_path`、`purpose` 可选身份字段；`worktree-audit --require-identity` 可按 Agent Registry 检查非主 worktree，支持 detached worktree 的 path-only 匹配与 `--identity-root` 作用域审计，并同步中英文模板、规则和测试。

### Changed

- **发布状态与路线文档（#200）**：校正 v1.16.0 的发布状态和验证边界，明确 v1.16.1 只做兼容维护、v1.17.0 的受控连续开发架构与试点门槛。

### Fixed

- **设计 skill 的文档引用（#140）**：将 `design-system` skill 对 T-OD-001 的引用从模板未分发的项目相对路径改为框架仓库 URL，避免 `init` 后的项目引用落空。
- **发布预检的 gitlink 对齐（#209）**：将 CLI 发布预检的 `GITLINK` 常量更新到当前 `.agent` 指针 `1f4ab4e1`，消除 `npm Release Automatic Preflight` 的 governance gitlink drift。
- **Keychain 账户隔离与升级回退（#201，替代 #184）**：Keychain 凭据按 service 与 account 精确匹配；只迁移精确匹配的旧脚本，写入失败时恢复原文件、原备份及其账本归属；拒绝重复身份配置并兼容明确的尾注。
- **worktree 合并审批隔离（#198）**：中英文 worktree 审批示例改为 mission 入口、merge 类型与精确资源指纹；手动派发入口排除 `type=merge` 与 `gate.action=merge`，避免仅凭已批准状态和任务关联误用合并批准；公共 `dispatch execute` 仍为占位入口。
- **1.16.0 旧安装的 worktree 审批命令迁移（#210）**：显式 `cortex-agent update` 仅对与同语言 1.16.0 原始模板逐字节一致的 worktree 文档做一次性迁移，先校验摘要再原子替换并保留原文件硬链接备份；本地定制、Team Pack 管理或已有备份的文档保留，`--force-scripts` 也不覆盖流程文档，`upgrade` 保持增量添加语义。

### Tests

- **Decision 解析隔离回归（#196）**：新增 9 个负例，覆盖 `rejected` / `revision_requested` / `canceled` Decision 尝试释放 Waitpoint 时必须以 `decision_not_approved` 拒绝且状态快照零写入。
- **模板层与 v1.17 建议回归（#199）**：补充中英文模板层解析、审批隔离及三任务建议依赖/撤销的回归检查，确认建议状态不授予执行权限。
- **SQLite 跨进程替换回归稳定化（#202）**：将可控文件替换拒绝验证与自由并发观察分开，消除测试对调度偶然命中的依赖；未改生产 C 代码或 CI 重试策略。

## [1.16.0] - 2026-11-18

> **已发布，建议型范围（advisor-only）**。[GitHub Release](https://github.com/Kucell/cortex-agent/releases/tag/v1.16.0) 与 [npm Release #25](https://github.com/Kucell/cortex-agent/actions/runs/44248461930) 对应 [f39f09a8](https://github.com/Kucell/cortex-agent/commit/f39f09a819ccef51189368ff9efbca71a35062e9)。[2026-12-19 的 registry 核对记录](https://github.com/Kucell/cortex-agent/issues/193#issuecomment-7863788420) 给出的 1.16.0 gitHead 与该提交一致。
>
> 交付只读建议、提案准备、升级保护及修复。真实 L3 连续执行仍待独立验收。下方 1.15.7 至 1.15.14 条目记录开发阶段变更，各版本的 npm 发布状态需分别查证。

### Merged Since Published 1.15.6 Baseline (v1.15.6 → 11dc3ef0)

以下为从已发布的 `1.15.6` 到汇总时的提交 `11dc3ef0`之间已合并变更的概括，按能力域分组，不代表逐条变更清单。

- **受管 Registry 授权同步（#185）**：受 maintainer 管理的 Registry profile reconcile，要求 entry 与 policy 的 SHA-256 一致并保持禁用状态；补充 profile 修订号、审计摘要、模板契约与回归测试。
- **旧项目 Registry/README 升级（#187）**：`agents/agent.schema.json` 与 `agents/README.md` 纳入受管 ownership / backup 账本；软链、硬链与类型异常判为 `user_modified` 并跳过，不覆盖用户改动；新增 pre-reconcile 模板契约；修复升级在 JSON 报告模式下的提示输出。
- **verified L2 Team Pack preservation / force dry run（#188）**：新增 `verifiedTeamFiles()`，仅当 Team Pack receipt、pack 与已安装字节三者一致时才认定文件受管，否则回退到普通保护路径；受管文件在升级中跳过并记为 `team_pack_managed`；升级 dry-run 支持传递 `force`（`force: options.forceScripts === true`），报告新增 `teamManagedScripts` 字段。
- **symlink 可移植路径（#189）**：可移植路径门禁新增 Git 已追踪软链扫描，覆盖绝对路径与 `~` 目标、越界相对目标，以及指向 `templates/<layer>/` overlay 的软链。
- **dsh / schedule / vcs-pr（#180 区间，1.15.9 → 1.15.14）**：DSH dispatch 恢复可达（可加载 `dsh` adapter 类型、按真实 `dsh --profile headless` 契约调用、裸 `dsh` 探测与四态传输证据），新增 `dispatch-batch` 与 `dispatch-execute --session-id`；新增 `schedule` CLI；vcs-pr 增加 `merge_token_ref`、禁止 bot token 执行合并、阻断 Draft 提升；并接入自学习日更。
- **lease 与受管许可原语（#156 / #157 / #167 / #168 / #170 / #171 / #172 / #178 / #179）**：permit-bridge serve 入口与逆序释放；远端对端身份原语与逐调用 authority 闸门；跨机票据代理（回环监听与 SSH 反向转发属测试域承载）；租约作用域树（opt-in）；撤销列表陈旧上界与许可桥时限上界；作用域粒度提案。
- **其他合并项（#181 / #183 / #166 / #175 等）**：`.agent` gitlink 与工作流 `EXPECTED_GITLINK` 同步门禁并接入 pre-commit Gate 3；受管静态身份注册 / 启停 / 审计并统一拒绝禁用身份；Windows 生产传输的受管通道；runtime-artifacts closeout 约束。

### Added

- Add an opt-in session-archive proposal queue and shared English/Chinese evolution helpers. The default remains off; this path produces project-local metadata-only proposal records without copying raw archived text into proposal records, output, or long-term memory, or automatically applying proposals.
- Add proposal-only evolution contracts and side-effect-free reasoning-handoff preparation.
- Add a package-owned read-only next-action gap report for the CLI and local SDK, using bounded same-commit Task, advisory-plan, Mission-identity, Decision, and Waitpoint observations, plus a pure advisory-plan draft producer. Incomplete or changed bindings remain explicit gaps; the report does not authorize execution or establish ready-candidate acceptance.
- Add experimental Chat/GitHub review receipts as evidence transport, without promoting them to authoritative Tasks, Decisions, Waitpoints, or execution approval.
- Add development-only strict-approval/runtime fixtures and process-canary diagnostics using a fixed cooperative worker. These fixtures do not establish formal L3 autonomy or real AI Host acceptance.

### Fixed

- Preserve customized framework files and migration before-images during upgrade. Fail closed on detected planning, scanning, and migration errors, stop subsequent configuration/version writes after a failed migration, and retain the previous framework version when an update is incomplete.
- Separate Decision resolution from Waitpoint release or cancellation; downstream lifecycle changes require their own validated operation.
- Reference packaged Claude command, agent, and skill templates explicitly, retain the packaged `cortex-setup` entrypoint, and remove the default root skills alias that would otherwise be scanned in addition to the configured skills directory.
- Keep the root npm lockfile executable map aligned with the package manifest and enforce bin-map parity in the existing version-consistency regression.
- Remove the stale fixed skill count from Marketplace metadata.
- Restore the submodule mapping for the existing governance gitlink without initializing private governance content.
- Preserve executable modes for the English/Chinese evolution helpers and shared/local management entrypoints; the new shared evolution helper is executable as well.
- **跨工具锚点不再陈旧**：`docs/cortex-agent/anchor.md` 此前停在 v1.13.0，且没有任何机制会更新它——文件里写的「重跑 `cortex-agent export-anchor` 即可刷新」并不成立（该命令在文件已存在时只输出到 stdout）。现在锚点被纳入版本载体注册表：版本 bump 会用锚点模板重新渲染它，发包 PR 白名单随之自动放行该路径，发布一致性门禁会拒绝与生成器输出不一致的副本；同时 `export-anchor` 新增 `--write` 显式刷新，默认仍是只读导出。
- **发布触发路径对齐 npm 可信发布约束**：npm 自 2026-10-02 起拒绝由 `issue_comment` 事件触发的可信发布（Trusted Publishing / OIDC）令牌，原评论触发路径会在 `npm publish` 阶段报 404 而非授权失败。发布收敛为唯一的 owner `workflow_dispatch`，由 dispatch 携带 `release_pr` / `expected_sha` / `decision_id` / `waitpoint_id` 四项治理输入；owner 身份门禁与权威 Decision / Waitpoint 门禁在打标签前、打标签后、发布前三处生效边界同时执行，门禁强度不降级。

### Not Delivered in 1.16.0

- Public `dispatch execute`, `dispatch <task-id>`, `daemon` and `trigger` remain Phase 0 stubs. The bound next-action report retains `execution_authorized=false` and `authority_attested=false`. Review receipts retain `authority:none` and `execution_authorized=false`; neither authenticates an Owner or grants effect permission.
- Strict fixtures remain disabled by default and test workers are excluded from the npm package. Canonical control has no real platform source configured and `approved-installation` remains null. No controller deployment, permission change, bootstrap refresh or Linux probe is authorized by this scope.
- Real authority, Host admission/effect acceptance and the remaining formal28 checks are future L3 enablement gates, outside the advisor-only 1.16.0 scope.

### Historical Validation Evidence (previous candidate — not this release)

以下为**此前候选版本**（advisor-only 候选）的历史验证证据说明，保留用于追溯；**不构成**最终 `1.16.0` 制品的发布验证。

- 历史候选曾加入 exact-source tar file-manifest 与 digest 检查、插件结构检查、禁用 lifecycle 脚本的离线本地 tar 安装，以及隔离的合成升级保留检查。
- 历史候选曾对已发布的 `1.15.4` baseline tar 做过 registry 元数据与公开 Git tree 校验（含固定 SHA512 完整性与逐成员 blob/mode 检查）；其中 registry 签名与 provenance 仍未验证。
- 历史候选曾在四个全新中英文受管 / 自定义项目上验证「安装固定的 1.15.4 tar → 源码候选替换 → apply」的升级保留行为，20 条命令与 8 次 apply 保留了自定义内容、非空历史状态与可执行位。**该次历史运行使用两个标注 1.15.4 的包，不构成 1.15.4 → 1.16.0 的迁移证据**；版本元数据现为 1.16.0，任何后续迁移结果都需单独标明其确切来源与产物，不得据此推断发布状态。
- 历史候选曾在全新公开源码快照中运行既有九条 release CLI 回归（白名单环境变量、空命令搜索路径、临时 HOME/TMP 目录），成功运行正常退出，**未覆盖**超时清理分支。
- 该 advisor-only 范围变更本身不构成最终发布产物或其已发布基线版本迁移的验证；相关文档、一致性、边界、next-action、archive-proposal、升级与打包检查须针对经评审的候选重新记录。

### Release evidence

[运行 #24](https://github.com/Kucell/cortex-agent/actions/runs/44248251935) 跳过了实际发布。[运行 #25](https://github.com/Kucell/cortex-agent/actions/runs/44248461930) 执行了授权复查、标签写入、npm Trusted Publishing 和 GitHub Release 创建。发布步骤成功与独立核验 provenance 签名、制品内容和完整治理审计属于不同证据，后者仍需单独核对。

## [1.15.14] - 2026-11-09

### Added

- vcs-pr: optional `merge_token_ref` in `vcs.yml` — a dedicated human Maintainer PAT used only by the `merge` command (other commands keep the shared CI `token_ref`). `--token-ref` overrides it per call; an unresolvable ref fails with `merge_token_ref_unresolved`.
- gitlab backend: `merge()` now returns `merged_by` (the identity behind the token).

### Security

- gitlab backend: before `PUT /merge`, the token is checked against `/api/v4/user`; a bot identity fails with `gitlab_merge_bot_token_forbidden` **without sending any write request**, and the error carries the human-merge URL. This enforces the pull-request workflow rule (§9.1/§9.3) that bot / CI tokens must not merge or delete source branches — including the case where no `merge_token_ref` is configured and the merge falls back to the CI token.

## [1.15.13] - 2026-11-09

### Fixed

- `cortex-agent schedule` now treats `--help`, `-h` and a bare `schedule` as a request for the usage block (exit 0) instead of "unknown schedule subcommand" (exit 2), matching the rest of the CLI.

## [1.15.12] - 2026-11-09

### Added

- `cortex-agent schedule <add|list|remove|run|daemon>` — recurring model runs scheduled by cortex itself instead of an external cron entry that shells out to the CLI. Definitions live in `.agent/schedules/<id>.json` (agent, task or task file, `every` interval or 5-field `cron`, optional `session_id`, concurrency, timeout); each tick executes through the normal `agent dispatch-batch` path, so scheduled runs produce the same journals, statuses, and exit codes as manual ones. `schedule run` performs one due-check tick (an external timer can drive it); `schedule daemon --interval N` is the built-in loop. Run evidence is written under `.agent/runtime/schedules/<id>/runs/`, which the template `.gitignore` now ignores.

## [1.15.11] - 2026-11-09

### Added

- Multi-session DSH scheduling is now a first-class cortex surface. `agent dispatch-batch --tasks <file.json> [--concurrency N]` fans a task set out over the normal per-adapter `invoke()` path: every task gets its own run id, its own dispatch journal, and (by default) its own DSH session; the aggregate is written next to those journals with per-item status counts (`ok / blocked / timeout / failed`) and, for every task that reported one, the observed `session_id` (timed-out tasks report `null`, and the requested id is kept in a separate `requested_session_id` field so it can never be mistaken for a verified resume). Concurrency is opt-in (default 1, max 16) because parallel workers writing into one working tree collide — run them in separate worktrees.
- `agent dispatch-execute` accepts `--session-id <id>`, and the DSH adapter now reports the session id it observed (`result.session_id`, taken from the run stream's `{"type":"session"}` event). Together these make a DSH session *resumable* across invocations: a first turn returns the id, a later invocation with `--session-id` continues the same conversation instead of opening a fresh one.

### Fixed

- The batch summary no longer blurs requested and observed sessions: `session_id` is what the adapter observed, `requested_session_id` is what the task file asked to resume, and a failed item reports no session id at all.
- `agent dispatch-batch --concurrency` now fails with exit code 2 on a non-positive or non-numeric value instead of silently degrading to serial execution.
- `agent dispatch-execute --session-id` warns on stderr when the target adapter is not `dsh` (the flag is DSH-specific and was silently ignored).

## [1.15.10] - 2026-11-09

### Fixed

- vcs-pr GitLab backend no longer silently promotes a Draft MR: `update --title` without a `Draft:`/`WIP:` prefix now fails closed with `gitlab_draft_promotion_blocked` unless the caller passes `--ready`. GitLab carries draft-ness only in the title, so a title correction used to flip the MR to merge-ready and turn Draft-only governance warnings into hard failures.
- vcs-pr managed-creation marker handling accepts the alias spellings used by project MR governance checks (`vcs-pr 创建`, `MR 创建入口`, `managed creation`, …) and normalizes caller-supplied `update --body-file` bodies through the same rule, so an update cannot drop the R01 trace marker.
- vcs-pr default MR body places the R05 大变更说明 waiver ahead of the GitLab description truncation point and drops the obsolete 组件分支吸收与清理 section.

## [1.15.9] - 2026-11-07

### Fixed

- DSH (DeepSeek Harness) dispatch is now actually reachable. Three independent breaks were removed: (1) additive agent-entry reading via `lib/agents/registry-ext.js` so `external.adapter_type = "dsh"` loads while M-002's frozen `registry.js` stays untouched; (2) `invoke()` speaks the real `dsh --profile headless [--json] -- -` contract (task on stdin, NDJSON run events, `{"type":"final"}` as the only settled signal, exit 0 without it reports `blocked`); (3) `probe()` resolves a bare `dsh` on `PATH` instead of `<cwd>/dsh`, `health()` layers the probe result, and `agent adapter probe <id>` exposes the four-state transport evidence. `agent dispatch-execute dsh:<id>` now passes `verifyTransport` and fails closed with `ERR_DSH_TRANSPORT_UNSUPPORTED`. `discover()` no longer advertises `stdio-json-rpc` before a probe, the host snapshot drops the stale dsh `missing_dispatch_whitelist` / `missing_skill_discovery_path` limits in favour of `transport_unverified`, and `agent discover --adapter-type dsh` accepts the additive union.
- Harden the DSH adapter's evidence: `probe()` now boots `dsh --profile headless --help` (bounded, read-only) instead of trusting the word "headless" in `dsh --help`, so a missing/broken profile fails closed as `unsupported` (`headless_profile_*`); probe output/cache expose `profile.exit_code`/`profile.ok`. `invoke()` now spawns without a shell by default (the task travels on stdin). The notification pump registers `dsh` as an explicit deferred adapter (`ERR_NOTIFICATION_ADAPTER_UNAVAILABLE`) because dsh 0.2.1-rc.5 has no session-injection surface.
- Stabilize the DSH probe budget: `--profile headless --help` gets its own 15s timeout with one retry (profile boot measured 3.1–4.6s, so the shared 5s budget flaked ~50% under load and could reject healthy hosts at `verifyTransport`). The profile result must also print `Usage: dsh --profile headless`; real-PATH tests now skip when the host's profile is not ready instead of failing, and cache entries expire (2 min ready / 15s failure) so one transient timeout cannot pin the adapter to `unsupported`.

## [1.15.7] - Unreleased

> **Patch**：补上 LEASE 过期后 Task 无法续接的死锁修复，收紧该修复的授权边界，修正随之暴露的模板契约漂移与语言分发回归。
> **版本线**：本版沿用 1.15.x 补丁线发布，与已发布的 1.15.6 同线，向后兼容。
> **升级**：安装新版即生效；已有项目运行 `cortex-agent update` 同步模板，并迁移项目本地的协调事件 schema 事件类型白名单（只增不减，幂等）。

### 阶段 A：机器外见证权威与受保护事务

阶段 A 在同一 1.15.7 补丁线内交付，范围与上面的 LEASE 续接条目相互独立。

#### Added

- **受保护许可存储与跨机见证契约**：新增受保护的许可存储、受保护事务的恢复路径、bootstrap 与受控控制账本，使许可的授予、消费与结算在一个跨进程互斥的协调域内完成，并可对接机器外权威见证。
- **旧项目的自动迁移路径**：已有 1.15.x 项目在升级后可把旧版 schema-1 存储迁移到受保护结构；迁移是前向唯一的，未开始的注册只能凭一份可验证的撤销证明显式退出，不能被自动接管。
- **受管许可 CLI 入口**：新增 `cortex-agent` 的受管许可命令入口，许可的申请、授权与查询在受管边界内完成。

#### Fixed

- **协调库在 WAL 模式下的互斥可被 `-shm` 替换打破**：协调库的写锁原本落在可被替换的共享内存里，替换 `-shm` 即可让两个写入者同时进入。协调库改为在 WAL 模式下取排他锁，锁落在稳定的主库文件上，直到连接原生关闭才释放；取得事务后再复核模式，若在检查与开始之间切入 WAL 则以 `ERR_COORDINATION_BUSY` 拒绝。
- **撤销审计的历史集合僵化**：撤销证明原本要求与历史快照逐字节相等，因此一旦有第二个撤销记录出现，先前的计划就永久无法再次撤销。现在审计外层身份（计划、库、撤销人、原因）与对象集合分别比较：外层必须完全一致，对象集合只允许新增经完整校验的撤销审计。
- **撤销证明的协调库附属文件被误判为未知对象**：协调库的 `-wal` / `-shm` / `-journal` 属于锁域而非迁移证据，白名单遗漏它们会让 WAL 协调库上的合法撤销被误阻断。现在按精确文件名准入，其瞬时字节不进入历史证据，主库仍按身份绑定。
- **撤销审计的审计人/原因篡改未被拦截**：历史集合放宽曾连带放过审计外层字段的改写，使被篡改的审计仍能解除 pending。现在外层一致性是独立必要条件，改写撤销人或原因一律以 `abort-audit-conflict` 拒绝并保留 pending。
- **受保护锚点的祖先别名误拒与副作用链接未复核**：锚点目录解析改为返回真实路径，解析期间对设备/ inode 变化做比对；协调库的附属文件在打开前与锁内都要复核，外部硬链接目标不再被改写。

#### 阶段 A 已知边界

- 外部见证服务尚未配置，生产准入保持关闭。
- WAL 与排他锁方案尚未在真实 Windows 上验证（当前仅 macOS 验证）。
- 真实断电持久性、设备写缓存与跨主机回滚未验证。
- 此前中止的 SQLite schema 安全反例验收仍未完成。

### Added

- **同 Owner 过期 LEASE 的 Task 续接**：新增 `ownership.rebound` 事件与 `cortex-agent task rebind-ownership` 命令。Task 停在 `WAITING_FOR_INPUT` 期间其 ownership 引用的 LEASE 过期后，`task.progress` 会被 `ERR_LEASE_CONFLICT` 拒绝——而这是把 Task 推回 `EXECUTING` 的唯一事件，同 Owner 重新 acquire 也不会更新 Task 上的引用，结果是没有受支持出路的死锁。rebind 是纯 bookkeeping 自转换：状态不变，只把 `ownership[]` 换成新 LEASE 引用；授权校验对 rebound 用**新引用**校验（旧引用正是要摆脱的），并强制同 scope 的 owner 不变、fencing token 严格递增、scope 不可被换掉，因此它是恢复路径而不是夺取路径。新引用从持久化 lease 状态读取，调用方无法伪造 fencing token。
- **事件 schema 与运行时契约的一致性回归**：新增测试把随模板分发的 `coordination-event.schema.json` 事件类型白名单与运行时 `EVENT_TYPES` 双向绑定，运行时新增事件类型而漏改模板会直接测试失败。
- **协调事件 schema 的显式迁移路径**：`cortex-agent update` 现在会把运行时已知的事件类型补进项目本地的 `coordination-event.schema.json` 白名单。升级是纯加法、不会重写项目已有文件，所以项目自己的副本会停留在旧白名单并开始拒绝合法事件；迁移只**新增**事件类型，不删除也不改写项目已有的条目，不触碰 schema 的其他部分，且重复执行不产生第二次变更。项目没有本地 schema、非协调事件 schema 或 JSON 损坏时，迁移报告跳过原因并原样保留文件。
- **查询本项目接受的 workflow gate**：`cortex-agent task gates --project <path>` 列出服务端 allow-list 里的全部 gate。`task complete` / `cancel` / `takeover` 需要一个被允许的 `workflowGate`，而该 allow-list 由项目自己的 decisions、waitpoints 与 mission 注册表构成，调用方无法自行推断；这个只读命令把「可用值」变成可查的事实。

### Fixed

- **只读迁移检视拒绝本产品自己的版本戳**：`.agent/.cortex-version` 记录的是产品来源，`offline-migration` 的来源白名单只接受 1.15.4 / 1.15.6 / 1.16.0，本补丁线随产品版本升到 1.15.7 后，新写入版本戳的项目会被判为 `UNSUPPORTED_PRODUCT_PROVENANCE` 而无法通过只读迁移检视。现在白名单纳入当前产品版本，并新增一条以 `package.json` 版本为输入的回归，避免以后再次漂移；来源标记仍然只是来源证据，不会因此被当作数据格式证据。
- **分发模板的事件类型白名单漏项**：随模板分发的 `coordination-event.schema.json` 未包含 `ownership.rebound`，受管项目升级后会拿到一份拒绝该合法事件类型的 schema。已补齐并由上一条的回归测试长期绑定。
- **rebind 可更换 scope、可接受伪造引用元数据**：原实现的授权循环按 scope 查找被替换的旧引用，scope 一旦不同就找不到旧引用，于是「同 scope、owner 不变、fencing 严格递增」三项检查全部落空——同 Owner 拿着另一份合法 lease 就能把 Task 从一个 scope 迁到另一个 scope。事件本身携带的 `scope` / `owner` 也只与 lease 的 `leaseId` 和 fencing token 核对，手写事件可以给真实 lease 配上伪造的 scope/owner，伪造元数据会进入 snapshot。现在 rebind 必须命中一条**已存在的同 scope 引用**，引用的 scope/owner 必须与持久化 lease 一致，两者都通过持久化记录判定，调用方无法伪造。
- **rebind 单项恢复会丢弃任务其余 ownership 引用**：reducer 原先对 rebound 整体替换 `ownership[]`，只重绑一个 scope 时其余 scope 的过期引用一并消失，任务相当于被解除了对那些 scope 的约束，而它们本应继续阻止 progress 直到逐项恢复。现在 rebound 按 scope 替换对应项并保留其余引用；其余已过期 scope 仍然阻止 `task.progress`，必须逐项恢复。`--lease-id` 支持逗号分隔的多个 lease，一次即可恢复多个 scope。
- **中文项目安装到的是英文 skill manifest**：模板分三层（`_shared` 语言无关主副本、`zh`/`en` 语言覆盖层），而安装是「先铺 `_shared`、再铺语言层」加上「不覆盖已存在文件」，于是**先到先得**：共享的英文副本先落地，中文覆盖层随后被当作重复而跳过，中文项目拿到的是英文 manifest。模板树里的中文覆盖层形同虚设。现在先在模板树上解析优先级（语言层覆盖共享层），再按解析结果安装，两条规则互不打架：语言层胜过共享层，项目已有文件仍胜过两者。
- **parity 门禁放过只存在于单一语言的受保护产物**：`check-template-parity.js` 改成「在哪层比哪层」之后，只存在于某一语言层的受保护路径（governed-attempt-progress、watchdog-policy、projection-registry）会被判为通过，另一语言的用户拿不到这些产物。现在受保护路径必须**每个语言都能到达**——通过共享层，或通过该语言自己的覆盖层。
- **dedup 门禁漏报部分相同的冗余**：三层中 shared 与 en 相同、zh 不同的情形下，en 相对 shared 仍是冗余副本，但原判定要求所有出现层完全一致而漏报。现在逐个语言层与 shared 比较。
- **parity `--verbose` 漂移分支抛 ReferenceError**：诊断分支引用了未定义的 `sharedHash` / `zhHash` / `enHash`，在漂移时反而崩溃，无法诊断。已改为输出实际计算出的各层哈希。
- **可移植路径门禁的漏报与误报**：占位符名单包含 `user`、`test`、`name`、`tmp` 等真实账号名，`/Users/test/work` 会被当成模板而放行；整行豁免让「同一行出现 portable 单词」或「行尾注释」使写死的路径合法；文档中的 fenced 代码块整体豁免，而它可能正是读者被要求执行的命令；Windows 路径的两种转义写法只有一种被识别；`path.resolve(__dirname, "/abs/path")` 因绝对参数会丢弃 `__dirname` 而被误判为可移植。门禁现在按**路径字面量**判定：先确认是绝对路径字面量，再判断用户段是否是真实账号名；Windows 两种分隔符写法都识别；`path.resolve` 的绝对第二参数按写死处理；路径由 `os.homedir()` / `__dirname` 赋值给变量后再 join 的，跨行追踪该变量，判定不再取决于 portable 拼写是否恰好在同一行。文档豁免改为**显式标注**（`For example`、反例表格、占位符），不再按整行或代码块豁免。
- **可移植路径门禁把运行记录与代码快照当成待发布资产**：`runtime-evidence` 树下既有可复用的验证脚本，也有历次运行的记录（抓取的日志、提取出的项目快照、生成的夹具）。记录是一台机器某一天的状态快照，它携带的绝对路径正是它要记录的东西；把整个目录豁免会让真正可复用脚本里的写死路径失去检查。门禁现在区分两者：记录型子目录与嵌套仓库（保留审计快照）跳过，其余照常检查。
- **`task rebind-ownership` 的帮助把 `--auth-context-json` 标成可选**：持有 ownership 引用的 Task 会被校验到持久化 lease，认证的 owner session 是该校验的一部分，因此这个参数是必需的而非可选。公开 builder 固定 producer 为 `kind: agent`，因为 rebind 是 owner 刷新自己的引用，而不是 coordinator 代 owner 行事。帮助文本已写明最低可用示例与「多 lease 用逗号分隔」。
- **`task complete` 等受门禁事件被拒时信息不足**：拒绝只说明「需要 allowlisted workflowGate」，不给出该用哪个。错误详情现在带上调用方提交的值、项目接受的 gate 列表，以及查询命令。
- **分发面跑的是旧实现**：治理仓（.agent/）里有 5 个实现文件在 L3 之后被更新过（knowledge-lint、management-api、runtime-continuity、vcs-pr 的 index 与 github backend），但分发面 `_shared` 里的副本没有同步——下游项目装到的是几个月前的旧代码。其中 `vcs-pr` 的旧副本连 `comment` / `review` / `diff` / `comments` / `reviews` 这些命令都不存在。另有 `agent-review-benchmark` 的 `render-pr-comment.js` 从未进入分发面，SKILL.md 里描述的「回写 PR 评论」链路在下游根本不存在。实现文件与 `agent-review-benchmark/SKILL.md` 已按 L3 为准同步。
- **`decision.schema.json` / `waitpoint.schema.json` 分发副本缺 `workflow_gate`**：治理仓版本已声明 `workflow_gate` 字段，分发副本没有，受管项目升级后拿到的是旧 schema。而 `task complete` / `cancel` / `takeover` 的授权判定正依赖这个字段。两份 schema 已与治理仓对齐。
- **`runtime-continuity status` 查询会改写运行态**：`status` 是只读查询入口，却在输出后无条件追加一条 `session_status_queried` 事件，每次读取都重写 `runs/<active-run>.json`——运行记录的 mtime 与 `last_event` 都会移动，审计轨迹把一次读取记成了动作。现在 `status` 默认不写任何东西；确实需要把这次读取记入审计时显式加 `--audit`。
- **LEASE 续接链在跨他人持有后断开**：`recoveredFrom` 表示「直接承接上一条 lease」，所以同 Owner 在 scope 被他人持有并释放后重新 acquire 时它为 `null`——序列从审计上与该 Owner 更早的 lease 完全无关联，事后无法判断这次 acquire 承接自哪条链。新增 `continuityFrom` 记录该 Owner 自己在同一 scope 上的上一条 lease，血缘链始终可回溯；`recoveredFrom` 语义不变，takeover 语义不变。rebind 现在额外校验新 lease 与被替换 lease 同属一条血缘链（owner + scope 相同但血缘断裂的 lease 会被拒绝），旧版本持久化的 lease 因链不可判定而放行，保证升级不打断已有 Task 的恢复路径。
- **跨工具锚点不再陈旧**：`docs/cortex-agent/anchor.md` 此前停在 v1.13.0，且没有任何机制会更新它——文件里写的「重跑 `cortex-agent export-anchor` 即可刷新」并不成立（该命令在文件已存在时只输出到 stdout）。现在锚点被纳入版本载体注册表：版本 bump 会用锚点模板重新渲染它，发包 PR 白名单随之自动放行该路径，发布一致性门禁会拒绝与生成器输出不一致的副本；同时 `export-anchor` 新增 `--write` 显式刷新，默认仍是只读导出。
- **发布触发路径对齐 npm 可信发布约束**：npm 自 2026-10-02 起拒绝由 `issue_comment` 事件触发的可信发布（Trusted Publishing / OIDC）令牌，原评论触发路径会在 `npm publish` 阶段报 404 而非授权失败。发布收敛为唯一的 owner `workflow_dispatch`，由 dispatch 携带 `release_pr` / `expected_sha` / `decision_id` / `waitpoint_id` 四项治理输入；owner 身份门禁与权威 Decision / Waitpoint 门禁在打标签前、打标签后、发布前三处生效边界同时执行，门禁强度不降级。


### Validation & Compatibility

- 新增事件不改变既有状态机迁移规则与 CLI 既有签名；`ownership.rebound` 与 acquire/release 同为审计关键事件。
- 回归覆盖：同 Owner 成功续接、错误 Owner/session/scope、非 successor 或倒退 fencing、重复提交、并发 revision 漂移，以及续接后普通 owner 事件的行为；跨 scope 重绑、伪造引用元数据、多 scope 单项重绑与逐项恢复；语言层覆盖生效、用户既有文件不被覆盖、重复安装幂等；受保护产物的双语言可达；路径门禁的各类漏报与误报；schema 迁移的幂等与只增不减。
- **模板分发面**：模板分层重构后，zh 与 en 用户各自按语言拿到完整的 skill / rule / workflow；实现脚本统一在 `_shared`，语言层只保留确实按语言不同的正文。受影响的既有测试已按新分层语义更新。
- **发布门禁**：单维护者发布例外仍绑定 v1.15.6，不能自动覆盖 1.15.7；1.15.7 的发布仍需按既有流程准备独立的 review 与对应 SHA 的 Decision/Waitpoint。本地安装验证不受此约束。
- **LEASE 血缘链的升级兼容**：旧版本持久化的 lease 没有 `continuityFrom` 字段，加载时归一为 `null` 并记为「链不可判定」，而不是「链断裂」——rebind 对这类 lease 仍然放行，不会让升级前暂停的 Task 永久卡死。链断裂（owner 与 scope 相同但血缘不接续）仍然被拒绝。
- **`runtime-continuity status` 的行为变化**：默认不再写 `runs/<active-run>.json`。依赖「每次 status 都留下审计事件」的调用方需要显式加 `--audit`。

## [1.15.6] - 2026-10-23

> **Patch**：任务状态真源归一收口（旧版数据可升级、未迁移看得见、CLI 机器可读契约统一），L1 分发面完整性门禁补齐，模板拷贝卫生与 `--help` 零写入契约修复。
> **版本线**：本版沿用 1.15.x 补丁线发布。1.15.1 ~ 1.15.5 只存在于仓库标签，未发布到 npm——npm 上的上一版是 1.15.0，本版即从那里直接升级。
> **升级**：安装新版即生效；已有项目运行 `cortex-agent update` 同步模板。仍在用旧版任务表的项目先跑 `cortex-agent migrate-task-state detect` 查看，按提示迁移后再继续。

### Added

- **旧版任务数据升级路径**：`migrate-task-state` 提供 detect / plan / apply 三段式迁移。迁移走项目自己的 `render-progress.js` 规范实现，写出前用共享 JSON Schema 校验器核对，不合规以 `ERR_RECORDS_NOT_COMPLIANT` 中止并回滚，不留半迁移状态；doctor 新增 `[task-records]` 段做真源自查。
- **未迁移必须看得见**：渲染器在「视图非生成视图且存在没有真源记录的任务行」时拒绝写入（exit 1，文件原样不动），check 路径给醒目提醒；`T-`（任务）与 `M-`（mission）两个命名空间分开判定，迁移不再把 mission 行误报成「缺任务记录」。
- **L1 分发面完整性门禁**：补齐 manifest 完整性、实现文件内容对等与文件集对等检查；文件集与内容对等均按 `_shared ∪ zh ∪ en` 三层遍历，每层只对自己的独有 skill 负责。
- **版本载体单一事实来源**：`lib/release/version-carriers.js` 统一管理 6 处版本载体，`local-publish-validate --bump` 同步全部载体并写入 CHANGELOG 条目，发布 PR 路径白名单也从该注册表派生。

### Fixed

- **CLI 机器可读契约统一 snake_case**：`migrate-task-state detect` 的输出键改为显式 snake_case 映射；内部 API 保持 camelCase，映射收敛在 CLI 边界，避免摊开内部结果对象把它变成对外契约。
- **模板拷贝不携带垃圾与软链**：拷贝路径改用 `lstat` 而非 `stat`，跳过 `.DS_Store` 与一切软链，并删除指向机器特定路径的绝对软链——使「npm 安装」与「源码目录安装」产出同样的项目。
- **`--help` 零写入契约**：`upgrade` / `update` / `init` / `track` / `untrack` 的 `--help` 均不写盘。此前 `init --help` 会创建 124 个文件、`track --help` 会创建 154 个文件（issue #15 契约）。
- **任务真源审计器与副本漂移**：校正 20 个陈旧 active 任务状态，M-032 归档限定名，修复渲染器/解析器两处副本漂移。
- **CI 门禁加固**：机械门禁落地并把全量测试纳入 CI；消除并行负载下的假红与 OS 元数据误判；全量套件不再改写 `.agent/`，启用严格 hermetic 门禁。

## [1.15.5] - 2026-10-19

> **Patch**：汇总 `v1.15.4` 之后已合入 `main` 的缺陷修复与受管只读契约，不引入新的 CLI 调度器或运行态 owner。
> **升级**：安装新版即生效；已有项目运行 `cortex-agent update` 同步模板。

### Fixed

- **`decisions request` 帮助与校验对齐（#73）**：帮助契约的 `--gate` 枚举由泛化的 `<workflow>` 校正为真实的 `mission|agent|user`；新增 7 个可重复的关联参数（`--task-id`、`--mission-id`、`--run-id`、`--queue-id`、`--session-id`、`--artifact-ref`、`--worktree-path`），使 CLI 创建的 Decision 可从 mission 视图被发现。
- **`vcs-pr` run 关联改为 fail-closed（#63）**：不再把 PR 事件写入无关的 run。
- **`doctor --fix` 加固**：`memory-integrity --fix` 现在必须显式 `--yes` 或通过 TTY 确认，避免静默改写本地记忆。
- **帮助请求保持无副作用（#15）**：`waitpoints` / `inbox` 的 help 在校验前返回，不再触发 `fireAndForgetSync` 把无关的脏状态文件提交推送。
- **发布不再绕过 L3 边界门禁**：修复发布流程中跳过边界校验的问题。
- **基线测试与 template parity 漂移清零（#64）**：清零 9 项基线测试失败，并校正 feedback 接线后的 template-parity 断言口径。

### Added

- **`/agent-team` 多 Agent 任务入口（#71）**：中英双语模板新增组合入口工作流，把当前目标路由到 `/start-task`、`/plan`、`/parallel`、`/mission` 等既有工作流，完成任务拆解、并行预检与独立验收。它不建立新的运行态 owner，Task/Lease/Run 的归属保持不变；`--dry-run` 只输出预检与批次。
- **受管编排只读契约（M-036）**：新增只读的 `OrchestrationPlan` 预检与 blocker 报告，用于受管多宿主启动前的门禁核对。
- **Feedback Event Inbox（P-001，M-024 MS-001+MS-002）**：新增受管的 Feedback 事件收件箱与 shipped example 防漂移回归。
- **graphify worktree 新鲜度门禁（T-GWG-001）**：按 worktree 维度判定图谱新鲜度。
- **DSH Visualize 片段借用（T-DVFB-001）**：借用 DSH Visualize 片段契约并配套校验器。

### Validation & Compatibility

- 现有 CLI 签名与治理权限不变，不需要用户数据迁移；`/agent-team` 只做路由，受管启动仍须通过 Decision/Waitpoint、Task/Lease、worktree、宿主能力与 receipt 门禁。
- 合并后全量测试在隔离工作树中通过；`communication-template-parity` 与 `event-bus-perf-bench` 的偶发失败经单独重跑确认与本版本改动无关（前者为分支落后 main 所致，后者为并发负载超时）。

## [1.15.4] - 2026-10-09

> **Patch candidate**: fix the existing `cortex-agent reconcile` top-level MiniMax CLI handler binding. No new RDG CLI, ProjectDescriptor schema, GovernanceStore, or L3 autonomy behavior is released in this patch.

### Fixed

- Bind the existing `minimaxCliReconcile` export in `bin/cli.js` so the real `cortex-agent reconcile` command no longer raises a `ReferenceError`.
- Add isolated actual-CLI subprocess regression tests (English/Chinese) and Node 18/22 CI to enforce successful read-only invocation without modifying project/HOME fixtures.
- Align root npm package, lockfile, Claude plugin and Marketplace version metadata; add version-parity conformance to the focused validation gate.

### Validation & Compatibility

- Existing CLI signature and governance authority remain unchanged. No user data migration is needed; re-install/upgrade to receive the hotfix.
- PR #48 exact-head GitHub CI: 14/14 checks successful, including Node 18/22 9/9 CLI-focused tests and M-040 265/265 tests at pre-release baseline. Final release-prep branch validation and release workflow must also pass before publication.
- Baseline checkout post-job warning about missing `.gitmodules` for `.agent` is tracked independently by Issue #49 and must not be conflated with the CLI fix.
- MS-007 governance proposal remains Draft PR #17. Additional public `remote` or `governance store` namespaces belong to a future minor after independent architecture and authorization gates.

## [1.15.3] - 2026-10-09

> **Patch**：P-AUTO-001 — `cortex-agent doctor --json` 新增 read-only `available_update` 探测。
> **升级**：无需特殊步骤；install 新版即生效。

### Added — `cortex-agent doctor --json` (P-AUTO-001)

- **`available_update` 字段**：read-only `npm view cortex-agent version` 探测，1.5s timeout，软降级到 `status: "unknown"`。**不**自动执行 upgrade / update，**不**写 `.cortex-version`。
- **`--json` 信封**：包含 `cli_version` / `template_outdated` / `missing_entries` / `installed_platforms` / `script_drift` / `memory_integrity` / `lang` / `available_update`。human 输出格式不变。
- **`/briefing` 0.6 节**：消费 `available_update`，outdated 时显示 `upgrade_hint`，unknown / current 不打扰。

### Fixed — `lib/cli/contract.js` 同步

- 注册遗漏的 `agents` / `governance` / `migrate-legacy-memory` 三个 dispatch 命令，恢复 `tests/cli/cli-contract.test.js` 3/3 PASS。

### Fixed — `cortex-agent doctor --json` 静默 human 输出

- 原 P-AUTO-001 commit 把 JSON envelope 加在 `doctor()` 末尾但未抑制前面的 human 表格，导致 `--json` 同时输出 human 文本和 JSON，无法被 jq / 脚本消费。修复：在 `doctor()` 入口按 `options.json` 临时静音 `console.log`，函数出口（`try/finally` 等价）恢复，保证 JSON envelope 单一输出。`probeAvailableUpdate()` / `process.stdout.write` 不受影响。
- 测试加固：`tests/commands/doctor.test.js` 移除 `out.slice(firstBrace)` 兜底，改为断言首字符是 `{`，防止未来回归。

## [1.15.0] - 2026-10-08

> **Minor**：Runtime / Protocol / Extension 架构（M-040）、精确资源 State Sync（M-041）、State Class Registry 与治理索引重建（M-042）、Remote & Detached Governance，以及手动 npm Trusted Publishing 发布链。
> **升级**：安装新版后，在已有项目运行 `cortex-agent update` 同步模板。
> **范围**：仅包含已合并能力；M-043 Legacy Governance Migration 尚未合并，不包含在本次发布中。`packages/*` 保持 private 工作区包，不单独发布到 npm。

### Added

- **Runtime / Protocol / Extension 架构（M-040）**：新增 Protocol、SDK、RuntimePort、Project SDK 和 Extension SDK 工作区契约，包含 RuntimeEndpoint 能力路由、受治理 Control Service、CortexEvent 时间线与重协调、项目接入及扩展权限契约。保留既有原生 adapter 兼容路径。
- **可选 Paseo RuntimePort**：通过公开客户端接口提供运行时适配及只读治理视图；Paseo 不作为根包必需依赖，未公开支持的 cancel 能力不作承诺。
- **State Class Registry 与治理索引（M-042）**：State Sync 和 pre-commit 共用状态分类；新增只读 `governance-index verify` 与确定性 `governance-index rebuild`。重建仅更新派生索引，遇到无法安全投影的历史记录时停止。
- **Remote & Detached Governance**：在 `cortex.project.json` 中维护稳定 ProjectIdentity，支持 embedded、detached local 和 Git-backed 治理绑定；新增 GovernanceStore、远程 WorkspaceIdentity、项目绑定生命周期，以及保留恢复路径的分类迁移事务。
- **共享治理与受控恢复**：新增基于预期 revision / CAS 的 Queue、逻辑锁及 owned_files 协调；陈旧写入返回 RevisionConflict。重协调输出 READY、BLOCKED、RECONCILIATION_REQUIRED 或 DEGRADED，并通过 SDK、MCP 和 Dashboard 共享只读 project-health 投影。

### Fixed

- **精确资源 State Sync（M-041）**：Management mutation 返回实际变更路径与资源，仅暂存和提交该操作拥有的路径，避免混入无关 dirty/staged 文件。
- 修复 `waitpoints --help` 触发自动 State Sync 的问题，补齐 Inbox 状态分类及 Decision 自动释放 Waitpoint 的多资源变更回执。
- 修正 Waitpoint 写入的索引投影字段，防止新增索引漂移；历史权威记录不会被自动改写。

### Changed

- 同步主包与 Claude 插件、marketplace 的四个版本字段为 `1.15.0`。
- **npm Trusted Publishing / OIDC**：新增仅手动触发的发布工作流，默认 dry-run；发布前执行架构检查、focused product validation 与 package pack 检查，支持版本/tag 冲突检查及部分失败后的安全续跑。
- 明确 provider 验证边界：GitHub 有既有 LIVE 验收证据；GitLab/Gitee 提供 adapter 与 conformance 支持，真实 live pilot 为可选后续验证；Generic Git 提供协议/store conformance 验证。

### Compatibility & Known Limitations

- 缺少精确 `changed_paths` 回执的旧项目会跳过自动 State Sync 并提示更新，不回退到宽泛目录暂存。
- 新建 Waitpoint 的 `owner_workflow` 必须采用 `/workflow-name` 格式；旧格式记录可能被 verify 报告并阻止 rebuild。M-043 历史记录语义迁移不属于本次发布。
- 远程 locator 未绑定 transport 时返回 unavailable/degraded；provider 能力、workspace attach 和事件观察均不构成授权。
- 保留现有 Node engines 声明；已知 Node 14 测试兼容债务尚未解决。Node 18/22/24 的 focused CI 成功不代表 Node 14 或全量测试全绿。

## [1.14.0] - 2026-09-14

> **Minor**: 自 v1.13.1 以来 ~30 commits 的累积发布。核心增量 = **governed learning corpus（P-003）全套交付** + **friction 摩擦信号/评分/人工门控（M-003A/B）** + **team-pack manifest v2 项目作用域** + **M-031 多宿主发现/派发（cursor observer + 7-host whitelist/skill discovery）** + **governed CLI runtime contract（M-035 P-009）** + **transcript-reference 治理（P-002c）**。
> **基础**: `1792b05` (v1.13.1, 2026-09-08) → ~30 commits
> **安装**: `npm i -g cortex-agent@1.14.0`；已有项目 `cortex-agent update` 同步模板
> **发布**: npmjs 2026-09-14；git tag `v1.14.0`
> **决策**: D-ATR-P002-ratification / D-ATR-MS5-memory-records / D-ATR-P003-governed-corpus / D-ATR-P003e-pilot-export（全部 approved）

### Added

- **Governed learning corpus (P-003) — 新公开 CLI skill `learning-harvest`** — 把 `.agent/` 的结构化 source（activities / decisions / runtime-continuity archives / experiences / memory records）抽取成可审计、可复现的本地学习语料，遵循六不变量（无 transcript body、无凭证例外、显式 opt-in consent、可撤回 tombstone、不进 Git/Team Pack、不跨项目自动合并）。
  - **extract 命令**（`node .agent/skills/learning-harvest/scripts/harvest.js extract --project … --corpus-id … --kinds … --consent-receipt …`）：四类源 `intent_execution / approval_judgement / investigation_narrative / failure_recovery` 全量抽取，episodic/semantic 从 MS-5 真实 memory record 启用，procedural 保持 disabled（无 extractor，不以 stub 通过）
  - **redaction 模块**（`redact.js`，7 fixtures：credential / email / phone / id_card / credit_card / absolute_path / free_text，确定性 node-stdlib 规则，写前后双 scan abort）
  - **P-003d 安全闸**：corpus-id 冲突 → tombstone + exit 1；stale `.harvest.lock` → fail-closed；per-run lock 自动清理
  - **audit 命令**（P-003e Pilot）：6 项验收（redaction_clean / provenance_100% / manifest_validation / record_accounting / per_project_consent / stable_rerun），产出 `pilot-report.json`
  - **export 命令**（P-003e）：仅在显式 approved `external_side_effect` Decision 下生成 `corpus.tar.gz` + sha256 + provenance manifest
  - **schemas**：`consent-receipt.schema.json`（opt-in + 可撤回）、`manifest.schema.json`（7 kinds enabled/disabled 状态机 + Merkle）、`kind.schema.json`（canonical JSON record + provenance + redaction policy version + full SHA-256）
  - **隔离**：`.agent-runtime/corpus/` 入 `.gitignore`，team-pack `includes` 不匹配（双重隔离验证）
  - **测试**：`learning-harvest-p003a.test.js` (8) + `p003b` (6) + `p003c` (4) + `p003d` (5) + `p003e` (5) = **28/28 PASS**
  - **Pilot 交付**：cortex-agent 本地 corpus（161 records，6 enabled kinds，Merkle root `63aa94a2…`）+ tarball 50KB / sha256 `235005986…` / provenance manifest

- **Friction signal/assessment (M-003A + M-003B)** — 把"破坏性经验"的发现 → 评分 → 人工门控 → 沉淀成完整闭环，append-only journal + 零 `auto-upvote` / `auto-promotion`。
  - `lib/friction/signal.js` + `record-signal.js`：摩擦信号契约（7 维 posture、host matrix、redaction 边界），自包含零依赖 CLI + `--read` 回读
  - `lib/friction/assessment.js` + `share-learnings.js`：摩擦评分与人工门控（actor + 脱敏 evidence_ref 单写者；无 `--confirm` 拒绝 exit 2 且零写入；确认后写 `/tmp/exp-<session>-draft.md` + 打印 diff）
  - `lib/friction/score.js` + `friction-score.js` CLI：可复现的评分脚本 + 终态保留
  - **测试**：`tests/friction/{friction-signal,assessment,friction-score,share-learnings}.test.js` = **242/242 PASS**（M-003A 119 + M-003B 123）
  - **任务**：T-TKR-003 / M-038（MS-001 + MS-002）

- **Team-pack manifest v2 项目作用域 (e89e567)** — `team install|update --agent` 支持文件级项目范围，scoped 文件缺失 `--agent` 时 `ERR_AGENT_SELECTION_REQUIRED` fail-closed；重复目标路径 `ERR_TEAM_PACK_DUPLICATE_TARGET` fail-closed。
  - `lib/team-pack/index.js` + `lib/agents/registry.js` + `lib/agents/cli.js` + `lib/commands/team-pack.js`
  - `templates/_base/.agent/agents/{agent.schema.json,sample.json}`
  - **测试**：`tests/agents/projects.test.js` (116) + `tests/team-pack/project-scope.test.js` (203) = **319 项回归全绿 + CLI E2E**
  - **任务**：T-TKR-002 / M-037 / MS-001

- **Host adapter 扩展 (M-031)** — DSH 等多宿主发现与派发支持：cursor observer + 7-host dispatch whitelist + skill discovery + cursor registry。
  - `lib/agents/adapters/cursor.js` + `cursor-bootstrap.js` + `index.js`
  - `lib/runtime-adapters/host-runtime-snapshots.js`（host runtime snapshots，214 行）
  - `lib/runtime-adapters/minimax-cli-skill-discovery.js`（skill discovery 扩展）
  - `lib/dispatch/execute.js`（派发 hardened）
  - **测试**：`tests/agent/agent-adapter-cursor.test.js` (260) + `tests/dispatch/dispatch-execute.test.js` (73) + `tests/runtime-adapters/minimax-cli-skill-discovery.test.js` + `host-runtime-snapshots.test.js` (196) + `skill-discovery.test.js` = **740+ 项回归**
  - **任务**：M-031 / MS-002 controlled integration

- **Governed CLI runtime contract (M-035 P-009)** — Decision 请求写入契约 + help-dispatch + coordination gate hardening。
  - `lib/cli/contract.js` + `lib/commands/management/coordination.js` + `lib/commands/management/write.js` (112 行新增) + `lib/commands/agent/help-dispatch.js`
  - `lib/commands/surface/lease.js` 调整
  - `templates/_shared/.agent/skills/graphify/scripts/preflight.mjs`（graphify 预检）
  - **测试**：`tests/cli/{decisions-gate-action,graphify-preflight,help-distribution}.test.js` = **285 行新增测试**
  - **任务**：M-035 / P-009

- **Transcript-reference governance (P-002c)** — Claude Code 单一事实源 hook + 双平台 sha256。
  - `templates/_shared/.agent/hooks/claude-code-transcript-link-reporter.sh`：dual-platform sha256（`shasum -a 256` preferred，`sha256sum` fallback）
  - `templates/{en,zh}/.agent/claude-code/README.md`：drop inline reporter copy，reference shared hook template（消除 6 副本漂移）
  - **测试**：`tests/management/transcript-link-reporter.test.js`（**8/8 PASS**，覆盖 no-input/no-run/missing/valid/writer-failure + macOS/Linux tool paths + README single-source guard）
  - **决策**：D-ATR-P002-ratification-821c463e（approved）

- **Architecture docs (M-004)** — 沉淀 3 份长期架构参考：
  - `docs/architecture/capability-gated-auto-recall.md`（P-001 / `8459e035`，104 行）
  - `docs/architecture/project-scope-team-pack.md`（P-002 / `e89e567`，56 行）
  - `docs/architecture/friction-assisted-learning.md`（P-003 / `99d502b + 6e9b7ba`，60 行）
  - **任务**：D-TKR-001/002/003（项目 index done）

- **Windows DPAPI secrets backend (f9bec85)** — Windows 平台 secret 存储后端：`backends/win-dpapi.ps1` + `index.js` 多 backend 分发 + templates `{zh|en}/.agent/skills/secrets/SKILL.md` 文档更新
  - **测试**：`tests/templates/secrets-win-dpapi.test.js`
  - **PR**：#14 `Kucell/fix/windows-secrets-dpapi`

- **Dashboard upgrade (P-002d partial, 1.14.0)** — `agent-dashboard` sessions 表格 7 列化（read-only，写入路径推 1.15.0）：
  - 新增 **Metadata 列**：`worktree_path` 短路径（取最后 2 段）+ `current_run_id` + `current_task_id` 三行内联显示
  - 新增 **📎 Attachments 列**：`H N` handoffs 徽标 + `A N` artifacts 徽标（按 `current_task_id` 聚合，无关联时显示占位 `-`）
  - 新增 CSS 类 `.session-meta` / `.session-meta-row` / `.attachments` / `.attach-badge`（紧凑布局、状态色一致）
  - 新增 i18n 标签 zh：`metadata=元数据 / attachments=附件 / run=运行 / worktree=工作树 / noneAttach=-`；en：`metadata=Metadata / attachments=Attachments / run=Run / worktree=Worktree / noneAttach=-`
  - 新增纯函数 `enrichSessionAttachments(sessions, handoffs, artifacts)`（无 I/O，按 `current_task_id` 聚合；缺 task_id 时 attachments=0）
  - SKILL.md 新增 "Sessions Panel (P-002d, 1.14.0)" 节说明 7 列结构
  - **测试**：`tests/dashboard/dashboard-p002d-sessions.test.js` **6/6 PASS**（纯函数 2 + 7 列渲染 1 + i18n 标签 1 + CSS 1 + 实际 row 渲染 1）
  - **Out of scope (1.15.0)**：HTML5 拖拽 task card、inline 任务配置/批准、server-side POST 端点（需新 auth gate + write audit）

### Changed — `.agent/` 从主仓内嵌目录改为 nested submodule（`git@github.com:Kucell/cortex-agent-agent.git`），主仓不再直接 track `.agent/*` 内容（`ed18e51`，删除 9320 行旧文件）
- **Coordination CLI hardening** — `cortex-agent` CLI 的 coordination surfaces 接受受限字段、支持 legacy task state 读取、保留 legacy runtime（`c092864` + `64ba963` + `f8ce573` + `ca1478a`）
- **Runtime layout migration** — `cortex-agent update` 处理 legacy schema 缺 `.agent-runtime/` 情况（`2a52332`，132 行迁移逻辑重写）
- **Init/update shared skills** — `.agent/global-shared-skills` 改为 symlink 到 `~/.agents/skills`（`fd1742a`，216 行测试覆盖）；preserve existing shared skills directory（`2a20ff0`）
- **`cortex-agent update help` read-only** — 不再触发更新流程（`cf2800f`）

### Fixed

- **Graphify 预检与 minimax 适配对齐** — minimax governed-tool `discoverSkills` 计数与 MS-002 对齐（`c6a1634`）
- **CLI Decision 请求写入契约** — 明确 Decision 请求字段必填与校验（`f174709`）
- **Coordination 持久化** — general-mode tasks 持久化 + 读 legacy runtime records（`c092864`）

### Security & Privacy

- **P-003 隐私不变量** — framework 永不读取 transcript body；manifest 中只存 `path + sha256/byte_size/turn_count/first/last` 元数据
- **Consent receipt 撤销** — receipt `status=revoked` 触发 tombstone + 拒绝新输出
- **Team-pack 排除 corpus** — `includes` 列表明确不含 `.agent-runtime/`，且 `excludes` 含 `*secret*` / `*token*`
- **Redaction 7 fixtures 零误伤** — phone 不误伤 `D-20260819` 类数字 ID；absolute_path 仅匹配机器绝对路径

### Migration

- **`.agent/` 是 nested submodule** — 已有项目首次 `cortex-agent update` 1.14.0 会自动迁移（如未迁移：`git rm -rf .agent && git submodule add git@github.com:Kucell/cortex-agent-agent.git .agent`）
- **Team-pack scoped files** — 1.14.0 起 `team install|update` 需要 `--agent` 指定 scoped 目标
- **Coordination legacy state** — 1.14.0 自动从 legacy `task_runtime` 迁移到 management API

### Dependencies

- **无运行时依赖变更**（cortex-agent 包本身仍为零运行时依赖；新增功能依赖项目本地 templates）
- **测试 dev 依赖不变**（`test-runner.cjs` 自包含）

## [1.13.0-rc.4] - 2026-08-20

> **Pre-release**: 1.13.0 候选线首个实际发布版本（rc.1/rc.2/rc.3 为草稿未发布）。核心增量 = **proposal-share 提案包共享工作流**（T-H14 双仓联合提案场景）+ 构建目录规划。
> **基础**: `483bce7` (v1.12.0-rc.14, 2026-08-19) → 3 commits → `305e067` (docs(release) rc.4 发布说明)
> **安装**: `npm i -g cortex-agent@next`（= 1.13.0-rc.4，`dist-tags.next`）；已有项目 `cortex-agent update` 同步模板
> **发布**: npmjs 2026-08-20；git tag `v1.13.0-rc.4`

### Added

- **proposal-share 工作流（提案包共享三件套）** — 把「标准目录结构 + 文件可移植」变成一键操作：导出 / 导入可移植提案包（proposals + missions + topology + 双仓 peer 卷），用于跨开发者、跨仓库共享提案目录。
  - **引擎脚本**: `.agent/scripts/proposal-share.js`（export / import / verify 三子命令；绝对路径 `@ROOT:<repo>@` token 化、符号链接解引用与重建、MANIFEST v1.0、结构校验、导入合并不删文件）
  - **工作流文档**: `.agent/workflows/proposal-share.md`（中文真源）+ `templates/en/.agent/workflows/proposal-share.md`（英文）
  - **模板分发**: `templates/zh|en/_shared/.agent/scripts/proposal-share.js`（四处 sha256 一致）
  - **CLI 入口**: `cortex-agent proposal-share <export|import|verify>`（`lib/commands/proposal-share.js` + `bin/cli.js` case + `lib/cli/contract.js` contract）
  - **source-command 适配**: `.agents/skills/source-command-proposal-share/SKILL.md`（命令发现；真源回归到 `.agent/workflows/proposal-share.md`）
  - **规则更新**: `.agent/rules/proposal-structure.md` 新增「跨仓库 / 跨开发者共享」章节（zh/en 模板同步）
  - **测试**: `tests/proposal-share/export-import.test.js`（6 子测试：双仓 fixture export → verify → import round-trip、token 还原、符号链接重建、peer 卷映射合并、dry-run 零写入）
  - **支持选项**: `--slug` / `--root` / `--out` / `--peers` / `--no-peers` / `--missions` / `--all-missions` / `--handoff` / `--with-topology` / `--package` / `--root-map` / `--dry-run` / `--force` / `--skip-missions` / `--skip-topology` / `--keep-tmp`
  - **使用示例**:
    - `cortex-agent proposal-share export --slug mobile-device-variable-cards --root .`（打包主卷 + M-mdvc-* missions + topology + samkoonyun-mobile peer 卷）
    - `cortex-agent proposal-share import --package xxx.tar.gz --root . --root-map 'samkoonyun-mobile=/new/path'`（接收侧恢复 + 符号链接重建）
    - `cortex-agent proposal-share verify --package xxx.tar.gz`（分发前校验）
- **Token Control Plane (M-025) 基础设施随本版本发布** — TCP shadow 测量与 token 账本代码进入 rc.4：
  - `lib/host-adapter/shadow-usage/`（Pi + Codex + DSH 三 governed Host 测量适配器 + passive-collector + `shadow-usage.js`）
  - management-api 脚本：`token-attempt-ledger.js` / `token-attempt-receipt.js` / `query-token-attempts.js` / `normalize-token-usage.js`（templates zh/en/_shared）
  - context-budget skill 全套预算脚本（budget-ledger / select / rule-tier / prefix-builder 等）
  - **状态说明**: M-025 Phase B 7-day observation window 进行中（预计 8-21~24 满窗），GA gate 未过；rc.3 草稿 release notes 中的 TCP 增量实际随 rc.4 发布；仓库内 `scripts/{dsh,opencodex}-usage-sync.js` 为回填运维工具（`scripts/` 不进 npm 包）

### Validation

- 真实场景验证：csm-view-1 `mobile-device-variable-cards` 双仓联合提案 export → verify → import 全链路通过（2 volumes / 6 missions / 1 symlink / 0 warnings）
- **构建目录规划**: 本地构建/产物统一进 gitignored 的 `.build/{tarballs,proposal-packages,validation}/`（分类见 `.build/README.md`）；`bin/local-publish-validate.cjs` 的 `npm pack` 输出从仓库根目录改为 `.build/tarballs/`（`--pack-destination`），根目录不再堆 `cortex-agent-*.tgz`；历史 rc.10~rc.14 + rc.4 包已移入
- fixture round-trip 通过：token 还原、符号链接重建、peer 卷映射合并（已有文件不被删除）
- 文档同步: README 新增「提案包共享」条目 + 目录结构更新；新增 L3 参考 `.agent/references/build-artifacts.md`（构建产物分类）；release 工作流新增「产物落位」章节（zh/en 模板同步）

- **local-publish-validate 工作流 (三件套)** — 本地发包 + 本地安装 + 可选目标项目升级的本地验证循环,用于 RC dogfooding / 跨项目模板更新验证。**永不 publish 到 npm**,只走 `volta install <pkg>@file:<tarball>` 协议。
  - **脚本**:`bin/local-publish-validate.cjs` (13811 bytes,在 npm tarball 中,跨机器/容器可移植)
  - **CLI 模块**:`lib/commands/local-publish-validate.js` (包装脚本)
  - **CLI 入口 hookup**:`bin/cli.js` `case "local-publish-validate"` + `lib/cli/contract.js` contract
  - **工作流文档**:`.agent/workflows/local-publish-validate.md` (中文+英文)
  - **source-command 适配**:`.agents/skills/source-command-local-publish-validate/SKILL.md` (让 AI 在用户说"本地发包/本地验证/RC 跑一遍"等时自动调度)
  - **测试**:`tests/commands/local-publish-validate.test.js` (7 子测试 全绿;`tests/commands` scope 28/28 通过)
  - **支持选项**:`--target <path>` / `--bump <rc|patch|minor|major>` / `--skip-tests` / `--skip-commit` / `--dry-run` / `--force` / `-v, --verbose`
  - **使用示例**:
    - `cortex-agent local-publish-validate --target ../SamHMI --bump rc` (装 + 升级 SamHMI,bump 到下一个 rc)
    - `cortex-agent local-publish-validate --target ../SamHMI --skip-tests` (跳过 baseline flaky 测试)
    - `cortex-agent local-publish-validate --dry-run` (看会做什么)
    - `node bin/local-publish-validate.cjs --target ../SamHMI` (直接调脚本,跳过 CLI 包装)

### Validation

- `tests/commands` scope 28/28 通过 (含新 7 子测试)
- `npm pack` 后 tarball 包含 `package/bin/local-publish-validate.cjs` 和 `package/lib/commands/local-publish-validate.js`
- `volta install cortex-agent@file:...tgz` 后 install dir 的 `cortex-agent local-publish-validate --help` 正常工作
- 跨源仓 (cortex-agent) 和 install dir (volta) 双路径都能调通

## [1.12.0-rc.14] - 2026-08-19

> **Pre-release**: rc.14 bridge rc.10 → rc.14 周期关键变更 (rc.11/rc.12/rc.13 当时未补 release notes),并完成 287/287 测试基线清零。
> **基础**: `fdddd0c` (v1.12.0-rc.11, 2026-08-12) → 25 commits → `483bce7` (chore rc.14 version bump)
> **测试基线**: 261 PASS + 26 baseline-failed → **287/287 PASS** (`d18b820` 关闭 25 baseline-failed + 1 regression)
> **完整 release notes**: `docs/releases/v1.12.0-rc.14.md` (184 行中英双语)

### Added

- **M-026 runtime-state-layout MS-001 + MS-002 + MS-004 R1 收口** (`3113732` / `0792a85` / `afba0ef` / `bb694d1` / `60a030d`):
  - 6 类 runtime root + 5 schema (runtime-layout / logical-uri / identity-record / local-binding / runtime-state-projection)
  - 共享 resolver 迁移 (VC-011..VC-014)
  - templates parity 同步 (VC-013/VC-016/VC-017)
  - **FREEZE.md status: closed** (`D-M026-MS004-R1-close` at 2026-08-19T00:35:00Z)
- **Memory Integrity Validation Phase 1 close-out** (`0f53702`)
- **Token Control Plane MS005** — context-budget P-002/P-003/P-004 (`982935c` / `2858099`) + capture-usage (`5e63cf4`) + shadow receipt (`1f04b16`) + MS-003 PhaseA passive collector (`466b123`)
- **M-019 context-budget prompt-inject 模板侧收口** (`2ebd85b` / `b7e9855` / `4266f27`)
- **P-007 Memory scope 维度扩展 + §3.3/§3.4 投影** (`6b84ab0` / `3c5c542` / `3f769ee` + templates mirror `dfb73b5` / `7a3faf5`)
- **Qoder CLI CN platform integration** (`f45e02e`)
- **GitLab VCS PR 状态查询** (`9b94761`)
- **Setup linkGlobalConfig 5 portable symlinks** (`1d22040`) — closes #3
- **Memory integrity validator** (`48066fb`) — closes #2
- **Memory boundary docs 强化** (`48612b7` / `8af1f8c` / `d350135`) — closes #4
- **user-gated PR merge** (`f1b4c5f`) — PR #10
- **`.agent-runtime` track/untrack lifecycle 对齐** (`8755326`)
- **host prompt slim skill 三件套** (SKILL.md / scripts/index.js / scripts/rules.js + tests)
- **Token-savings demo** (`docs/token-savings.md` + `scripts/token-savings-demo.js` + test)

### Fixed

- **`d18b820 fix(tests): close out 25 baseline-failed tests + 1 regression (287/287 PASS)`** — 本 rc 关键
- **`8ff9ee2 fix(event-bus): correct parent-resume client runtime-layout require path`**
- **`1a12043 fix(update): repair upgrade SyntaxError and migrate legacy .agent/runtime Schemas`**
- **`0b5d2a7 fix(test): management-query-cli 补齐 MS-001 token-attempt 脚本文件清单`**
- **`bfd01b2 fix(commands): 合并后清理 skillBrowse 重复行`**

### Validation

- **287/287 tests PASS** in 38257ms (8 workers parallel)
- `docs/releases/v1.12.0-rc.14.md` 184 行 (canonical narrative)
- 实战项目 Pilot: `csm-view-memory-rc10` upgrade + update 跑通 (5 updated / 2 protected / 0 failed / 7 verification PASS)
- 7 legacy schemas 迁移到 `contracts/runtime-state/`

## [1.12.0-rc.9] - 2026-08-12

> **Pre-release**:P-008B 双仓联动 + bridge event 白名单新增 `mission.completed`。**仅供 hmi-platform ↔ SamHMI 跨项目实战 + AI-Brain dogfooding 使用**,不建议生产使用。

### Added

- **bridge event `mission.completed` 白名单 (P-003 §4.3 增补)** — 让消费侧 mission 完成 → 反向 emit → 通知生产侧 hmi-platform 的闭环无需 fallback 到 `checkpoint.closed`
  - `lib/cross-project/bridge-event-schema.js`:`BRIDGE_EVENT_TYPES` 增补 `mission.completed` (4 → 5)
  - `tests/cross-project/bridge-event-schema.test.js`:同步断言 4 → 5 + 新增 `mission.completed is accepted by validateBridgeEvent`
  - `.agent/plans/proposals/.../P-003-...proposal.md`:§4.3 表格同步补充 mission.completed 条目
  - 实证:`hmi-platform` → `SamHMI/M-019` 端到端反向 emit 现在可直接 emit `mission.completed` 完成集成验收 (无需 `checkpoint.closed` fallback)

### Validation

- `node scripts/test-runner.cjs` 266/266 全绿 (含 2 个 bridge-event-schema 新断言)
- 实战路径 (hmi-platform + SamHMI):
  - hmi-platform emit `task.state_changed` MS-001 → SamHMI `bridge sync --auto` → inbox (scanned=3 written=1 matched=1) → `automation watch-inbox` dispatch → M-019 sidecar → SamHMI emit `mission.completed` MS-001 → hmi-platform inbox 收到闭环

## [1.12.0-rc.2] - 2026-08-10

> **Pre-release**:rc.2 给 AI-Brain 内部 dogfooding 试用 + 实战 ≥ 2 周观察期,**不建议生产使用**。
> **基础**:`2078881`(v1.12.0-rc.1,2026-08-04)→ **200 commits** → `496f28a` chore(test)
> **rc.1 vs rc.2 差异**:**200 commits 增量**,**484 files changed, +48701 / -3709 lines**
> **完整 release notes**:`docs/releases/v1.12.0-rc.2.md`(本目录生成,中英双语)
> **Mission 关联**:M-019(context-budget v2 P1/P2/C1/C2)+ M-004(FAE-002 Event Bus 完整闭环)+ M-016(branch-management 4 milestones COMPLETE)+ M-018(OKF Knowledge Layer MS-004+MS-005)+ state-sync(9-class 跨机同步)+ test infra 重构
> **同主线吸收的 v1.13.0-rc.1/rc.2 内容**:M-004 / M-016 / M-018 在本主线(无 1.13.x tag 的分支)上以"内部 RC"形式吸收,v1.13.0-rc.1/v1.13.0-rc.2 tag 保留在已弃用分支上以追溯历史。

### Major

- **M-019 context-budget v2 (P1/P2/C1/C2) — 本 rc 核心新特性** (`55c1114`):
  - **P1 prefix caching**:`prefix-builder.js` + `cache-config.yml` + `cache-break.js`(epoch-hash 漂移检测)+ `rule-tier.js`(规则稳定性分 7 层)
  - **P2 session history compaction**:`compact.js` + `compact.schema.json`,`integrateHistory` 接入 `build-l0l1`
  - **C1 reference-level exact dedup**:`dedup-refs.js` 构建 canonical block,`select` / `build-l0l1` 发出 dedup 报告,`agent-config` 的 `core-principles` 从 inlined body 改为 canonical block 引用
  - **C2 multi-agent shared context**:`gen-shared-context.js` 经 Artifact Bus 发布,`handoff` schema 增 `shared_context_ref` 字段(双模板 _shared/_base),`protocol.js` 验证
  - 9 个新文件 in `templates/{zh,en}/.agent/skills/context-budget/`
  - Self-bootstrap VC-019-01..15 全 PASS:dedup 546t / cache-break cache_break:true / select 7 rule_tiers / compact 164 modules / shared_context_ref 验证
  - 架构文档:`docs/architecture/context-optimization-v2.md`(93 lines)
  - 26 files changed / +2079 lines
- **state-sync 跨机同步 (`a6b5905` / `e38326c` / `7037ab8` / `0aa45da` / `75fda8a` / `2db9924` / `d042dbf`)**:
  - 扫描 9-class `.agent/` 状态目录(`decisions` / `handoffs` / `missions` / `dispatch` / `tasks` / `sessions` / `runs` / `inbox` / `memory`)做跨机 sync
  - `init` / `upgrade` / `managementWrite` 三入口 wire 进去,`.agent/` 全程 lock-step
  - 忽略 `.bak` / `.bak.prev` / `.tmp` / `~` 备份文件(9 state class)
  - `.githooks/` pre-commit 提醒模板 ship 到 user projects
  - `init mode general` 收口:AGENTS.md seeding + state-sync 集成
- **M-004 Event Bus 完整闭环(MS-001+MS-002+MS-003)(本主线吸收,v1.13.0-rc.2 tag 在弃用分支)**:
  - MS-001:`lib/event-bus/` core API + 105 tests pass(VC-001..VC-005)
  - MS-002:F-004 subagent-trace bridge(`lib/event-bus/subagent-trace-bridge.js` ~340 行)+ 8 类 core event 双写;F-005 `cortex-agent event` CLI 4 subcommand(`lib/event-bus/cli.js` ~470 行)+ VC-006/VC-007
  - MS-003:F-006 parent-resume client + **FSM 5 状态**(`parent_idle` → `parent_dispatching` → `parent_waiting_subagent` → `parent_resuming` → `parent_consolidating`)+ clients registry + event-bus resume subcommand + P-003 整合
  - 5 个新 test files:`event-bus-bc-subagent-trace`(529)+ `event-bus-cli`(277)+ `event-bus-parent-resume-fsm`(348)+ `event-bus-parent-resume-e2e`(379)+ `event-bus-parent-resume-safety`(332)
- **M-016 Branch Management 4 milestones COMPLETE(本主线吸收)**:
  - MS-001:`lib/branch-naming.js` + `lib/branch-registry.js`(5 类分支命名规范 + 提案-分支绑定)
  - MS-002:`lib/commands/branch.js`(5 subcommand:create / list / merge-ready / lock / unlock)
  - MS-003:5 workflows 集成(start-task / mission / ship / commit / handoff)
  - MS-004:`docs/architecture/branch-management-design.md` + 3 fixtures
- **M-018 OKF V0.2 Knowledge Layer MS-004 + MS-005(本主线吸收)**:
  - `feat(okf): implement OKF V0.2 knowledge layer`(`0cf448e`)
  - `docs/architecture/okf-knowledge-layer.md`(完整设计)
  - 知识架构 V0.2 实施,与 Harness Phase 7 对齐
- **Test infrastructure 重构 (本 rc 配套)**:
  - `d6a1c4e` / `1dc592b`:legacy tests 重分类(110 + 54 个)
  - `48dbe8e`:parallel test runner + per-file timeout + per-module entry
  - `d463ae6` / `496f28a`:max-time global wall-clock cap + per-test timeout + idle-timeout + SIGTERM trap(三层防护)
  - 解决 event-bus / dispatch / coordination 类的 hang class

### Added

- **dependency-analysis skill** (`f6a78e8`):补齐 `/sync-plans` 引用缺口
- **init mode general 收口** (`d042dbf`):AGENTS.md seeding + state-sync 集成
- **state-sync 跨机模板** (含 `.githooks/` pre-commit):ship 到 user projects
- **CLI contract entries**:`branch` + `state-sync` 2 个补齐(`2db9924`)

### Refactor

- **`d2ef233` lib/commands.js → lib/commands/ 全拆分**:22 modules + 22 unit tests
- **`f7d4100` lib/ + tests/ 按命名 prefix 重组织**(为后续模块化铺路)
- **`fcc00cf` lib/agents + tests import 路径同步**
- **`d0032db` / `b7542bd` commands 模块激活**(prompt / patches / anchor / init)

### Fixed

- **`3672565` / `6662ecb`**:cli upgrade/update `--dry-run` honor(跳过 `installStateGithooks`)
- **`147a283`**:templates 3 个 `__dirname`-relative 路径被 lib/ reorg 破坏
- **`2007428`**:platform `getInstalledPlatforms` 防 non-array state files
- **`cb75374`**:subagent-trace placeholder fanout entry 引用未定义变量 status(M-004 D-3)
- **`c79d94b`**:governed defaultExecutor 指向正确 child-monitor path
- **`ee4bf5f` / `cb634fc` / `2f97dea` / `cff1ec4`**:lib reorg 引起的 5 个生产路径 + 多个 test 路径
- **`5dd628a`**:zh workflow 模板 resync to canonical
- **`6b54264` / `d81685a`**:knowledge layer owner/verified_by 从 generic "mavis" agent id 改为项目作者 "Kucell"(V-FM-003)

### Validation

- **commands scope**:27/27 passed
- **setup / update / state-sync scope**:2/2 + 2/2 passed
- **full test suite**:`220/226 passed in 86020ms`(`max-time 600` 跑批完成)
  - 6 FAIL:`dashboard/dashboard-supervisor-idle` / `management/management-query-readonly` / `event-bus/event-bus-perf-bench` / `template/template-parity` / 2 个 TIMEOUT(`agent/agent-bridge-mcp-bidirectional` / `governed/governed-child-monitor`)
  - 这些 fail 不属于本 rc 引入的回归(commit 43c6116 / c79d94b / ee4bf5f 之前的 baseline 已有同类 flaky),AI-Brain 实战 ≥ 2 周观察期内收敛
- **main ↔ origin/main**:`ahead 0 / behind 0`
- **rc.1 tag 保留**:`v1.12.0-rc.1` 仍指向 `2078881`(历史可追溯)
- **同主线 v1.13.0-rc.1/rc.2 tag 保留**:在弃用分支上,本 rc 内容与它们在 commit 层面有相当部分重合(M-004/M-016/M-018 三个 mission),但 main 没继承它们的 1.13 编号

### 继承自 v1.12.0-rc.1 (在本 rc 已包含)

- M-003(Phase 3):5 adapters + 1 MCP bridge + dispatch 三协议
- T-OD-001:Open Design 集成 — DESIGN.md + `cortex-agent design` 7 子命令
- Volta pin Node 24.19.0

### Excluded(未来 milestone)

- M-007 skill-dispatch P-001..004:SCOPE 等 Gate-1
- M-006 AWO/P-007:ADVANCE MS-003 planned
- M-013 FAE-002/003/004/007:VALIDATE
- M-014 ARI/P-006:PLAN
- M-007 Dispatch / handoff 进一步抽象

## [1.13.0-rc.2] - 2026-08-07

> **Pre-release**:rc.2 给 AI-Brain 内部 dogfooding 试用 + 实战 ≥ 2 周观察期,**不建议生产使用**。
> **基础**:`44108f2`(v1.13.0-rc.1,2026-08-06)→ 99 commits → `8ae1d70` (M-004-MS-003 close-out)
> **rc.1 vs rc.2 差异**:**99 commits 增量**,**88 files changed, +15643 / -80 lines**
> **累积 commits**(v1.12.0-rc.1 起):**247 commits**
> **完整 release notes**:`docs/releases/v1.13.0-rc.2.md`(双语 zipped)
> **Mission 关联**:M-004(FAE-002 Event Bus MS-001+MS-002+MS-003 全部 done)+ M-016(branch-management 4 milestones COMPLETE)+ M-018(OKF Knowledge Layer MS-004+MS-005)+ M-015(ACN/P-005)+ T-CAB-001 + P-003 + M-SETUP-PORT-001 + T-FIX-TESTS-001

### Major

- **M-004 Event Bus 完整闭环 (MS-001+MS-002+MS-003) — 核心基础设施**:
  - MS-001: `lib/event-bus/` 核心 API + 105 tests pass (VC-001..VC-005)
  - MS-002: F-004 subagent-trace bridge (`lib/event-bus/subagent-trace-bridge.js` ~340 行) + 8 类 core event 双写;F-005 `cortex-agent event-bus` CLI 4 subcommand (`lib/event-bus/cli.js` ~470 行) + VC-006/VC-007
  - MS-003: F-006 parent-resume client + **FSM 5 状态** (`parent_idle` → `parent_dispatching` → `parent_waiting_subagent` → `parent_resuming` → `parent_consolidating`) + clients registry + event-bus resume subcommand + P-003 整合
  - 派发模式: Worker-B 起草 22 min + framework 取消 + 主 session 接管 (M-019 实战 5+ 次验证)
  - 3 deviations honest 标注 + close-out handoff
  - 5 个新 test files: `event-bus-bc-subagent-trace` (529) + `event-bus-cli` (277) + `event-bus-parent-resume-fsm` (348) + `event-bus-parent-resume-e2e` (379) + `event-bus-parent-resume-safety` (332)
  - M-004 MS-003 39 cases total
- **M-016 Branch Management 4 milestones COMPLETE**:
  - MS-001: `lib/branch-naming.js` + `lib/branch-registry.js`(5 类分支命名规范 + 提案-分支绑定)
  - MS-002: `lib/commands/branch.js` (5 subcommand: create / list / merge-ready / lock / unlock)
  - MS-003: 5 workflows 集成 (start-task / mission / ship / commit / handoff)
  - MS-004: `docs/architecture/branch-management-design.md` + 3 fixtures
  - 3 个新 test files: `branch-cli` / `branch-naming` / `branch-registry` + `workflow-integration` (534 行)
  - commits: `08a9b55` / `4471e17` / `db5c1b3` / `7606028` / `125a08d`
- **M-018 OKF Knowledge Layer MS-004 + MS-005**:
  - `feat(okf): implement OKF V0.2 knowledge layer` (`0cf448e`)
  - `docs/architecture/okf-knowledge-layer.md`(新,完整设计)
  - 知识架构 V0.2 实施,与 Harness Phase 7 对齐

### Fixed

- **`fix(knowledge): owner/verified_by`: mavis → Kucell**(V-FM-003,2 commits `6b54264` / `d81685a`)
  - 治理规则 owner / verified_by 字段从 generic "mavis" agent id 改为项目作者 "Kucell"
  - 防止 future 误用 generic agent id 进入 owner gate

### Validation

- 5 个新 test files (event-bus):共 1865 行
- 3 个新 test files (branch):覆盖 MS-001/002/003
- 1 个新 test file (workflow-integration):534 行
- 3 个新 fixtures:branch-corrupt / branch-minimal / branch-populated
- main ↔ origin/main:`ahead 0 / behind 0`
- Inner `.agent` ↔ origin:`ahead 0 / behind 0`
- **rc.1 tag 保留**:`v1.13.0-rc.1` 仍指向 `44108f2`(历史可追溯)

### Excluded

- M-007 skill-dispatch P-001..004:SCOPE 等 Gate-1
- M-006 AWO/P-007:ADVANCE MS-003 planned
- M-013 FAE-002/003/004/007:VALIDATE
- M-014 ARI/P-006:PLAN

### 继承自 v1.13.0-rc.1 (148 commits,详见 rc.1 release notes)

- P-003 cross-project-event-bridge Phase 1+2
- T-CAB-001 AGENTS.md Compatibility Adapter Bootstrap
- M-SETUP-PORT-001 linkGlobalConfig portability
- M-015 (ACN/P-005) bounded monitor reconciliation
- ACN/P-003 host-neutral notification
- Agent Skills ecosystem fusion (Ref M-017)
- export-anchor CLI command
- T-FIX-TESTS-001 (F1-F5) test stability
- post-v1.9.4 governance hardening
- T-CAB-001 P-002 follow-up proposal
- INCONSISTENCIES-REPORT.md + 6 follow-up tasks

---

## [1.13.0-rc.1] - 2026-08-06

> **Pre-release**:rc.1 给 AI-Brain 内部 dogfooding 试用 + 实战 ≥ 2 周观察期,**不建议生产使用**。
> **基础**:`3f51c2c`(v1.12.0-rc.1,2026-08-04)→ 148 commits → `90e9cd5` feat(platform) → `a7d8bf3` feat(cli export-anchor) → `dde5cf5` 4-merge 节点
> **累积 commits**:148(feat 73 / fix 29 / chore 11 / docs 12 / merge 12 / test 11 / refactor 1)
> **完整 release notes**:`docs/releases/v1.13.0-rc.1.md`(双语 zipped,中文在前,English 在后)
> **Mission 关联**:M-015(ACN/P-005 bounded monitor)+ T-CAB-001(host-adapter P0/P1)+ P-003(cross-project-event-bridge Phase 1+2)+ M-SETUP-PORT-001(setup-portability)+ T-FIX-TESTS-001(F1-F5 测试修复)

### Major

- **跨项目事件桥接 (P-003) — 新能力**:Phase 1 事件桥模块层 + CLI 路由;Phase 2 跨主机 handoff 元数据扩展(4 字段:`origin_project` / `target_project` / `topology_ref` / `working_branch`);101/101 tests pass;为 SamHMI × hmi-platform 双线协作落地。commits: `0d3b582` / `8031a1e` / `d77b7af` / `abccdaf`
- **AGENTS.md 兼容性适配器 (T-CAB-001)**:P0/P1 — `## Compatibility Adapter Bootstrap` 受管块强约束宿主工作流(必须先加载真源 `.agent/workflows/<command>.md`);`lib/setup.js` 3 新函数;双语模板 principle 11;`fix(host-adapter): preserve upgrade additive-only boundary` 修升级路径。commits: `1ce7a95` / `dc8615e` / `ce8f5b8`
- **安装配置可移植性 (M-SETUP-PORT-001)**:`linkGlobalConfig()` 改用 `path.relative`(跨用户/机器/容器可移植);`.gitignore` 加 `.agent/global`;`cortex-agent doctor` 新增 `[setup-portability]` 4 类检查(missing / not-symlink / broken / wrong-target);实施中修 2 个 task 外的真实 bug(macOS `/tmp → /private/tmp` 别名 + `fs.existsSync` 跟随 symlink)。commits: `1e736f2` / `dde5cf5`
- **受治理监控收口 (M-015 / ACN/P-005)**:严格区分 Task 状态 vs execution-attempt disposition;5 attempt 状态(attempt_active / attempt_review_ready / attempt_attention_required / attempt_closed / attempt_inconsistent);Heartbeat 终态异常仅通知一次后自动暂停;Fenced 人工 reconciliation(fresh lease + fencing token + evidence 三必)。commits: `b0c596d` / `2651f36`
- **厂商无关通知 (ACN/P-003)**:Host Wakeup Adapter + stdio/JSONL transport;Codex App Server wakeups 接入;Production notification lifecycle 集成。commits: `0d73da2` / `efed4ef` / `6855cd9` / `ae446bd`

### Added

- **Agent Skills 标准生态融合** (Ref M-017, `90e9cd5`):注册 grok / opencode / pi 三个一等平台;`linkGlobalConfig` 新增 `~/.agents/skills` 检测;`installPlatform` 支持 merge 字段(JSON 数组并集 + 标量保留 existing)
- **跨工具识别锚点 (export-anchor)** (`a7d8bf3`):新增 `cortex-agent export-anchor` 命令,输出标准 HTML 锚点 `<!-- cortex-agent:anchor:v1 -->`;让 Claude Code / Codex / Cursor / Aider / Pi 等任何 AI 工具准确识别 cortex-agent 管理;`lib/anchor.js` 173 行新模块
- **secrets bridge** (`aeacf89`):`secret://<ref>` 桥接到 MCP `bearer_token_env_var`(resolve / render-bearer / inject 三步)
- **memory 3 protocol-level patches** (`ac08519`):Claude Code v2.1.216 binary 兼容
- **T-CAB-001 P-002 follow-up proposal** (`1555a33`):6 个候选方向(适配器扩展/Claude Code 路径/测试矩阵/doctor/跨 host/SamHMI 实战)
- **P-003 cross-project-coordination project 重建**:5 个子提案 P-001..P-005 + index/references/relations
- **P-002 (cross-project-event-bridge Phase 2) 提案**:10 章节 active
- **7 个 P-NNN 文件补 `status:` frontmatter**(AWO 全 P-001..P-007)
- **INCONSISTENCIES-REPORT.md + INCONSISTENCIES-FOLLOWUP-TASKS.md**:6 个 inconsistencies + 6 个 follow-up 任务
- **`docs/cortex-agent/anchor.md`**:export-anchor 锚点规范

### Fixed

- **T-FIX-TESTS-001 (F1-F5)**:`1237dca` dispatch-state projections + retrieval-trace panel,`d61d918` query-dispatch-state.js fixture,`c7c05b2` lib/setup.js dedup,`4970bed` F2/F3/F4 update fixture,`7de54a0` T-FIX 整体 merge
- **post-v1.9.4 governance hardening** (`6472f00`):公共租约 + 受治理手动派发
- **监控收口日志真相一致性** (`2651f36`)
- **management-api 空协调运行时查询兼容** (`e55b238`)
- **governed launch 修复**:`4cc3c6f` 终态恢复 + `a05021b` monitor 进程组分离 + `3f9292f` 接管后恢复幽灵任务

### Excluded

- **M-004 FAE-002 Event Bus MS-002+**:MS-001 done(105 tests pass),MS-002+ 在推
- **M-007 skill-dispatch P-001..004**:SCOPE 等 Gate-1
- **M-016 branch-management MS-002+**:MS-001 done,后续在另一 agent 推
- **M-018 knowledge layer**:SCOPE → PLAN,plan ready for user confirmation

### Validation

- **全测试套**:~5 fail(全部 pre-existing baseline 8 fail 子集)
- **真合并引入回归**:**0**
- **`.agent` 漂移修复**:4 个文件同步
- **2 个新 feat 冒烟测试**:`lib/anchor.js` / `lib/platform.js` / `lib/registry.js` require OK,`export-anchor` 命令可执行
- **main ↔ origin/main**:`ahead 0 / behind 0`

---

## [1.12.0-rc.1] - 2026-08-04

> **Pre-release**:rc.1 给 AI-Brain 内部 dogfooding 试用,**不建议生产使用**。
> **Mission**:M-003(Phase 3 - 5 adapters + 1 MCP bridge,5/5 milestone done)+ T-OD-001(Open Design 集成,3/3 milestone done)。详见 `docs/releases/v1.12.0-rc.1.md` 与 `.agent/tasks/T-OD-001.json`。
> **RFC**:§17.4 Phase 3 ship 状态已 final 化(`63f2f08`)。

### Added

- **T-OD-001 MS-001(templates + DESIGN.md starter)**:7-section starter(`templates/{zh,en}/.agent/DESIGN.md`,byte-identical 内容)+ `templates/_shared/.agent/design-systems/README.md` + 架构文档 `docs/architecture/design-system.md`(319 lines,bilingual)。commit `97a5ff3`
- **T-OD-001 MS-002(lib/design/* + 87 tests)**:5 lib 模块(registry / fetch / lockfile / license / resolve,782 LOC)+ 5 test 文件(1262 LOC,87 tests,0 fail)。Content-addressed SHA-256 校验防 MITM;4-level cascade 解析;license fail-closed + brand category 警示。commit `227987c`
- **T-OD-001 MS-003(CLI + SKILL + 24 tests)**:`cortex-agent design {list,install,upgrade,remove,show,resolved,refresh-catalog}` 7 子命令(零 npm dep),exit codes 0/1/2/3/4,`--yes` 不绕过 license fail-closed(只有 `--force` 能)+ `templates/_shared/.agent/skills/design-system/SKILL.md` agent 引导 + `lib/cli-contract.js` + design entry 注入。bin/cli.js 最小改动(1 case + 1 require)。commit `ba6b1bb`
- **M-003 5 adapters + 1 MCP bridge**(承接 v1.12.0 主体,先前 commit):Claude Code / Codex / Codey / Pi / MiniMax CLI adapters + MCP stdio bridge 双向 + dispatch 三协议(HTTP/CLI/file)+ 5-adapter × 3-protocol E2E matrix 32 tests
- **Volta pin Node 24.19.0**:`package.json` 加 `"volta": { "node": "24.19.0" }`,便于 AI-Workbench 等下游项目通过 Volta 拉一致 Node 版本

### Notes

- **Open Design 集成 12/12 VCs 全 PASS**:templates byte-identical / 6 catalog/manifest/hash VCs / cascade resolved / upgrade hash delta / MITM 防护 / bin/cli.js 零 npm dep / 完整回归 125/125 / 架构审计 0 violation
- **零 npm dep 全程维持**:lib/design/* 5 模块纯 Node.js 内置(`fs` / `path` / `https` / `crypto` / `os`);bin/cli.js 只加 1 case + 1 require
- **纯加法升级**:`lib/commands.js` 2574 行主文件 untouched,所有新功能通过 `lib/{memory,design}/cli.js` 子模块接入
- **Backward Compatibility**:`cortex-agent design` 是新顶层命令,不影响 `init` / `update` / `upgrade` / `agent` / `memory` / `dispatch` / `team` / `secrets` 等已有命令
- **AI-Brain 实战路径**:`volta pin node@24.19.0` + `npm link cortex-agent` 在 AI-Workbench 等项目里使用,v1.12.0-rc.1 锁定为实战基线
- **Phase 2 后续**(本 rc 不含):`tokens.css` 解析、MCP server 双向桥接、DESIGN.md 强校验、design fork、跟 prd-visualization OpenPencil 联动

## [1.11.0-rc.1] - 2026-08-04

> **Pre-release**:rc.1 给 AI-Brain 内部 dogfooding 试用,**不建议生产使用**。
> **Mission**:M-002(Phase 2 - general 模式骨架,5/5 milestone done)。详见 `docs/releases/v1.11.0-rc.1.md`。

### Added

- **MS-001(general 模式模板抽离)**:`templates/general/.agent/` 6 子目录骨架 + 4 workflow contracts(`/memory recall` / `/memory distill` / `/agent discover` / `/agent invoke`)+ 2 skill + 1 sub-agent + 1 domain + 双语同步。commit `eac3d9a`(merged `518139f`)
- **MS-002(`cortex-agent memory` CLI + 3 类 schema)**:`lib/memory/` 5 文件子系统,`memory recall` / `memory distill` 子命令,episodic + semantic 类型(procedural 推 v1.12)。72/72 tests pass。commit `1289702`(merged `a465f01`)
- **MS-003(`cortex-agent agent discover|invoke` CLI + Agent Registry)**:`lib/agents/` 5 文件子系统,静态能力 registry + `agent discover` / `agent invoke`(plan-only)。77/77 tests pass。commit `a8c0e28`(merged `4f24c83`)
- **MS-004(4 general workflow + E2E 矩阵)**:`init --mode general` 扩展 + `tests/m002-e2e-matrix.test.js` 7 tests。163/163 total regression pass。commit `5a3d36a`(merged `5d2199b`)
- **MS-005(RFC v0.4 同步 + release notes final)**:RFC §15 Phase 2 5 行翻 ✅ + 本 release notes final 化。commit `cc10303`(merged `1168710`)
- **M-013.P0 C2 dispatch dry-run CLI**:governed manual dispatch CLI surface,7 pre-existing fail 修通。commit `f71197f`(merged `1759597`)
- **FAE-002 spec 阶段**:8 章节 + 16 validation assertions publish。commit `b3d8f53`(merged `105198e`)

### Fixed

- RFC §15 Phase 2 5 个待办全部翻 ✅(M-002 收口)
- M-013.P0 C2 dispatch 7 个 pre-existing test fail 修通

### Notes

- **general 模式 opt-in / 暂不推荐生产**;通过 `cortex-agent init --mode general` 显式选择,默认行为不变
- **shadow 双跑路径**:`templates/{zh,en}/` 老项目零变化
- **零依赖**:`templates/general/` 抽离无 npm install
- **Backward Compatibility**:`cortex-agent init --mode code` 行为与 v1.10.0-rc.1 完全一致;现有 v1.10.x 项目 `cortex-agent update` 升级零影响


## [1.10.0-rc.1] - 2026-08-01

> **Pre-release**:rc.1 给 AI-Brain 内部 dogfooding 试用,**不建议生产使用**。
> **Mission**:M-001(Phase 1 — mode 切分 + 跨 host 切换总线)。详见 `docs/releases/v1.10.0-rc.1.md`。

### Added

- **P-001(Phase 0 收口)**:cortex-agent session CLI 10 子命令 + 11 回归测试(`assess` / `log` / `checkpoint` / `archive` / `restore` / `resume-bundle` / `status` / `warm` / `host-switch` / `list-contexts`)。commit `0182ea7` / `ceb1539` / `c802652`,merged `94d26f1`
- **MS-001(Phase 1 收口,`templates/_base/`)**:共享层抽离,11 个 data 目录 schema publish(inbox / decisions / waitpoints / runs / sessions / missions / handoffs / conversations / memory / agents / tasks)。commit `c352d2b`,merged `660e248`
- **MS-002(`cortex-agent init --mode general`)**:general 模式 init 命令,显式选择模式。commit `ae05295`,merged `12e3db7`
- **MS-003(`cortex-agent init` 自动 mode 推断)**:无参数时根据 cwd marker(AGENTS.md / .cursorrules / .github/copilot-instructions.md / package.json)自动选择模式,空目录默认 general。`lib/mode-infer.js` 5 规则独立模块。commit `e4de8ec`,merged `f8a1d38`
- **MS-004(shadow 路径测试矩阵)**:`tests/shadow-init.test.js` 13 个场景覆盖 v1 / v2 init 边界 + auto-infer + 显式覆盖,3 个 additivity 守卫。**关键发现**:11 个 v2 `_base/.agent/` 目录中只有 3 个(`agents/conversations/missions`)真正 v2 独有,其他 8 个在 `templates/_shared/.agent/` 中已存在。commit `04f7b3f`,merged `8be4e4d`
- **RFC v0.3**:新增 §17 v2.0 愿景「全自动 mission 编排」,明确 mavis 平台层 vs cortex-agent framework 层边界,Phase 1-4 阶段拆分,v2.0 启动条件 5 项。commit `855e722` + `ee034ca`

### Fixed

- **agent-runtime-continuity 提案"假 done"问题修复**:commit `4f51d9f` / `08c2402` 幽灵 commit → 4 个真实 commit `1513b27` / `33b1baa` / `e456181` / `6502837`
- **RFC §15 Phase 0 4 个待办**全部翻 ✅(P-001 收口)
- **RFC §15 Phase 1 4 个待办**全部翻 ✅(commit hash 已替换为 MS-001/002/003/004 真实 commit)
- **§15 Phase 1 footer "placeholder 说明"备注**archived(2026-08-01)

### Notes

- **general 模式 opt-in / 暂不推荐生产**(`§12 #2` 拍板);通过 `cortex-agent init --mode general` 显式选择,默认行为不变
- **shadow 双跑路径**:`templates/{zh,en}/` 老项目零变化,新 `init --mode general` 走 v2 schema(由 MS-004 测试矩阵覆盖)
- **MS-004 shadow 路径测试 13/13 pass**,确认 v1 / v2 init 边界不冲突;老 v1.x 项目走 v1 schema 零变化,新 `init --mode general` 走 v2 schema,272+ 回归 0 新增 fail
- **跨 agent 续接协议**:runtime 层 `cortex-agent session host-switch` 已 ship(commit `0182ea7`),host 适配(Claude Code / Codex / Cursor 各自主动调用)留 v1.11.0 Phase 3
- **零依赖**:`templates/_base/` 抽离无 npm install,hand-rolled draft-07 验证器沿用 v1.x 风格

### Backward Compatibility

- `cortex-agent init --mode code` 行为与 v1.9.0 完全一致
- 现有 v1.x 项目 `cortex-agent update` 升级零影响(shadow 路径)
- `update --mode general` 暂不允许跨模式升级(v2.0.0 引入 `cortex-agent migrate` 替代)
- 所有 v1.x 已有子命令(`init / update / upgrade / session / task / event / lease / secrets / query / 等`)函数体零修改
- `lib/commands.js` 零修改(M-001 MS-002/003 binding contract)
- `templates/{zh,en}/` 零修改(M-001 MS-001 binding contract)

### Known Limitations

- `cortex-agent session` 子命令依赖 `lib/commands.js` 子模块,**not yet isolated**(P-002 候选,plan §6.3)
- 跨 host 适配(host 主动调用 host-switch)未做,留 v1.11.0
- general 模式 workflow(Phase 2)未实现 — `/conversation log` / `/memory recall` / `/agent invoke` / `/handoff` 留 v1.10.0 → v1.11.0 之间
- memory schema(episodic + semantic)暂未 ship,procedural 推到 v1.12
- 5 adapters + 1 MCP bridge(Claude Code / Codex / Pi / Kimi / DeepSeek + bridge 消费 Mem0 / claude-mem / CodeBuddy ACP / Cursor ACP / 通义灵码 / Trae)Phase 3 v1.11.0 实施
- **MS-004 揭示**:11 个 v2 data 目录中只有 3 个(`agents/conversations/missions`)真正 v2 独有;其他 8 个(`runs/tasks/waitpoints/inbox/decisions/handoffs/memory/sessions`)在 `templates/_shared/.agent/` 中也存在 — 这是 v1 runtime 既有数据,shadow 路径下两层共存
- M-001 24 个 pre-existing test failure(与 MS-002/003 auto-infer 行为相关)未修,留 v1.10.0 GA 前小 mission 处理

### Upgrade Path

- v1.9.0 / v1.9.1 → v1.10.0-rc.1:`npx cortex-agent update` 即可,零影响
- v1.10.0-rc.1 → v1.10.0 GA(待发):同样 `npx cortex-agent update`
- v1.10.0 → v2.0.0(未来):走 `cortex-agent migrate` 跨模式升级,提供 dry-run

### References

- RFC: `docs/architecture/general-mode-design.md` v0.3
- Release notes 全文: `docs/releases/v1.10.0-rc.1.md`
- P-001 归档: `AI-Brain/99-Project-Notes/cortex-bridge/2026-08-01-p001-ship-and-merge.md`
- M-001 mission plan: `.agent/missions/M-001/mission-plan.md`
- Bridge memos 6 份: `general-mode-rfc-discussion` / `rfc-v0.2-and-version-strategy` / `agent-adapter-market-survey` / `adapter-batch-decision` / `rfc-v12-final-decisions` / `p001-ship-and-merge` / `m001-launch` / `m001-ms-003-merge-and-ms-004-dispatch` / `rfc-v0.3-v20-vision` / `m001-ms-004-shadow-and-worker-d-fallback` / `m001-phase1-100-percent-and-v1100-rc1-prep`

## [1.9.1] - 2026-07-31

### Fixed

- **`query` CLI against pre-1.9.0 Management APIs**: `cortex-agent query <projection>`
  used to fail with `CAPABILITY_UNAVAILABLE` for *every* projection when the target
  project's Management API script was older than 1.9.0 (no `capabilities` projection
  exposed). The CLI now falls through to a direct query and surfaces the underlying
  Management API response, so projects on 1.6.0–1.8.x can still use `query
  dashboard-state / runs / queues / sessions / inbox / decisions / waitpoints`
  without first upgrading their Management API. New 1.9.0 projections
  (`activity`, `context-trajectories`, `operations`, …) still report
  `UNSUPPORTED_COMMAND` honestly when the target Management API is too old.

## [1.9.0] - 2026-07-31

### Added

- **Claude Code Release A 自动闭环**：新增 Agent Reporter、Governed Launcher、
  Claude Hooks Adapter 与受治理 launch context。Codex 可派发一个或多个真实
  Claude Code Agent，并通过 Coordination Journal、Notification Pump 和官方
  Codex App Server 在原主对话接收进展、阻塞、失败和待审核事件。
- **受治理子进程生命周期**：新增 fenced lease 周期续租、journal-only
  heartbeat、显式 handoff 终态保护、异常/超时恢复、最终 lease release 和脱敏
  child receipt。
- **启动持久化握手**：Launcher 在 `task.accepted` 持久化后才允许 monitor
  访问 Journal，避免 launcher/monitor 并发写入造成 hash-chain 竞争。
- 新增 `cortex-agent secrets <store|verify|list|audit>` 公共命令，通过项目
  Secrets skill 使用 macOS Keychain 等后端；`store` 仅接受
  `--from-env`，`verify --provider npm` 只返回认证身份，不输出凭证。
- **M-013 / FAE-002～FAE-004、FAE-007**：新增公共 ownership lease
  `acquire|renew|release|status|recover`、只读 dispatch-state/plan 查询、
  零写入 dispatch dry-run，以及显式受治理的人工 dispatch；自动 dispatch、
  daemon 和 trigger 仍保持关闭。

### Changed

- Claude Code 项目设置可安装原生协调 Hooks；headless Hook 事件同步写入
  Reporter，`Stop` 和进程退出码 0 不推断任务完成。
- Agent Reporter 的 ownership、identity、project 和 notification target 只从
  私有受治理上下文和 Task 快照取得，Agent 参数不能覆盖治理字段。

### Security

- Governed Launcher 只允许显式白名单中的绝对可执行 Host，拒绝相对路径、
  隐式 Node fallback、未知参数和原始 JSON 事件。
- Receipt 和通知不保存 prompt、command、文件正文、私有路径、session、凭据、
  Hook payload 或精确 token；关键事件保持 pending，绝不自动 ACK。
- Release A 聚焦回归 272/272 PASS；真实双 Claude Agent 的 Task、lease、receipt
  与 Codex thread wakeup 均通过，独立简单对话消息已由原主对话实际接收。

## [1.8.0] - 2026-07-29

### Added

- **Agent Coordination and Notification**：新增持久 JSONL journal、Task
  状态与 snapshot、ownership lease、安全 takeover、ACK/cursor、Notification
  Pump/watch，以及 Claude Code、通用 Agent 和真实 Codex App Server wakeup
  adapter。
- **Agent Runtime Interoperability**：新增 capability descriptor、context
  trajectory、Pi/Cursor adapter、tool-before gate、确定性 execution-surface
  matcher、dry-run、人工 dispatch、跨宿主 handoff 与可审计 dispatch policy。
- **P-006 Operation Lifecycle**：新增持久 Operation、Authorization、
  Readiness、checkpoint、事件回放与恢复，以及 Management API 的只读投影。
- **真实 Pi production pilot**：一次性 Pi 进程产生可验证 receipt，使用
  SHA-256 绑定 challenge/output；不持久化 prompt、response、stderr、凭证、
  私有 session 或精确 token。

### Changed

- Codex 可由关键协调事件主动唤醒，恢复后读取 pending journal、receipt 与
  checkpoint，并基于真实证据推进 Proposal、Mission milestone 和 Plan。
- README 与架构文档补充 Claude Code、Pi、Codex 和第三方 Adapter 的任务
  委托、监控、恢复及安全边界。

### Security

- Operation 创建采用原子 create-if-absent，同一 ID 的并发不同 plan 写入
