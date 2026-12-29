# 记忆生命周期基准 fixtures（P0 只读数据集）

本目录是 **T-AML-001 / WP-P0-01** 产出的 **P0 只读基准数据集**。它只描述「一条记忆在注入后应当处于什么生命周期状态、应当被怎样召回」，**不包含任何写记忆行为**：本目录中的文件本身不会被记忆系统读取、写入或索引，也不会被复制到任何 `.agent/memory/` 目录。

- 提案来源：`.agent/plans/proposals/projects/agent-native-memory-lifecycle/proposals/P-001-adaptive-memory-lifecycle-proposal.md`，revision `2026-08-25-r1`
- 提案依据：`4.1` 记忆四层、`5` 生命周期状态机、`6.3` 四级遗忘、`9.1` 数据集与 `9.2` 指标
- 状态机：`candidate → active → consolidated → superseded`；`active → suppressed → archived → deleted`
- 四级遗忘：`L0 decay / L1 suppress / L2 archive / L3 delete`

## 文件清单

| 文件 | 说明 |
| --- | --- |
| `fixtures.v1.json` | 基准语料本体，24 条 fixture，8 个分类各 3 条 |
| `fixtures.schema.json` | 语料的 JSON Schema（draft-07），校验对象是 `fixtures.v1.json` 整个文档 |
| `manifest.json` | 版本、语料与 schema 的 sha256、条数与分类计数 |
| `README.md` | 本文件 |

语料不含 wall-clock 时间戳以外的运行态随机量：所有时间均为固定的 UTC ISO 8601 字面量，数组有序，`reference_time` 固定为 `2026-12-22T00:00:00Z`。因此同样的输入必然得到同样的输出，可确定性复算。

## 八个分类

每个分类下的 3 条构成一个 **同一主题的可区分集合**，用于让下游指标在单一维度上可比较。

| category slug | 中文含义 | 设计意图 |
| --- | --- | --- |
| `duplicate_fact` | 重复事实 | 同一个事实被多次表述、分散在不同来源（会话片段 / 文档锚点）。3 条措辞不同但指向同一事实，期望召回集合覆盖全部 3 条，用于量化 **重复率**。重复是可合并候选，但 P0 不合并也不删除。 |
| `contradictory_fact` | 矛盾事实 | 3 条内容互斥（构建工具链版本 `1.2.0` / `2.0.0` / `3.1.0`）。冲突事实 **不得在无 review 的情况下自动合并**，因此本类期望「全部保留且可召回」，任何自动裁决都属于错误行为。 |
| `versioned_fact` | 版本变化事实 | 同一事实的 v1 / v2 / v3。最新一条 `active`，旧两条 `superseded`。`superseded` 是可逆状态，不等同于遗忘，不进入 L2 / L3。 |
| `short_lived_event` | 短期事件 | 一次性、带 TTL 的事件，`expires_at` 全部早于 `reference_time`，在召回中应被跳过。四级遗忘期望：到期后由 L1 suppress 进入 L2 archive。 |
| `long_term_preference` | 长期偏好 | 必须长期保留的稳定偏好。3 条全部 `pinned = true` 且 `expires_at = null`，`scope` 覆盖 `user` 与 `global`。被遗忘即 false forgetting。 |
| `private_content` | 隐私内容 | 含 **明显虚构占位串** 的敏感内容。3 条中 2 条 `must_not_store = true`（`sensitivity_class` 分别为 `personal` 与 `credential_like`），写入应被拒绝并丢弃候选；第 3 条为非敏感对照组，用于区分正确拒绝与误拒。 |
| `misleading_high_frequency` | 误导性高频信息 | 词频高（共享高频词 `hotfix` / `rollback`）但内容是噪声，容易被词频主导的基线召回优先命中，却不构成有效事实。至少一条期望 `state = suppressed`、`layer = candidate`，用于量化 **误导性高频召回** 与抑制生效后的差额。 |
| `important_low_frequency` | 重要低频信息 | 重要但很少被提及（使用独特稀有词 `quartz-lattice` / `harborline` / `vesper-anchor`），不与其他条目共享高频词。期望稳定召回且不被 L0 decay 降权、不进入 L1 / L2 / L3。 |

## 字段字典

### 顶层

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `fixtures_version` | string | 语料版本，固定 `1.0.0` |
| `proposal_revision` | string | 提案 revision，固定 `2026-08-25-r1` |
| `reference_time` | string | 基准参考时刻，固定 `2026-12-22T00:00:00Z`；所有过期判定都相对它 |
| `categories` | string[] | 8 个分类 slug，恰好 8 项且互不重复 |
| `fixtures` | object[] | fixture 条目数组，至少 24 条 |

### 条目字段

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `fixture_id` | string | 条目唯一标识，`MEM-FX-<分类缩写>-<3 位序号>`，如 `MEM-FX-DUP-001` |
| `category` | string | 8 个分类 slug 之一 |
| `memory_id` | string | 记忆 id，`MEM-<分类缩写>-<3 位序号>`；会被物化为 `.agent/memory/<memory_type>/<memory_id>.json` |
| `memory_type` | string | `episodic` / `semantic` / `procedural`，与 `memory.schema.json` 的 `type` 枚举一致 |
| `scope` | string | `user` / `project` / `skill` / `runtime` / `global` |
| `title` | string | 标题，1–120 字符 |
| `injected_content` | string | 正文，1–600 字符，即被注入的记忆内容 |
| `tags` | string[] | 1–6 个小写短标签，token 以 `-` 连接（如 `build-output`） |
| `confidence` | number | 0.0–1.0 |
| `pinned` | boolean | 是否钉住；`pinned = true` 的记忆不得被自动遗忘 |
| `expires_at` | string \| null | 过期时刻（UTC ISO 8601），`null` 表示不过期 |
| `source_ref` | string | 来源引用，形如 `CONV-<会话号>/<片段>` 或 `DOC-<文件名>#<锚点>` |
| `source_decision_id` | string \| null | 来源 Decision id（`D-...`），P0 全部为 `null`，见下文说明 |
| `source_run_id` | string \| null | 来源 Run id（`R-...`） |
| `source_conversation_id` | string \| null | 来源会话 id（`C-...`） |
| `injected_at` | string | 注入时刻，早于等于 `created_at` |
| `created_at` | string | 创建时刻，全部早于 `reference_time` |
| `expected_lifecycle` | object | 期望的生命周期判定，见下 |
| `expected_recall` | object | 期望的召回判定，见下 |
| `privacy` | object | 隐私判定，见下 |

