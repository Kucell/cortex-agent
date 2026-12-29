# Cortex Agent — 架构设计文档

本文档描述 Cortex Agent 当前的整体架构、知识分层、Sub-agent 角色，以及主要工作流的协作方式。

## 受控连续开发的版本边界

当前 v1.16.0 提供只读建议和受控手动执行的基础能力。v1.16.1 专注兼容回归。v1.17.0 的[自动化架构提案](architecture/continuous-development.md)在现有治理模型上增加真实宿主执行、逐项独立验收及异常恢复。适用范围见[验收矩阵](validation/continuous-development.md)。设计评审不改变运行时默认行为。

---

## 一、整体架构

```mermaid
graph TD
    subgraph Entry["入口层"]
        A1["AGENTS.md"]
        A2["CLAUDE.md / GEMINI.md / Codex"]
    end

    subgraph Governance[".agent/ — 治理层"]
        G1["rules/<br/>底线约束"]
        G2["workflows/<br/>开发 SOP"]
        G3["skills/<br/>复用能力"]
        G4["sub-agents/<br/>角色分工"]
        G5["hooks/<br/>自动化 Gate"]
        G6["plans/<br/>执行中进度"]
    end

    subgraph Knowledge["docs/ — 知识层"]
        K1["architecture/"]
        K2["exec-plans/"]
        K3["quality/"]
        K4["reliability/"]
        K5["security/"]
        K6["tech-debt.md"]
    end

    Entry --> Governance
    Entry --> Knowledge
    G2 --> G3
    G2 --> G4
    G5 --> G3
    G6 -.长期沉淀.-> K2
```

**核心原则：**

- `.agent/` 是执行期治理的真理来源
- `docs/` 是长期知识资产的承接层
- 各 AI 工具通过入口文件读取同一套规则和知识，不维护多份分叉副本

---

## 一-A、持久项目治理模型

Cortex Agent 的项目状态不再以“某个 Agent 会话 + 某个本地目录”为架构前提。核心模型由三个一等抽象组成：

```mermaid
flowchart LR
    PI["ProjectIdentity<br/>稳定项目身份"]
    GS["GovernanceStore<br/>持久治理事实"]
    EW["ExecutionWorkspace<br/>代码执行环境"]
    AG["Execution Agent<br/>临时工作者"]

    PI --> GS
    PI --> EW
    AG --> EW
    AG --> GS

    GS --> FS["FilesystemGovernanceStore"]
    GS --> GIT["GitGovernanceStore"]

    EW --> LW["local-worktree"]
    EW --> GR["git-remote"]
    EW --> CS["cloud-sandbox"]
    EW --> CW["composite"]
```

核心不变量：

- **Agent = ephemeral worker**：Chat、IDE、Cloud Sandbox 或本地进程都不是项目治理状态所有者。
- **Project Governance = durable truth**：Task / Mission / Decision / Waitpoint / Queue / Lock / Handoff / Evidence 等事实独立于单次会话。
- **ProjectIdentity 稳定**：设备、workspace、治理存储迁移时保持不变。
- **Code history 与 Governance history 分离**：产品分支可以并行，治理状态不能跟 feature branch 分叉。
- **Provider 不进入核心语义**：GitHub / GitLab / Gitee / Generic Git 只通过 Provider Adapter 提供 transport/capability。
- **Shared mutation 使用 CAS**：并发写入必须显式使用 expected revision，禁止 silent last-writer-wins。
- **Resume 前先 reconcile**：新环境 attach 后先判断 revision / branch / CR / CI / Decision / Waitpoint / Lock，再决定是否继续执行。

### Reconciliation 与 Controlled Resume

```mermaid
flowchart TD
    A["Resolve ProjectIdentity"] --> B["Resolve GovernanceStore"]
    B --> C["Load durable governance"]
    C --> D["Resolve ExecutionWorkspace"]
    D --> E["Observe branch / CR / checks"]
    E --> F["Reconciliation Engine"]
    F --> R["READY"]
    F --> B1["BLOCKED"]
    F --> RR["RECONCILIATION_REQUIRED"]
    F --> DG["DEGRADED"]
```

