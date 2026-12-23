---
title: "指令文件预算"
description: '根 AGENTS.md（以及 CLAUDE.md / GEMINI.md）是每个会话都会加载的路由文件。保持 24 KiB 以内；实现记录、踩坑与历史写进 docs/ 或 .agent/，从路由用链接指过去即可。'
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

# 指令文件预算 —— 根 AGENTS.md 是路由器，不是日志

> **核心规则**：根 `AGENTS.md` 是每个 agent 会话都会加载的路由文件，必须保持在
> **24 KiB** 以内；**不要**让实现记录、踩坑和历史在这里无限增长。细节写进被链接的
> 文档，路由里只留一句检索指引。

## 为什么需要门禁

- Codex、Claude、DSH 等宿主每个会话都会把根 `AGENTS.md`（以及 `CLAUDE.md` /
  `GEMINI.md`）加载进 prompt。它是 prompt 地板的一部分：不管这次任务做什么，
  每个字节都会被重新发送。
- 一个只增不减的「实现记录」小节可以无限膨胀 —— 有项目从约 3 KB 长到约 180 KB。
  宿主会对超长的指令文件做截断：尾部悄悄看不见，而头部仍在每次请求里消耗 token。
- 这种退化是静默的：它读起来像文档，测试也不会报错。要量的是字节数，不是意图。

## 预算

| 文件 | 预算 |
|---|---|
| 根 `AGENTS.md` | ≤ 24 KiB（24,576 字节，按 LF 归一化计） |
| 根 `CLAUDE.md` / `GEMINI.md` | 同样 24 KiB |
| `templates/**` 下分发的指令文件 | 同样 24 KiB（由框架 CI 检查） |

`cortex-agent doctor` 会打印 **指令文件预算** 一节；项目根指令文件超预算时给出警告。
`cortex-agent doctor --json` 用
`instruction_budget { limit_bytes, files[], over_budget }` 暴露同样的信息。
警告只是建议；项目也可以把它变成硬 CI 门禁（一个字节数检查），框架自身就是这样做的。

## 什么内容放哪里

| 内容 | 位置 |
|---|---|
| 加载顺序、规则入口、硬约束 | 根 `AGENTS.md`（有上限） |
| 实现记录、踩坑、历史决策 | `docs/<topic>.md`（纳入版本控制） |
| 跨会话记忆 / 交接 / 运行状态 | `.agent/memory/`、`.agent/runtime-continuity/` |
| 长篇参考资料 | `.agent/references/` 或 `docs/` |

路由里只留一小段入口，链接即可。示例：

```markdown
## 产品实现记录

完整记录：[docs/development/implementation-log.md](docs/development/implementation-log.md)。
先 `rg -n "关键词" docs/development/implementation-log.md` 定位，再按行区间读取。
新增记录追加到该文档，不要写回本文件。
```

## 已经超过预算怎么办

1. 把长内容原样搬进一个 `docs/` 文档，不要丢历史。
2. 在路由里用链接和一句检索指引替换掉它们。
3. 重新量一次；如果项目可能回退，加一个 CI 字节数检查。
4. 预算只能通过一次经过评审的常量修改来调整
   （`lib/instruction-budget.js` 的 `DEFAULT_INSTRUCTION_BUDGET_BYTES`），
   不能靠继续往里加内容绕过。

## 反模式

- 往 `AGENTS.md` 追加「实现记录」条目。
- 拆分后又被后续 merge / snapshot 把旧正文带回来 —— 用 CI 字节检查兜底。
- 把另一个 agent 的长指令档案复制进路由文件。
