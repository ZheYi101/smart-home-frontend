# Smart Home Frontend

智能家居课程设计的前端项目。Vue 3 组织户型、物品、设备与场景页面，SVG 提供二维户型编辑，Babylon.js 提供同源三维预览和设备选取。前端使用 TypeScript、Vite 和 Pinia。

## 当前阶段

当前交付第 11 周的需求分析和框架设计。需求、页面和接口约定可评审，应用实现安排在后续迭代。

| 文档 | 内容 |
| --- | --- |
| [前端框架与页面设计](docs/frontend-architecture.md) | 五个页面的线框、组件与状态划分、2D 和 3D 坐标映射、设备反馈与验收 |
| [共享需求规格](https://github.com/ZheYi101/smart-home-backend/blob/main/docs/requirements.md) | 课设 F1～F5、2D 和 3D、主用例、提高项及非功能指标 |
| [后端接口与分层](https://github.com/ZheYi101/smart-home-backend/blob/main/docs/backend-architecture.md) | FastAPI 接口、WebSocket 协议、版本与错误处理 |
| [团队协作方式](https://github.com/ZheYi101/smart-home-backend/blob/main/docs/team-workflow.md) | 搭建基础框架、分工迭代、交叉互评与联调 |
| [前端开发约定](AGENTS.md) | 课程 Git 规范和前端实现边界 |

## 演示主线

管理员在 2D 户型内画墙、布放沙发与灯具并保存。成员切换到 3D 选中同一盏灯，下发命令并在设备列表查看确认状态与历史，最后执行一键场景。

[后端仓库](https://github.com/ZheYi101/smart-home-backend)