`reconcile` 是只读操作，不会自动释放 Lock、批准 Decision、释放 Waitpoint、rebase/merge 或修改 workspace。Repair 必须进入独立的 governed operation。

### Remote `/parallel`

远程多 Session 保留原有 `shared / locked / worktree / serial` 隔离语义。共享 Queue、logical ProgressLock、`owned_files`、Decision 和 Waitpoint 通过 GovernanceStore revision/CAS 访问；远程 workspace 不要求 `worktree_path`。

详见 [Remote & Detached Governance](architecture/remote-detached-governance.md)。


---

## 二、目录职责一览

| 目录 | 职责 | 修改时机 |
| :--- | :--- | :--- |
| `rules/` | 定义 AI 必须遵守的底线（架构、代码、提交规范、语言约定） | 架构变更、新增语言规范时 |
| `workflows/` | 预定义开发场景的 SOP，通过斜杠命令触发 | 新增/优化开发流程时 |
| `skills/` | 封装可复用的复杂逻辑，供工作流和 sub-agent 调用 | 抽取通用能力时 |
| `sub-agents/` | 专职代理，有独立模型、工具权限和上下文边界 | 新增专业领域代理时 |
| `hooks/` | 事件驱动，在文件编辑、提交等关键操作前后自动执行 | 需要强制策略或自动化时 |
| `plans/` | 存储当前路线图和任务进度，让 AI 随时掌握项目状态 | 每次任务规划/交付时更新 |
| `.agent/plans/proposals/` | **执行期提案**：arch-design 产出的方案草案，含执行细节、状态流转；approved → in-progress 阶段持续更新 | 提案从 draft 推进到 done |
| `docs/architecture/` | **沉淀架构文档**：提案完成后提炼的纯净架构描述，去掉执行噪音，长期可查阅 | 提案状态变为 done 时精炼写入 |
| `docs/exec-plans/` | 记录跨会话、可追踪的执行计划资产 | 大任务启动、阶段切换或归档时 |
| `docs/quality/` | 记录质量标准、质量度量和后续 lint 策略 | 质量规则收敛时 |
| `docs/reliability/` | 记录可观测性、运行时验证与可靠性实践 | 增加验证与观测能力时 |
| `docs/security/` | 记录安全边界、扫描与治理策略 | 安全策略明确化时 |
| `docs/tech-debt.md` | 统一记录已知债务及偿还路径 | 发现结构性债务时 |

---

## 三、Sub-agent 架构

### 3.1 代理总览

```mermaid
graph LR
    O["🎯 主 AI<br/>Orchestrator"] -->|调研与规划| RS["researcher<br/>技术调研 + 方案评估<br/>model: sonnet"]
    O -->|制定计划| PL["planner<br/>任务拆解 + plan_summary<br/>model: sonnet"]
    O -->|实现| IM["implementer<br/>功能实现 + execution_report<br/>model: sonnet"]
    O -->|审查| CR["code-reviewer<br/>结构化审查 + verdict<br/>model: sonnet"]
    O -->|文档补充| DC["documenter<br/>轻量文档更新<br/>model: haiku"]
    O -->|协调运行态| CO["coordinator<br/>registry + artifacts + locks + handoff<br/>model: sonnet"]

    style O fill:#6366f1,color:#fff,stroke:none
    style PL fill:#0ea5e9,color:#fff,stroke:none
    style IM fill:#10b981,color:#fff,stroke:none
    style RS fill:#f59e0b,color:#fff,stroke:none
    style CR fill:#ef4444,color:#fff,stroke:none
    style DC fill:#8b5cf6,color:#fff,stroke:none
    style CO fill:#14b8a6,color:#fff,stroke:none
```

### 3.2 代理职责与触发方式

