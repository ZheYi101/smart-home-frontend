# 2027 年 1 月 2 日 · 第三轮九条优化：吸力档位、清扫记录、多框划区与常用区域

## 背景

第三轮评审的九条改进（后端部分见后端仓库同日记录 `2027-01-02-robot-round3.md`：规划提速、多块划区、场景幂等、吸力档位、清扫记录、充电座跟家具）有几条要前端露面；前端自己还欠三件：地图标签把机器人写成「开 / 关」、扫过的地方没留痕迹、常用范围每次都要重框。这一轮把九条一次做完。

## 界面改了什么

- **机器人摘要不再写「开 / 关」**：`deviceSummary` 对机器人改说它正在做什么——「待机」「清扫中」「回充中」（与面板共用 `ROBOT_STATUS_TEXT`）+ 电量，俯视图标签与设备列表同一套词。
- **吸力档位**：面板操作区加三档 `<select>`（安静 / 标准 / 强力），显示跟着快照走（别处改档也同步），成员账号禁用，下发失败拨回原档；`stores/robots.command(deviceId, 'suction', null, level)`，任何状态（含清扫中）都能切。`RobotAction` 因此多了 `'suction'`：`robotActions` 把它报成 `hidden`（档位不走按钮规则），中文指令的动作表给了占位标签「调节吸力」。
- **最近清扫**：面板底部（操作行之后，记录再多也不把「开始清扫」挤出可视区）列表最多 8 条、内部滚动——时间（`今天 14:32` / `昨天 09:10` / `M 月 D 日 HH:MM`）、状态胶囊（完成 / 部分完成 / 已停止 / 中断）、范围、面积、时长，完整收尾消息放在行的 `title`。打开面板或换机器人拉一次；扫完转入回充 / 充电那一刻（后端此时写下记录）和整个任务转出进行态时 store 再各补拉一次；接口没部署或失败保持安静，显示「还没有清扫记录」。
- **「范围」「不可达」跟着整个任务**：回充与充电是收尾腿不是新任务，「范围」按 `taskActive` 显示，「不可达」按 `taskActive || unreachable`——任务因不可达收尾时保留点名，回待机才隐藏。
- **划区一次框多块**：每拖一次追加一块（`pendingZones`），划区模式保持、可以接着框；没拖出矩形、点在房间里算选房间，再点一次取消（`roomPicked`），待选房间多边形高亮；任务进行中的每块矩形都画。确认条按合并范围显示「客厅、划区 2 处 · 3×2.7 m、2×1.5 m」（`zonesLabel` / `scopeLabel` / `scopeZones`），开始只带非空键：`{roomIds, zones}`。[Plan3D](../../src/components/layout/Plan3D/Plan3D.vue) 向图层转发 `pendingZones` / `pendingRoomIds`，并把图层上抛的 `roomPicked` 接回首页。
- **常用区域**：确认条「存为常用」把当前整个范围——几块矩形加点选的房间，只有房间也能存——存进 `localStorage`（键 `smart-home.saved-zones.<账号|guest>.<楼层>`，上限 12 条，辅助函数在 [savedZones](../../src/utils/savedZones.ts)），默认名称就是范围说明；下次进划区模式点 chip 原样载入，× 删除；旧存储里没有房间字段按空处理，坏数据一律跳过，写失败静默放弃。
- **已扫覆盖图**：[robotCoverage](../../src/utils/robotCoverage.ts) 把轨迹栅格化——25 cm 格、格心距轨迹段 ≤14 cm 算盖住，原点取楼层房间顶点最小值；按轨迹数组引用 WeakMap 缓存，新数组与上次的前缀（点对象逐一相同）一致就接着算，否则全量重算。结果拼成一条淡绿 `<path>`（`robot-overhead__covered`）铺在轨迹下方，轨迹清空（任务收尾）后自然消失。

## 后端配套（详见后端仓库同日记录）

- `suction` 指令任何状态可切、档位影响速度与耗电；`GET /api/robots/{deviceId}/runs` 提供清扫记录；`scope.zones` 支持一次多块；场景 `start` 幂等，重复执行不会重扫。

## 验证

- 测试拆成三个文件：`tests/workspace.test.mjs` 之外新增 `tests/robot-overhead.test.mjs`（12 项：划区文案、常用区域存取、覆盖栅格化与增量缓存）与 `tests/robot-panel.test.mjs`（6 项：档位文案、记录时间与状态、吸力指令下发与补拉时机）；`package.json` 的 `test` 就是 `node --test`，靠默认发现规则跑 `tests/*.test.mjs`。
- `pnpm test` 共 114 项，`pnpm type-check`、`pnpm build` 通过。
