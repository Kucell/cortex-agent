# v1.16.1 收口与 v1.17.0 自动化验收

2026-12-21 · REVIEW_ONLY · [问题 #193](https://github.com/Kucell/cortex-agent/issues/193) · [治理 #44](https://github.com/Kucell/cortex-agent-agent/pull/44) · [架构提案](../architecture/continuous-development.md)

本页补充 [#195](https://github.com/Kucell/cortex-agent/pull/195) 的场景来源，保留旧证据的日期与适用范围。状态只反映此次核查。以下 28 项真实验收均为 NOT_RUN（本轮未执行）。既有测试和离线断言不自动转换为通过。

## v1.16.1 维护检查

| 核查项 | 现有依据 | 交付前需补 |
|---|---|---|
| 1.16.0 发布事实 | [发布步骤](https://github.com/Kucell/cortex-agent/actions/runs/44248461930)、[Registry 记录](https://github.com/Kucell/cortex-agent/issues/193#issuecomment-7863788420) | [#194](https://github.com/Kucell/cortex-agent/pull/194) 与本次说明有重叠，只保留核对后的版本。单独核对 provenance、产物摘要与审批 |
| Decision 隔离 | [#196](https://github.com/Kucell/cortex-agent/pull/196) 的 24 项用例含 9 个新增标签用例 | 三个标签使用共享脚本。[#199](https://github.com/Kucell/cortex-agent/pull/199) 增加实际模板解析子集测试。两者均需独立审查 |
| 安装与回退 | [#184](https://github.com/Kucell/cortex-agent/pull/184)、[#198](https://github.com/Kucell/cortex-agent/pull/198) | 分别验证中英文新装与升级，标准和用户定制项目各一份。记录安装包摘要、旧版状态、执行位、配置及回退后差异。遇冲突先核对治理 PIN |
| 候选放行 | [发布政策](https://github.com/Kucell/cortex-agent-agent/blob/a4b25096e8b3127cf8a0a2b50b142deda265926f/plans/roadmap/release-policy.md) | 冻结实际纳入项，失败项必须修复或经范围决策延期。通过检查后仍需独立合并和发布批准。不得通过补丁默认开启 L3 |

## v1.17.0 证据索引

### 授权合同

来源为[治理 #16 的授权契约](https://github.com/Kucell/cortex-agent-agent/blob/3d0adc43b8de7c576d636427be0c08691d4f3f78/plans/proposals/projects/full-automation-evolution/l3-authorization-contract-v1.md)。每项需单独记录真实判断与状态变化。

| 编号 | 验证动作和预期结果 |
|---|---|
| AUTH-01 | 仅批准 Decision，Waitpoint 未独立释放，零执行效果 |
| AUTH-02 | 切换项目、Mission、Task 或使用旧摘要和修订，拒绝 |
| AUTH-03 | 授权撤销、过期或 Owner 改变，拒绝 |
| AUTH-04 | 路径或操作超范围、涉及受保护分支，拒绝 |
| AUTH-05 | 仅有触发器、Host、评论或 CI 的批准文字，拒绝 |
| AUTH-06 | 授权真实三任务依赖链，在预算内逐项验收 |
| AUTH-07 | 提高风险、改变验收或增加任务，停止并重新批准 |
| AUTH-08 | 宿主失联或能力不足，延后并留可恢复交接 |
| AUTH-09 | 双设备竞争，同一资源仅一名有效写者，陈旧世代写入被拒 |
| AUTH-10 | 执行中撤销或预算耗尽，停止新工作，安全取消或隔离在途任务并记录 |
| AUTH-11 | 拒绝将占位入口、模拟快照或 dry-run 计作真实执行 |
| AUTH-12 | push、PR、合并和发布缺少各自授权，无外部效果 |
| AUTH-13 | 旧项目升级保留用户定制和自动化关闭状态 |
| AUTH-14 | 无独立审查或测试未核实，任务不得完成 |

### 连续开发端到端

来源为[FAE-008 固定修订](https://github.com/Kucell/cortex-agent-agent/blob/3d0adc43b8de7c576d636427be0c08691d4f3f78/plans/proposals/projects/full-automation-evolution/proposals/FAE-008-l3-continuous-development-ux.md)。版本归属按新路线图评审，保留原场景的能力要求。

| 编号 | 观测与通过条件 |
|---|---|
| L3-E2E-01 | 三个真实待办生成至多三项有来源的建议，未批准零执行 |
| L3-E2E-02 | 从建议发起单项批准，范围、版本、期限与预算绑定，独立释放等待 |
| L3-E2E-03 | 同一个 Mission 连续三任务，逐项有真实产物、测试、独立审查，不跨越新架构审批 |
| L3-E2E-04 | CI 失败、宿主离线或预算耗尽时停止或延后，可查恢复条件，无无限重试 |
| L3-E2E-05 | 换机或断线恢复先对账，拒绝旧写者，确认没有重复效果 |
| L3-E2E-06 | 不同技术栈新项目的改进建议附来源、影响与回退方法，未经审查不改规则 |
| L3-E2E-07 | 同一框架版本运行两个项目，工具权限、记忆、规则与证据互不串用 |
| L3-E2E-08 | 拒绝、撤销或关闭后无新派发，保留历史和未决对象，升级不重置选择 |

### 项目学习与迁移

按[原提案的六类场景](https://github.com/Kucell/cortex-agent-agent/blob/bf99ffef55658131144414634dc0aca89bab2c4b/plans/proposals/projects/ai-driven-self-evolution/proposals/P-001-governed-ai-self-evolution.md)顺序映射 A 至 F。使用脱敏的异构测试项目，禁止将项目业务规则写入通用框架。

| 编号 | 验收要求 |
|---|---|
| E2E-A | 工程工具版本不符时只影响当前项目，通用规则无变化 |
| E2E-B | 不同业务项目复用同一任务审批流程，状态与私有记忆隔离 |
| E2E-C | 通用改进须有选择加入、脱敏、来源、回归和独立审查，不能自动推广 |
| E2E-D | 无宿主时保留候选和人工恢复入口，不切换到未经批准的提供方 |
| E2E-E | 过期修订、撤销、范围错配、预算不足、重复事件及不可信输入均安全拒绝 |
| E2E-F | 验证增量升级、13 份受保护旧脚本的保留、回滚与单独批准的发布证据 |

## 如何开展首个试点

1. 先固定测试项目、候选提交、任务图、分支、可写路径、预算、结束时间、真实宿主、独立审查人与撤销入口。只读建议及原型不发起真实执行。
2. 任务一在干净环境复现已知缺陷，以指定失败为预期结果，环境故障不得算复现。任务二仅在批准路径修复，原复现与回归均通过。任务三在另一干净工作区核对同一候选，验证回退能恢复已知基线。每项有独立回执才进入下一项。
3. 单独演练撤销、断线、预算耗尽和并发写入。先做单宿主，再做本地和远端两类工作区、第二个项目与交接恢复。未获外部操作授权时止于隔离候选。
4. 每项留存场景编号、项目与 Mission、Task、操作与尝试、计划摘要、治理修订、授权引用、租约世代、实际检出提交、环境、命令、退出状态、运行链接、证据摘要、前后效果、成本和独立审核。仅保存脱敏引用。结果分别登记 PASS、FAIL、BLOCKED、NOT_RUN 或 NOT_VERIFIED。版本漂移重验，真实拒绝项必须全部满足预期。
