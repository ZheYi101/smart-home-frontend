# Smart Home Frontend

智能家居课程设计的前端项目。Vue 3 组织户型、物品、设备与场景页面，SVG 提供二维户型编辑，Babylon.js 提供同源三维预览和设备选取。前端使用 TypeScript、Vite 和 Pinia。

## 当前阶段

已搭建 Vue 路由、Pinia 与 SCSS 组件外壳。只读示例户型用于验证二维、分屏与三维共用布局。前端通过 `/api/health` 检查后端和 SQLite。户型编辑、账号、设备控制和场景按后续迭代接入。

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
| [前端框架与页面设计](docs/frontend-architecture.md) | 五个页面的线框、组件与状态划分、2D 和 3D 坐标映射、设备反馈与验收 |
| [共享需求规格](https://github.com/ZheYi101/smart-home-backend/blob/main/docs/requirements.md) | 课设 F1～F5、2D 和 3D、主用例、提高项及非功能指标 |
| [后端接口与分层](https://github.com/ZheYi101/smart-home-backend/blob/main/docs/backend-architecture.md) | FastAPI 接口、WebSocket 协议、版本与错误处理 |
| [团队协作方式](https://github.com/ZheYi101/smart-home-backend/blob/main/docs/team-workflow.md) | 搭建基础框架、分工迭代、交叉互评与联调 |
| [前端开发约定](AGENTS.md) | 课程 Git 规范和前端实现边界 |

## 演示主线

管理员在 2D 户型内画墙、布放沙发与灯具并保存。成员切换到 3D 选中同一盏灯，下发命令并在设备列表查看确认状态与历史，最后执行一键场景。

[后端仓库](https://github.com/ZheYi101/smart-home-backend)