| Sub-agent | 模型 | 职责 | 触发方式 |
| :--- | :--- | :--- | :--- |
| `planner` | sonnet | 任务拆解、依赖分析、制定实施计划，输出 `plan_summary` | `/start-task` 自动调用 |
| `implementer` | sonnet | 独立完成功能编码，包含单元测试与实现报告 | `/ship` 默认流水线；并行任务中可实例化多个 |
| `researcher` | sonnet | 技术调研、方案对比、可行性评估（只读） | `/start-task` 默认前置调研；复杂任务可独立派发 |
| `code-reviewer` | sonnet | 架构合规、代码质量、安全和结构化 verdict 输出 | `/ship`、`/code-review` 自动调用 |
| `documenter` | haiku | 轻量文档更新，如 README / API 文档 / CHANGELOG | `/ship` 或手动流程按需调用 |
| `coordinator` | sonnet | 多 agent / 多模型运行态协调，输出 `coordination_report`，覆盖 registry、artifact bus、lock、handoff 和 resume 决策 | `/mission`、`/handoff`、`/parallel` preflight、`/briefing` health |

---

## 四、Skills 与 Sub-agent 挂载关系

每个 Sub-agent 只挂载它职责范围内**确实需要**的技能，避免权限过宽。

```mermaid
graph TB
    subgraph Agents["🤖 Sub-agents"]
        direction LR
        PL[planner]
        IM[implementer]
        CR[code-reviewer]
        CO[coordinator]
        RS["researcher<br/>— 默认无挂载"]
        DC["documenter<br/>— 默认无挂载"]
    end

    subgraph Skills["📦 技能库 (skills/)"]
        direction LR
        AG["architecture-guard<br/>架构守卫"]
        CE["code-evaluation<br/>代码质量评分"]
        SS["security-scan<br/>安全扫描"]
        CB["context-budget<br/>上下文预算"]
        PG["phase-gate<br/>阶段门控"]
        HF["handoff<br/>交接协议"]
        VC["validation-contract<br/>验证契约"]
        MT["maturity-tracker<br/>成熟度指标"]
    end

    PL -->|规划前审查| AG
    IM -->|编码前预审| AG
    IM -->|实现质量自评| CE
    CR -->|架构合规| AG
    CR -->|质量评分| CE
    CR -->|安全审查| SS
    CO -->|resume 裁剪| CB
    CO -->|状态门控| PG
    CO -->|交接协议| HF
    CO -->|契约检查| VC
    CO -->|协调指标| MT

    style PL fill:#0ea5e9,color:#fff,stroke:none
    style IM fill:#10b981,color:#fff,stroke:none
    style CR fill:#ef4444,color:#fff,stroke:none
    style CO fill:#14b8a6,color:#fff,stroke:none
    style RS fill:#6b7280,color:#fff,stroke:none
    style DC fill:#8b5cf6,color:#fff,stroke:none
    style AG fill:#0ea5e9,color:#fff,stroke:none
    style CE fill:#0ea5e9,color:#fff,stroke:none
    style SS fill:#0ea5e9,color:#fff,stroke:none
```

### 挂载逻辑说明

| Sub-agent | 挂载的 Skills | 挂载原因 |
| :--- | :--- | :--- |
| `planner` | `architecture-guard` | 规划阶段先确认任务边界与架构约束 |
| `implementer` | `architecture-guard` + `code-evaluation` | 编码前审查结构，编码后做实现质量自评 |
| `code-reviewer` | `architecture-guard` + `code-evaluation` + `security-scan` | 审查阶段同时覆盖架构、质量和安全 |
| `coordinator` | `context-budget` + `phase-gate` + `handoff` + `validation-contract` + `maturity-tracker` | 多 agent 运行态协调、恢复决策和健康度报告 |
| `researcher` | 无 | 保持只读调研，避免角色越界 |
| `documenter` | 无 | 专注轻量文档同步 |

除 sub-agent 挂载的技能外，仓库还保留直接调用型技能，用于维护知识与治理资产，例如 `knowledge-lint` 与 `doc-gardening`。

---

## 五、完整开发链路