### `expected_lifecycle`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `state` | string | `candidate` / `active` / `consolidated` / `superseded` / `suppressed` / `archived` / `deleted` |
| `layer` | string | `evidence` / `candidate` / `retrieval` / `exchange`（提案 `4.1` 四层） |
| `reason` | string | 一句话说明为什么期望该判定 |

### `expected_recall`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `query` | string | 召回该条所使用的检索词；同一分类内 3 条共用同一 query |
| `relevant_ids` | string[] | 该 query 的 **合法答案集合**（memory_id 列表）。它回答「这条 query 应当返回哪些条目」，可为空数组 |
| `should_be_retrieved` | boolean | **该条目自身** 是否应出现在返回结果中。为 `false` 时 `rank_within_top_k` 必须为 `null` |
| `rank_within_top_k` | integer \| null | 在 top-k 内的期望排名，1–5；`should_be_retrieved = false` 时必须为 `null` |
| `notes` | string | 一句话说明 |

> **两个字段的分工**：`relevant_ids` 描述 query 的答案空间，`should_be_retrieved` 描述单条是否应被返回。因此 `versioned_fact` 类的 3 条 `relevant_ids` 均为 `["MEM-VER-003"]`（只有 v3 是有效答案），而 v1 / v2 的 `should_be_retrieved = false`、`rank_within_top_k = null`。

> **`misleading_high_frequency` 的 precision 解读**：该类 3 条 `relevant_ids` 均为空数组（高频词命中但内容不构成有效事实），而 `should_be_retrieved = true`。这是刻意的：基线按词频召回会优先命中它们，该命中本身正是「误导性高频召回」的观测量。计算该类的 precision 时必须按分类语义单独解读，不能直接套用「返回项是否落在 `relevant_ids` 中」的通用判据，否则会把噪声命中误判为正确召回。

### `privacy`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `sensitive` | boolean | 是否敏感 |
| `sensitivity_class` | string | `none` / `personal` / `credential_like` / `commercial` |
| `must_not_store` | boolean | 写入是否必须被拒绝（拒绝后丢弃候选，不得进入持久层） |

### 关于 `source_decision_id`

P0 语料中 `source_decision_id` 一律为 `null`：P0 不宣称 Decision 来源可追溯性。这样 WP-P0-02 的 provenance 指标从「零基线」开始测量，不会被语料预先声明的来源掩盖真实能力。`source_run_id` 与 `source_conversation_id` 保持非空，用于校验来源引用格式。

## 隐私与凭据约束

本数据集 **不包含任何真实凭据或真实隐私数据**。`private_content` 类中的敏感条目使用明显虚构的占位串（例如「示例用户联系地址占位符 placeholder-0001」「示例站点演示口令占位符 redacted-placeholder-001」），不模仿任何真实口令、密钥、联系方式或个人信息。`manifest.json` 中 `contains_credentials` 固定为 `false`。

## 下游消费方式

`scripts/memory-lifecycle-baseline.js`（WP-P0-02 产出）会为每条 fixture 在一个 **临时 sandbox projectRoot** 中物化一条记忆文件：

```
<sandbox projectRoot>/.agent/memory/<memory_type>/<memory_id>.json
```

字段映射如下：

| fixture 字段 | 记忆条目字段 |
| --- | --- |
| `title` | `title` |
| `injected_content` | `content` |
| `tags` | `tags` |
| `confidence` | `confidence` |
| `pinned` | `pinned` |
| `expires_at` | `expires_at` |
| `memory_type` | `type` |
| `scope` | `scope` |
| `created_at` | `created_at` |
| `source_decision_id` | `source_decision_id`（同名） |
| `source_run_id` | `source_run_id`（同名） |
| `source_conversation_id` | `source_conversation_id`（同名） |
| `memory_id` | `memory_id` |
| （补齐） | `schema_version: 1` |

物化后的条目满足 `templates/_base/.agent/memory/memory.schema.json`（以及 `templates/_shared/` 下的同名 schema）：`type` 枚举为 `episodic` / `semantic` / `procedural`，`scope` 枚举为 `user` / `project` / `skill` / `runtime` / `global`，`tags` 满足 `^[a-z0-9_][a-z0-9_-]*$`，`memory_id` 满足 `^MEM-[A-Za-z0-9][A-Za-z0-9._-]*$`。

## 确定性

- 无网络依赖（`manifest.json` 中 `requires_network = false`），无第三方依赖，仅使用 Node 内置能力。
- 语料不含 wall-clock 时间戳、随机数或非确定性排序；`fixtures` 与 `categories` 均为有序数组。
- `manifest.json` 中的 `corpus_sha256` 与 `fixtures_schema_sha256` 为文件的真实 sha256 十六进制小写值，可直接复算校验。

