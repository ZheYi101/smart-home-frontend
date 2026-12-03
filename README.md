# Smart Home Frontend

智能家居课程设计的前端项目。Vue 3 组织户型、物品、设备与场景页面，SVG 提供二维户型编辑，Babylon.js 提供同源三维预览和设备选取。前端使用 TypeScript、Vite 和 Pinia。

## 当前阶段

已接入后端户型接口：二维画布支持画墙、画房间、从家具库布放、拖动、旋转和删除物品，整层布局按版本保存，刷新后从 SQLite 恢复。二维、分屏和 Babylon.js 三维视图共用同一份布局与选择。物品页支持列表、筛选、搜索、位置编辑和 JSON 导入导出；家具库页支持维护家具模板、物品属性元数据和设备能力；物品属性面板按模板元数据生成控件。设备页按能力元数据生成控制项，支持命令反馈、在线/离线模拟、状态历史和实时推送；户型页与三维视图复用同一设备控制面板，灯的开关和亮度会反映到二维标记和三维材质。编辑器新增墙/房间结构编辑、对齐辅助线、物品重叠提示、闭合墙体检测房间和撤销/重做。场景页提供回家、离家、睡眠卡片和自定义场景创建，可按设备与能力添加有序动作，查看逐步执行结果、配置场景、注入环境读数并跟踪活动温控会话，实时接收 `scene.run`、`env.updated` 与 `temperature.session`。账号按后续迭代接入。

## 本机启动

使用 Node.js 22.12+ 和 pnpm 10.16.1。后端默认监听 `127.0.0.1:8000`，先按后端 README 启动。在本仓库运行

```sh
pnpm install --frozen-lockfile
pnpm dev
```

也可执行 `sh start.sh`。浏览器打开 `http://127.0.0.1:5173`，从工作区切换二维、分屏或三维。需要指定不同后端时，将 `SMART_HOME_API_TARGET` 设为对应的本机地址。Vite 代理 `/api` 和 `/ws`。

运行 `pnpm build` 检查 TypeScript 并生成生产构建。部署需为前端路由提供回退，并为后端路径配置同源代理。

## 目录

- `src/app/` 与 `src/router/` 管理外壳和单应用路由。
- `src/pages/<名称>Page/` 组织页面与私有组件，公共组件在 `src/components/`。
- `src/stores/`、`src/types/` 与 `src/services/` 分别管理共享状态、数据结构和网络边界。
- `src/styles/` 提供全局 SCSS。页内和组件级样式与源码同目录。

| 文档 | 内容 |
| --- | --- |
| [前端文档索引](docs/README.md) | 供 AI 与组员查阅的页面设计、UI 风格和开发记录 |
| [后端仓库](https://github.com/ZheYi101/smart-home-backend) 的 `docs/README.md` | 共享需求、接口、数据库与协作方式 |
| [前端开发约定](AGENTS.md) | 课程 Git 规范和前端实现边界 |

## 演示主线

管理员在 2D 户型内画墙、布放沙发与灯具并保存。成员切换到 3D 选中同一盏灯，下发命令并在设备列表查看确认状态与历史，最后执行一键场景。

[后端仓库](https://github.com/ZheYi101/smart-home-backend)