```mermaid
flowchart TD
    A([💡 有想法]) --> B

    subgraph 方案设计
        B["/arch-design"] --> C{确认?}
        C -->|修改| B
    end

    subgraph 批准与调度
        C -->|确认| AP["/approve &lt;proposal&gt;"]
        AP --> SC{规模判断}
        SC -->|"≤2 Phase\n单会话"| D["/plan --from-proposal"]
        SC -->|"≥3 Phase\n跨会话/里程碑"| MI["/mission create --from-proposal"]
    end

    subgraph 小任务执行
        D --> G["/start-task T-xxx"]
        G --> H([🔨 编码])
        H --> I["/ship T-xxx"]
        I --> K([✅ 完成])
    end

    subgraph 大任务执行
        MI --> MS["milestone 循环\n/start-task → /ship × N"]
        MS --> MC([✅ mission COMPLETE])
    end

    K -->|沉淀| L["docs/architecture/<主题>.md\n（提案 → done）"]
    MC -->|沉淀| L
    K -->|循环| B2["/briefing"]
    MC -->|循环| B2

    style AP fill:#f59e0b,color:#fff,stroke:none
    style D fill:#4a9eff,color:#fff,stroke:none
    style MI fill:#6366f1,color:#fff,stroke:none
    style I fill:#4a9eff,color:#fff,stroke:none
    style L fill:#10b981,color:#fff,stroke:none
```

> **推荐节奏**：`/briefing` 同步上下文 → `/arch-design` 收敛方案 → `/approve` 批准并调度 → 小任务走 `/plan + /start-task + /ship`，大任务走 `/mission` → 完成后沉淀到 `docs/architecture/`。

> **提案生命周期**：`draft`（arch-design 产出）→ `approved`（/approve 写入）→ `in-progress`（执行中）→ `done`（沉淀后）。提案文件在 `.agent/plans/proposals/`，沉淀文档在 `docs/architecture/`，两者互不替代。

### 工作流命令速查

| 命令 | 用途 | 典型场景 |
| :--- | :--- | :--- |
| `/configure` | 初始化项目配置 | 首次接入 |
| `/approve` | 批准架构提案，按规模调度到 /plan 或 /mission | arch-design 完成、方案已确认时 |
| `/briefing` | 同步当前上下文与任务状态 | 每日开工、跨会话恢复 |
| `/arch-design` | 架构方案设计与评审 | 新功能/重构前收敛方案 |
| `/plan` | 任务拆解与实施计划 | 功能开发启动 |
| `/start-task` | 启动具体任务执行 | 进入编码阶段 |
| `/prototype` | 从需求描述生成文档型原型（Mermaid + Anime.js）或 UI 型原型（Pixso MCP），输出 validation-contract | 需求确认前视觉锚点、UI-heavy 项目早期原型验证 |
| `/ship` | 代码审查、提交、交付 | 完成编码后交付 |
| `/handoff` | 跨 Agent / 跨会话的轻量交接 | Agent 切换、长任务中断恢复 |
| `/mission` | 长周期多阶段任务编排 | 多天、多功能大任务 |
| `/bug-fix` | 聚焦单点 bug 修复 | 快速修复 |
| `/scan-project` | 生成/更新项目模块参考文档 | 大规模重构后同步知识库 |

---

## 六、Runtime Continuity 跨工具会话连续性

Runtime Continuity 是 Cortex Agent 面向同一项目、不同 agent 工具切换的恢复层。它不读取 Claude Code、Codex、Cursor 等宿主的私有完整对话，而是要求 agent 通过标准 CLI 把可迁移工作日志、阶段断点和恢复快照写入 `.agent/runtime-continuity/`。

详细设计见 [Runtime Continuity v2 设计](architecture/runtime-continuity-v2-design.md)。

| 能力 | 说明 |
| :--- | :--- |
| 工作日志同步 | `runtime-continuity log/checkpoint` 记录目标、进度、命令、文件和下一步 |
| 长会话存档 | `archive --full` 同时写入项目内 JSON archive 与 `~/.agent/contexts/<project>/latest.md` |
| 自动接手 | `resume-bundle` 汇总 latest archive、handoff、run、session、artifact 和 git 状态 |
| 跨宿主切换 | `host-switch` 创建结构化 archive，并记录 source/target host |

