# 发布状态与路线图

> 本页承载版本、发布和路线图这些随时间变化的信息；README 只介绍项目本身，并链接到这里。

## 当前发布

- **v1.16.1**（2026-12-23）：兼容维护版本，自 v1.16.0 以来的变更见 [CHANGELOG.md](../CHANGELOG.md)。
- npm：`cortex-agent@1.16.1`，`latest`；`gitHead` 为 `5577b5b66611514d28c17329a6340d3dfd7f4650`，tarball shasum 为 `f43e04bbb44cef7dcfabee05d51aed502fa89d69`，含 provenance attestation。
- [GitHub Release v1.16.1](https://github.com/Kucell/cortex-agent/releases/tag/v1.16.1) · tag `v1.16.1` · [发布 workflow run](https://github.com/Kucell/cortex-agent/actions/runs/51281117766)
- `v1.16.1` 不新增公开 L3/执行权限；`dispatch execute`、`dispatch <task-id>`、`daemon` 和 `trigger` 仍是 Phase 0 占位入口。

发布流程、gate 与失败重试见 [docs/releasing.md](releasing.md)。当前发布的授权记录是治理仓中的 `D-release-1.16.1-20261223-main-5577b5b6` 与 `WP-release-1.16.1-20261223-main-5577b5b6`。

## 路线图

- [治理仓 Roadmap 索引](https://github.com/Kucell/cortex-agent-agent/blob/main/plans/roadmap/README.md)
- [v1.16.1 已发布版本卡](https://github.com/Kucell/cortex-agent-agent/blob/main/plans/roadmap/versions/v1.16.1.md)
- [v1.17.0 版本卡](https://github.com/Kucell/cortex-agent-agent/blob/main/plans/roadmap/versions/v1.17.0.md) 仍为 `DESIGN_ONLY / G0_NOT_RUN`；真实 Host、AUTH 和 L3 E2E 验收尚未通过。
- 架构与停机恢复设计见 [continuous-development.md](architecture/continuous-development.md)，验收矩阵见 [continuous-development.md](validation/continuous-development.md)。
