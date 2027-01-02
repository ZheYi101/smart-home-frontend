# 前端 AI 文档索引

`docs/` 存放 AI 生成或维护的项目文档，供后续 AI 和组员查阅。从这里进入对应主题，再按需查看源代码和记录。

## 长期维护 `reference/`

每个主题维护一份当前文档。页面结构、交互规则或视觉风格变化时，直接更新对应文件。涉及尚未实现的行为时，在相关章节标注当前状态。

- [前端架构、页面与交互](reference/frontend-architecture.md)
- [UI 风格](reference/ui-style.md)

## 持续记录 `records/`

按日期记录实际发生的变更、决策原因、验证结果和待办，最近的条目放在最上面。有源码、验证证据或 PR 时附链接。影响长期规则的决策同时更新对应的 `reference/` 文档，并从记录链接过去。

- [审查后的修复：机器人前端与非机器人文件里的集成点](records/2027-01-02-review-fixes.md)
- [第三轮九条优化：吸力档位、清扫记录、多框划区与常用区域](records/2027-01-02-robot-round3.md)
- [点机器人开面板、扫完回座、机器人动作进场景](records/2027-01-02-robot-return-and-scenes.md)
- [首页俯视图上的机器人图层与划区清扫](records/2027-01-02-robot-overhead-layer.md)
- [机器人面板面积 / 时长 / 预计剩余与中文指令控制](records/2027-01-02-robot-panel-and-voice.md)
- [E2 机器人前端打磨与按房间清扫](records/2027-01-01-robot-polish.md)
- [F1～F5 复测与 E1 房间环境联动](records/2026-12-30-room-automation.md)
- [E2 覆盖清扫与 E1 复查](records/2026-12-30-robot-cleaning.md)
- [三维设备就地控制、手机绘图与弹窗取消验收](records/2026-12-30-mobile-3d.md)
- [独立账号、拍照画房和楼层归档验收](records/2026-12-15-accounts-and-photo.md)
- [全景首页、多楼层与画图验收](records/2026-12-14-panorama.md)
- [双页冲突、控制与重连验收](records/2026-12-14-acceptance.md)
- [开发与联调记录](records/development-log.md)

启动方式见[项目 README](../README.md)，开发约定见 [AGENTS.md](../AGENTS.md)。共享需求与接口见[后端仓库](https://github.com/ZheYi101/smart-home-backend)的 `docs/README.md`。