Runtime Continuity 与 `/handoff` 的边界：前者负责“会话和宿主工具如何恢复”，后者负责“具体任务如何移交给下一个 agent”。长任务应同时使用 Mission Lite 的 mission state、`/handoff` 的 task transfer，以及 Runtime Continuity 的 session archive。

---

## 七、One-Click Update 一键升级

One-Click Update 是 Cortex Agent 面向实战项目升级的迁移层。它的目标不是强制覆盖已有 `.agent`，而是在保护本地修改的前提下，对 agent entry、hooks、Management API projection registry 和受管脚本执行语义合并，并通过 smoke test 证明项目已经具备最新运行能力。

详细设计见 [One-Click Update 架构设计提案](architecture/one-click-update-design.md)。

| 能力 | 说明 |
| :--- | :--- |
| 升级计划 | `update --dry-run` 输出将新增、更新、合并、保护和阻塞的文件 |
| 语义合并 | 对 `AGENTS.md`、hook JSON、projection registry 等结构化升级 |
| 升级验证 | 自动验证 runtime-continuity、Management API、dashboard-state 和 activity 查询 |
| 升级报告 | 写入 `.agent/updates/latest.json`，供 `/briefing`、Dashboard 和 Coordinator 读取 |
| 接手保障 | `--verify-full` 可证明新 agent 能通过 `resume-bundle` 继续工作 |

One-Click Update 是 Runtime Continuity 能在存量项目中落地的前置条件：如果 update 不能自动修复 entry/hook 漂移，新 agent 的恢复入口就仍然依赖人工补丁。

---

## 八、Mission Lite 长周期任务编排

Mission Lite 是 Cortex Agent 面向长周期、多功能、多里程碑任务的编排层。它借鉴 Factory Missions 的可靠性思想，但保持 Cortex 的轻量架构：不引入新的运行时依赖，不把所有任务都升级为重型流程，只在任务规模超过普通 `/start-task` + `/ship` 能稳定承载时启用。

详细设计见 [Mission Lite 架构设计方案](architecture/mission-lite-design.md)。

### 8.1 适用边界

| 场景 | 推荐流程 |
| :--- | :--- |
| 单点 bug、单文件修复、轻量文档更新 | `/bug-fix` 或直接 `/ship` |
| 一个明确功能、可在单次上下文内完成 | `/start-task` → `/ship` |
| 多功能、多子系统、需要数小时到数天推进 | Mission Lite |
| 跨 Agent 或跨会话切换 | `/handoff` |

Mission Lite 的目标不是最大化并行，而是最大化长周期任务的稳定性。默认策略是：代码修改串行，研究、验证和文档类工作可并行。

### 8.2 三角色模型

```mermaid
flowchart TD
    O["Orchestrator<br/>编排器"] --> P["Mission Plan<br/>features + milestones + validation contracts"]
    P --> W["Worker<br/>执行者"]
    W --> H["Structured Handoff<br/>git state + progress + command log"]
    H --> V["Validator<br/>验证者"]
    V --> R{Validation Result}
    R -->|PASS| N["Next Milestone"]
    R -->|FAIL| F["Follow-up Fix Task"]
    F --> O
    N --> O

    style O fill:#6366f1,color:#fff,stroke:none
    style W fill:#10b981,color:#fff,stroke:none
    style V fill:#ef4444,color:#fff,stroke:none
```

| 角色 | 职责 | 不做什么 |
| :--- | :--- | :--- |
| Orchestrator | 拆解 features / milestones，维护任务顺序，创建修复任务 | 不直接写业务代码 |
| Worker | 在干净上下文中实现单个 feature，提交结构化结果 | 不重写 mission 计划，不扩大范围 |
| Validator | 按验证契约做对抗式检查，运行测试和必要的 runtime 验证 | 不依赖 Worker 的自我解释 |

### 8.3 核心产物

Mission Lite 应把状态写入文件，而不是依赖对话记忆：

```text
.agent/missions/M-xxx/
├── mission-plan.md
├── validation-contract.json
├── command-log.md
├── milestones/
│   └── MS-001.md
└── handoffs/
    └── YYYYMMDD-HHMMSS-{focus}.md
```

| 产物 | 作用 |
| :--- | :--- |
| `mission-plan.md` | 记录 feature、milestone、顺序、范围和退出条件 |
| `validation-contract.json` | 记录可执行或可审查的验收断言 |
| `command-log.md` | 记录命令、exit code、结果和后续动作 |
| `milestones/*.md` | 记录每个 checkpoint 的状态、验证结论和修复项 |
| `handoffs/*.md` | 复用 `/handoff` 的通用交接模板 |

### 8.4 验证契约

Mission Lite 要求计划阶段先产出验证契约，再允许进入实现。契约不追求一次性覆盖所有细节，但必须让 Validator 有明确检查依据。

```json
{
  "mission_id": "M-001",
  "milestone_id": "MS-001",
  "assertions": [
    {
      "id": "VC-001",
      "type": "test",
      "command": "npm test -- auth",
      "assertion": "invalid password returns 401",
      "blocking": true
    },
    {
      "id": "VC-002",
      "type": "docs",
      "assertion": "public API changes are reflected in INTERFACES.md",
      "blocking": true
    },
    {
      "id": "VC-003",
      "type": "runtime",
      "assertion": "primary UI flow renders and completes without console errors",
      "blocking": false
    }
  ]
}
```

验证契约的来源应优先复用现有资产：

- `.agent/plans/context-manifest.json` 提供相关上下文范围
- `docs/reliability/*` 提供 runtime evidence 和浏览器验证模板
- `.agent/rules/integration-safety.md` 提供接口契约一致性要求
- `/handoff` 提供跨 Agent / 跨会话的结构化交接格式

### 8.5 执行策略

Mission Lite 的默认状态流：

```text
SCOPE → PLAN → CONTRACT → EXECUTE_FEATURE → HANDOFF → VALIDATE_MILESTONE → FIX_OR_ADVANCE → COMPLETE
```

关键约束：

- `CONTRACT` 必须早于 `EXECUTE_FEATURE`
- 每个 milestone 结束必须验证
- Validator 只读取计划、验证契约、diff、命令日志和必要源码
- Worker 的自然语言解释不能作为验证依据
- 失败时由 Orchestrator 创建 follow-up fix task，而不是让 Worker 无限自修
- 命令执行必须记录 exit code；未运行的命令也要记录原因

### 8.6 与现有工作流的关系

| 现有能力 | Mission Lite 中的角色 |
| :--- | :--- |
| `/start-task` | 仍用于启动单个 feature 或 fix task |
| `/ship` | 仍用于单个任务交付；Mission Lite 在 milestone 层聚合多个 `/ship` 结果 |
| `/parallel` | 仅用于只读研究、验证和明确无共享文件的任务 |
| `/handoff` | 作为 Worker / Validator / 新会话之间的标准交接格式 |
| `phase-gate` | 后续可扩展为 Mission 状态转换前置检查 |
| `knowledge-lint` / `doc-gardening` | Mission 完成后维护知识资产健康度 |

---

## 九、Multi-Agent Coordinator 多智能体协调层

Multi-Agent Coordinator 是 Cortex Agent 下一阶段的完整主线，目标是在多 agent / 多模型 / 多会话切换时，提供统一的 agent 登记、结构化产物、进度锁、handoff 协议和恢复路径。

详细设计见 [Multi-Agent Coordinator 设计](architecture/multi-agent-coordinator.md)。

### 9.1 与 Harness / Mission Lite 的关系

```mermaid
flowchart TD
    H["Harness Optimization<br/>治理底座"] --> C["Multi-Agent Coordinator<br/>协调运行态"]
    M["Mission Lite<br/>长任务计划与验证"] --> C
    C --> R["Agent Registry"]
    C --> B["Artifact Bus"]
    C --> L["Progress Lock"]
    C --> HF["Handoff JSON / AGENT_RESUME"]
    C --> MR["Model Registry"]
    C --> BR["/briefing coordinator health"]
```

| 层级 | 负责 | 不负责 |
| :--- | :--- | :--- |
| Harness Optimization | `.agent/` 治理、`docs/` 知识层、workflow / skill / sub-agent 边界 | agent 调度、文件锁、运行态状态 |
| Mission Lite | mission scope、milestone、validation contract、command log、验证证据 | agent registry、artifact bus、lock、跨模型 resume |
| Multi-Agent Coordinator | registry、artifact bus、progress lock、handoff JSON、model preference、resume 决策 | 重写 mission scope、替代 `/ship`、替代业务实现 |

### 9.2 核心构件

| 构件 | 作用 |
| :--- | :--- |
| Agent Registry | 记录哪些 agent 在跑、负责什么任务、使用什么模型、当前状态是什么 |
| Artifact Bus | 统一保存 plan / execution / review / validation / handoff 等结构化产物引用 |
| Progress Lock | 防止多个 agent 并发修改同一任务或同一文件 |
| Handoff Protocol | 同时提供人可读 Markdown 与 agent 可消费 JSON |
| Model Registry | 记录模型能力、上下文窗口、成本和偏好，辅助 handoff 接手决策 |

### 9.3 推进顺序

Coordinator 保持完整目标，但按阶段交付：

```text
T-C01A -> T-C02 -> T-C03/T-C04 -> T-C05/T-C06 -> T-C07/T-C08 -> T-C09/T-C10
```

其中 `T-C01A` 负责前置架构对齐；`T-C02` 开始定义 `coordinator` sub-agent；`T-C09` 必须验证 Claude -> Codex 的真实交接场景。

---

## 十、Agent Runtime Interoperability 执行面治理

Agent Runtime Interoperability 把 Codex、Claude Code、Cursor 与 Pi 作为能力不同的执行宿主接入同一套 Cortex 治理控制面。任务描述仍是事实来源；调度只消费版本化的执行需求、宿主能力快照、治理决策、Readiness 与 ownership/lease，不按产品名称猜测能力。

详细设计见 [DSH Host Adapter 架构文档](./architecture/dsh-host-adapter.md)（Agent Runtime Interoperability 项目已发布的架构文档，覆盖 P-006 DSH first-class adapter 的决策、调用流、影响范围与回滚）。ARI P-005（MiniMax CLI Governed-Tool Adapter）作为该项目的第 5 号子提案，是首个面向第三方工具能力提供者（governed-tool adapter）的实现；它复用了 P-001 capability 契约、P-006 Operation/Authorization/Readiness owner、capability-aware-dispatch + tool-gate + boundary-event + coordination lease 等既有 owner，safe-probe 白名单严格限制为 `mmx --version` / `mmx --help` / `mmx <resource> --help`，`auth_state` 固定为 `unknown`（`ready`/`blocked` 需另获授权）。

```mermaid
flowchart LR
    T["开发任务"] --> D["任务需求描述"]
    D --> S["Cortex 调度器"]
    C["宿主能力目录"] --> S
    P["治理策略与审批门禁"] --> S
    S --> A["Codex Adapter"]
    S --> B["Claude Code Adapter"]
    S --> E["Cursor Adapter"]
    S --> F["Pi Adapter"]
    A & B & E & F --> R["统一边界事件与审计日志"]
    R --> S
```

这里的“Cortex 调度器”是现有组件的组合，不是新的第二套状态机：

| 层级 | 负责 | 不负责 |
| :--- | :--- | :--- |
| Execution Requirement / Matcher | 把任务需求与 capability snapshot 做确定性匹配，输出可解释计划 | 不启动宿主、不取得授权 |
| Decision / Waitpoint / Readiness | 验证冻结 revision、风险门禁和可执行性 | 不替代 Task 或 Operation |
| Dispatch / Operation owner | 取得 lease、创建 attempt、记录 Run/Operation 事件并委托 adapter | 不绕过 workflow gate |
| Host Adapter | 探测能力、翻译 context package、调用宿主并返回 receipt/boundary event | 不选择任务、不批准自己 |
| Management API / Audit | 统一投影 capability、plan、event、checkpoint 与 evidence | 查询不修复或推进状态 |

当前核心契约、matcher、dry-run、manual dispatch、tool gate、handoff、
Pi/Cursor adapter 和 P-006 Operation/Authorization/Readiness owner 已实现。
Mission M-010 已使用真实一次性 Pi 进程完成 receipt、checkpoint 与 handoff
验证；Codex 第二宿主仅记录安全可达探测，不伪造 authenticated execution
receipt。

Mission M-011（ARI P-005 MiniMax CLI governed-tool adapter）已完成 frozen
SHA `f377943b…4587d` 下的 governed-tool gateway + capability snapshot +
Skill discovery + async job contract + sensitive-value scan；miniMax-cli
governed-tool adapter 服从 frozen `auth_state="unknown"` 与三家族
allow-list（`mmx --version` / `mmx --help` / `mmx <resource> --help`）。

Mission M-013（FAE-002/003/004/007）交付 public ownership lease CLI/API
（`cortex-agent lease acquire|renew|release|status|recover`）+ read-only
dispatch-state query（`cortex-agent query dispatch-state|triggers|dispatch-plan`）
+ dispatch dry-run（`cortex-agent dispatch dry-run <task-id>`）+ explicit
manual dispatch（`cortex-agent dispatch <task-id> --idempotency-key --host
--gate`）。M-013 重用 M-008 LeaseManager、M-010 ARI P-006 owner、M-009
capability-aware dispatch、boundary-event 与 notification host，不引入新
状态机；自动 dispatch / daemon / trigger 仍默认关闭。Launch governed-agent
workflow 的 1.8.0 兼容性 fallback（“未提供 public acquire”）已退役。

Operation journal 是权威历史，资源文件是可恢复投影。创建 Operation 使用
原子 create-if-absent；相同 ID 绑定不同 plan、actor、target 或 revision
时必须 fail closed。Authorization 消费通过 revision-bound durable ledger
与独占锁防止重复使用，Management API 只暴露 allowlist 投影并执行字段和
值级脱敏。

Notification Pump 把关键边界事件投递给宿主 adapter。Codex App Server
adapter 可执行 `initialize → thread/resume → turn/start` 实现真实 Desktop
任务唤醒；Claude Code 可通过 hook 或显式 CLI 汇报；不支持主动唤醒的宿主
可由定时检查读取同一 journal。投递成功不等于 ACK，ACK 不等于授权或任务
完成。

当前成熟度是“受治理的手工 production pilot 已通过”。自动 dispatch 与
常驻 daemon 仍默认关闭；启用它们必须另行完成 ADR、Decision、故障恢复与
安全门禁验证，不得把当前能力描述为无人值守调度器。

---

## 十一、Hooks 触发机制

```mermaid
sequenceDiagram
    participant IDE as AI 助手
    participant Hook as hooks/
    participant Skill as skills/

    IDE->>Hook: 触发 PostToolUse (Write/Edit)
    Hook->>Hook: 先运行确定性检查
    Hook->>Skill: 再调用 AI 质量能力
    Skill-->>Hook: 返回审查结果
    Hook-->>IDE: 有问题则阻断并提示修复
```

当前注册的 Hooks：
- `PostToolUse(Write, Edit)` → 确定性检查优先，再触发 AI 审查
- `PostCommit` → 轻量熵治理与自动清理

---

## 十二、版本与演进

架构变更时，请至少同步以下资产：

- `docs/architecture.md`
- `docs/architecture/*.md`
- `.agent/plans/task-progress.md`
- `docs/exec-plans/active/` 或 `docs/exec-plans/completed/`
