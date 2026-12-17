# 蓉城卡丁车（Chengdu Kart）实施计划

> 本文档面向执行 Agent 编写，已包含经用户确认的全部产品决策、架构边界、精确接入点、物理公式、美术规格、防坑红线与验证标准，可直接按阶段落地实施。

---

## 1. 产品目标与已锁定决策

### 1.1 硬性红线
1. **严禁新建地图或建筑**：必须作为「实景直驱舞台（Live-World Arcade Stage）」直接运行在现有 `BoutiqueDioramaStage` 的 332m × 332m 成都九宫格微缩沙盘上。仅在开赛时临时挂载赛事物件（起跑拱门、弯道发光导向护栏、红白路肩、路面加速带、3 辆卡丁车与特效），退出时 100% 销毁并恢复原社区状态。
2. **禁止直棱直角简陋模型**：卡丁车体必须采用带圆角倒角的流线几何（`ExtrudeGeometry` bevel、`LatheGeometry`、`TubeGeometry` + 程序化赛车拉花贴图），VRM 车手真实坐姿握方向盘并随过弯压弯。
3. **流畅度保障**：开赛时隔离隐藏 20 位 AI 居民、远端玩家、环境人车流（`life.group`）、场地信标与玩家默认化身，共享几何/材质资源，确保普通核显稳定 60fps。
4. **验证与精简规范（必须遵守 `AGENTS.md` 与 `ponytail`）**：
   - **严禁新增、维护或运行单元测试（vitest / UT）**；
   - 不保留死代码、无用配置或历史兼容垫片；
   - 交付只需保证 `npm run typecheck` 与 `npm run build` 零错误通过。

### 1.2 用户已确认范围（Q1–Q9 全收敛）
| 维度 | 最终决策 |
| --- | --- |
| **赛道与圈数** | **仅保留 1 条最长赛道**：复用社区全部 4 条 312m 主干道与 `±156m` 红墙花坛外环的 **2,046.5m「蓉城大风车全城赛道」**，**单局仅 1 圈**（~55–65 秒紧凑极速冲刺）。 |
| **赛制模式** | **纯极速竞速赛**（无道具箱/无攻击道具，专注漂移连喷、走线与氮气策略）。 |
| **同场编制** | **3 车同场**：玩家 + **2 位社区 VRM AI 街坊车手**（1 位稳健切弯手 + 1 位激进领跑「蓉城漂移王」，带克制防断层橡皮筋、绝不作弊反超）。 |
| **物理与手感** | **马里奥赛车 8 + 跑跑卡丁车融合模型**：起漂小跳（Hop）+ 航向/轨迹解耦反打控弯（Slip Angle）+ **蓝/橙/紫三档小喷（Mini-Turbo）** + **断位拉车头衔接喷** + 漂移攒满 **2 管手动大氮气（N2O）** + 起跑完美喷 + 尾流加速 + 路面加速带。 |
| **键位操作** | `WASD` 与 `↑↓←→` 同时生效（含可选「自动油门」开关）；`Shift` 或 `Space` 起漂/松手出小喷；`Ctrl` / `E` / `F` 放大氮气；`C` 切近/远追尾视角；`R` 手动复位；`P` / `Esc` 暂停。 |
| **车辆与车手** | **3 款流线精雕整车**（均衡型「烟火赤焰」/ 漂移型「青竹疾风」/ 极速型「锦官雷霆」，无繁琐改装配件）+ 复用现有缓存 VRM 模型坐姿驾驶（规避 VRM0 倒立坑）。 |
| **碰撞与宽容** | 弹性擦墙（按切线顺滑滑出+轻微掉速，绝不死停卡墙）；压路肩/人行道轻颠簸减速；逆行提示；卡滞 > 1.5s 自动平滑拉回赛道中心线。 |
| **音效与天色** | 零外部音频文件的纯 Web Audio 轻量合成音效（引擎转速、漂移胎噪、三档蓄力提示音、氮气爆燃、3-2-1-GO 倒计时），带右上角一键静音；复用 `parkourAssets.ts` 导出的 `createVividSkyDome`（支持跟随社区 / 蔚蓝晴空 / 橘紫黄昏 / 赛博夜景）。 |
| **社区接入** | 新增 `kart` 场馆（B5 北大街东侧发车点 + 小地图一键直达），复用到现有 `arcade_scores` Top 10 榜与「烟火零花钱」权威结算，破纪录/夺冠回流社区高光记忆。 |

---

## 2. 文件变更全景图

### 2.1 新增文件（5 个）
1. `frontend/src/diorama/kartPhysics.ts`
   纯 TypeScript 物理与赛道数学模块（**不导入 `three`**）：大风车赛道样条/折线圆角解析、卡丁车运动学漂移物理、三档小喷、断位拉车头、2 管氮气、起跑喷、尾流、弹性擦墙/车车碰撞、2 位 AI 车手控制器、3 款车辆参数表。
2. `frontend/src/diorama/kartAssets.ts`
   共享 3D 资产工厂（继承 `ThreeResourcePool`）：3 款流线倒角卡丁车装配器（含独立转向的前轮、滚转四轮、立体方向盘、双排气管与发光尾焰）、临时赛事家具（起跑/终点拱门、弯道发光导向护栏、红白弯道赛用路肩、路面发光加速带）、双后轮动态胎印池与蓝/橙/紫火花+胎烟粒子池。直接复用 `parkourAssets.ts` 的 `createVividSkyDome`。
3. `frontend/src/diorama/kartAudio.ts`
   纯 Web Audio API 零素材轻量音效合成器（引擎、漂移胎噪、三档升档和弦、氮气爆燃、加速带、起跑倒计时、冲线欢呼），支持静音切换与完整释放。
4. `frontend/src/diorama/KartController.ts`
   实景直驱舞台主控制器：管理发车 3-2-1 倒计时、驱动 3 辆卡丁车 + 3 位坐姿 VRM 车手、动态追尾相机（近/远双视角 + 过弯侧倾 + 加速拉宽 FOV）、胎印/火花/尾焰刷新、键盘控制、HUD 快照节流推送与退出彻底清理。
5. `frontend/src/components/arcade/KartArcadeOverlay.tsx`
   透明毛玻璃赛前发车选车面板 + 局内低遮挡竞速 HUD（名次、圈速、进度条、大风车 SVG 实时雷达、速度表、双管氮气槽、三档漂移蓄力指示、事件 Callout）+ 完赛领奖台结算与社区 Top 10 最快圈速榜。

### 2.2 修改文件（7 个）
1. `packages/shared/src/arcade.ts`
   - `ArcadeVenueId`、`ArcadeGameId` 新增 `'kart'`；
   - `ARCADE_VENUES` 新增 `kart` 场馆条目。
2. `backend/src/routes/arcade.ts`
   - `GET /api/arcade/leaderboard` 白名单加入 `'kart'`；
   - `POST /api/arcade/submit` 新增 `venue.gameId === 'kart'` 的权威结算逻辑（`modeKey === 'pinwheel_1lap'`）、反编码时间分数校验、按名次与用时发放烟火零花钱、高光记忆与播报规则。
3. `backend/src/residentEngine/arcade.ts`
   - `isTownWide` 判断加入 `venue.gameId === 'kart'`，让全社区街坊能偶遇并记住玩家飙车高光。
4. `frontend/src/engine/vrmFigure.ts`
   - 导出 `VrmKartPose` 接口与 `VrmFigure.prototype.updateKart(dt, pose)` 坐姿驾驶方法（双手握方向盘、身体向弯心压弯、头部微偏看弯道、冲线挥手）。
5. `frontend/src/diorama/BoutiqueDioramaStage.ts`
   - 接入 `kart` 实景直驱舞台生命周期（挂载/隔离/卸载/恢复、每帧 `tick` 更新、鼠标键盘输入让渡、控制代理方法）。
6. `frontend/src/App.tsx`
   - 在娱乐场馆渲染分支增加 `activeArcadeVenue === 'kart'`，挂载 `<KartArcadeOverlay />`。
7. `frontend/src/components/Minimap.tsx`
   - 在 `quickSpots` 与 `spotVenueMap` 中加入「卡丁车」一键直达。

---

## 3. 详细模块设计规范

### 3.1 共享场馆定义（`packages/shared/src/arcade.ts`）
```ts
export type ArcadeVenueId =
  | 'basketball'
  | 'fishing'
  | 'rhythm_plaza'
  | 'rhythm_concert'
  | 'cinema'
  | 'parkour'
  | 'drone'
  | 'kart';

export type ArcadeGameId =
  | 'basketball'
  | 'fishing'
  | 'rhythm'
  | 'cinema'
  | 'parkour'
  | 'drone'
  | 'kart';
```
`ARCADE_VENUES` 新增条目（坐标放在 B5 北大街东侧 `wx: 20, wz: -43.5`，与 `parkour` 的 `(0, -43.5)` 错开 20m，防止 3D 地标光柱重叠）：
```ts
{
  id: 'kart',
  gameId: 'kart',
  name: 'B5 北大街 · 蓉城卡丁车发车区',
  shortName: '蓉城卡丁车',
  icon: '🏎️',
  accentHex: '#f59e0b',
  actionLabel: '蓉城卡丁车 · 全城大风车极速赛',
  statusText: '正在社区主干道飙卡丁车',
  wx: 20,
  wz: -43.5,
  triggerRadiusM: 8.5,
  landmarkId: 'lm_plaza_center',
  available: true,
}
```

### 3.2 后端权威结算与零迁移时间榜（`backend/src/routes/arcade.ts`）
现有 `backend/src/db/arcadeCinema.ts` 的 `getArcadeLeaderboard` 与 `getArcadePersonalBest` 严格按 `score DESC` / `MAX(score)` 排序。**无需修改 SQLite 表结构**，采用时间反编码分数：

- **编码公式**：
  ```ts
  export const KART_SCORE_BASE_MS = 600_000; // 10 分钟基线
  // 客户端提交 score = Math.max(100, KART_SCORE_BASE_MS - finishTimeMs)
  // 例如 58.42s (58420ms) -> score = 541_580；65.10s (65100ms) -> score = 534_900
  // 用时越短，score 严格越大！
  ```
- **服务端防作弊校验**：
  - `modeKey` 必须为 `'pinwheel_1lap'`；
  - 单圈 2,046.5m，物理理论极速 ~165 km/h（45.8 m/s），含弯道与起跑加速，最短合理完赛用时下界 `38s`（`38_000ms`），因此服务端将 `score` 钳制在 `[100, 600_000 - 38_000]`（即 `<= 562_000`），同时校验 `durationSec >= 38`；
  - `streak` 字段传递排名编码：`3 = 第 1 名`，`2 = 第 2 名`，`1 = 第 3 名`（复用已有 `0..30` 整数校验，零改动接口签名）；
  - 推算完赛毫秒数：`finishMs = Math.max(38_000, 600_000 - score)`；
- **烟火零花钱权威计算**：
  - 第 1 名（`streak >= 3`）：`42` 基础 + 速通加奖（`finishMs <= 56_000` 加 `18`，`<= 65_000` 加 `10`，否则 `0`），封顶 `68`；
  - 第 2 名（`streak === 2`）：`26`；
  - 第 3 名（`streak <= 1`）：`15`。
- **新纪录与社区高光**：
  - `minRecordScore`：`venue.gameId === 'kart' ? 450_000 : ...`（即 2 分 30 秒内完赛即具备破榜资格）；
  - `shouldBroadcast`：`isNewRecord || Boolean(wonRival)`（夺冠时前端传 `wonRival: '蓉城漂移王'`）；
  - `shouldRemember`：`shouldBroadcast || durationSec >= 38`；
  - `backend/src/residentEngine/arcade.ts` 中 `const isTownWide = venue.gameId === 'parkour' || venue.gameId === 'drone' || venue.gameId === 'kart';`。

---

### 3.3 赛道几何与现有路网校验（`frontend/src/diorama/kartPhysics.ts`）

#### 3.3.1 2,046.5m 大风车闭环（零新建道路）
直接复用与 `ParkourController.ts` 完全相同的 12 顶点全城闭环路点，将圆角过渡半径从跑酷的 `6.5m` 提升为适合卡丁车高速外-内-外漂移切弯的 **`CORNER_R = 10.5m`**：
```ts
export const KART_ROAD_Y = 0.06;
export const KART_CORNER_R = 10.5;
export const KART_ASPHALT_HALF_W = 5.6; // 纯沥青抓地半宽（总宽 11.2m）
export const KART_WALL_HALF_W = 6.45;   // 赛用弹性护栏硬边界半宽（总宽 12.9m）
```
**几何安全余量验证**：
- 现有 4×4 路网位于 `x ∈ {-156, -52, 52, 156}` 与 `z ∈ {-156, -52, 52, 156}`，沥青路宽 12m（`±6.0m`），外围红墙花坛在 `±164m`（距道路中心 `8.0m`），内侧建筑碰撞盒距道路中心均 `>= 7.5m`。
- 在 `CORNER_R = 10.5m` 时，内弯圆弧距路口中心最近偏移为 `10.5 * (1 - 1/√2) ≈ 3.07m`，车体边缘完全落在 12m 路口沥青与路肩切角区，**零穿模、零撞楼、零越界红墙**。

**12 个顺次顶点（同 `ParkourController.ts:64-77`）**：
1. `(-156, -52)` 北大街 · 万象汇 / IMAX 影城（向东 312m）
2. `(156, -52)` 东外环 · 音乐厅花坛绿道（向北 104m）
3. `(156, -156)` 北外环 · 川西红墙花坛（向西 104m）
4. `(52, -156)` 东大街 · 音乐厅 / 滨水公园（向南 312m）
5. `(52, 156)` 南外环 · 滨水湖畔花墙（向东 104m）
6. `(156, 156)` 东外环 · 烟火老街绿道（向北 104m）
7. `(156, 52)` 南大街 · 梧桐公寓 / 南巷洋房（向西 312m）
8. `(-156, 52)` 西外环 · 书香红墙绿道（向南 104m）
9. `(-156, 156)` 南外环 · 南巷花园大道（向东 104m）
10. `(-52, 156)` 西大街 · 老火锅街 / 梧桐社区（向北 312m）
11. `(-52, -156)` 北外环 · 银杏林荫红墙（向西 104m）
12. `(-156, -156)` 西外环 · 梧桐西墙花道（向南 104m 回节点 1）

#### 3.3.2 起跑格与加速带布局
- **起跑/终点线弧长**：设在第一段北大街直道 **`START_S = 110m`** 处（约 `x = -35.5, z = -52`，面朝 `+X` 正东方向），前方是 190m 笔直繁华的万象汇/IMAX 大直道，开场视觉极具冲击力！
- **发车 3 车错位格（F1 Grid）**：
  - AI-2「蓉城漂移王」：`s = START_S - 2.5m`, `lateralD = -2.4m`（前排左）
  - AI-1「稳健切弯手」：`s = START_S - 5.2m`, `lateralD = +2.4m`（中排右）
  - 玩家车手：`s = START_S - 8.2m`, `lateralD = 0.0m`（后排居中，开局即可凭借起跑完美喷 + 尾流直接从两车之间穿插超车！）
- **路面发光加速带（10 块，宽 3.0m × 长 5.2m）**：
  - 分布在 4 条 312m 主干道的中段与弯后出弯直道，以及 2 条外环直道上，横向偏移交错在 `0`、`-2.5m`、`+2.5m`（鼓励切弯出弯走黄金线），踩上触发 `+7.5 m/s` 持续 `0.85s` 加速（同块加速带单车 `1.0s` 冷却防重复触发）。
- **单圈防切弯检查点**：
  - 将闭环按 12 段直道设 12 个顺序里程碑（从 `START_S` 起循环计数 `progressS ∈ [0, totalLength)`）。
  - 只有 `passedCheckpoints === 12` 且累计正向进度 `progressS >= totalLength` 时判定冲线完赛，彻底杜绝倒车过线刷榜。

---

### 3.4 经典卡丁车街机物理模型（`frontend/src/diorama/kartPhysics.ts`）

采用固定子步积分（每帧将 `dt` 限幅 `<= 0.05s`，内部以 `SUBSTEP = 1 / 120` 步进，确保 60Hz/120Hz/144Hz 显示器物理手感完全一致）。

#### 3.4.1 三款整车微调参数（零改装、立选即开）
| ID | 名称 | 定位 | 极速 `maxSpeed` (m/s / km/h) | 加速 `accel` (m/s²) | 漂移转向倍率 `driftTurnMul` | 蓄力速率 `chargeRate` | 氮气时长 `nitroDur` | 主涂装配色 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `crimson` | **烟火赤焰** | 全能均衡（推荐） | `33.0` (119) | `21.5` | `1.00` | `1.00` | `2.60s` | 熔岩红 `#e11d48` + 曜石黑 + 琥珀金条纹 |
| `bamboo` | **青竹疾风** | 漂移灵活 / 蓄力极快 | `32.0` (115) | `23.0` | `1.12` | `1.18` | `2.50s` | 翠竹青 `#0d9488` + 珠光白 + 荧光青条纹 |
| `thunder` | **锦官雷霆** | 极速直道 / 氮气持久 | `34.6` (125) | `19.8` | `0.94` | `0.94` | `2.95s` | 电光蓝 `#2563eb` + 银灰 + 亮黄条纹 |

> 说明：极速展示为自然飙车基准速度；触发紫火小喷可达 ~152 km/h，引爆大氮气可达 ~166 km/h，速度感极强且在 12m 宽街道上仍清晰可控。

#### 3.4.2 核心物理公式与状态机
每辆卡丁车维护状态 `KartRacerState`：
```ts
export type DriftTier = 0 | 1 | 2 | 3; // 0=无, 1=蓝火MT, 2=橙火SMT, 3=紫火UMT

export interface KartRacerState {
  id: string;
  name: string;
  isPlayer: boolean;
  presetId: KartPresetId;
  driverId: VrmKartDriverId;

  // 世界坐标与速度（2D 平面 + 起漂腾空高度）
  x: number;
  z: number;
  hopY: number;
  hopTimer: number;         // 0.14s 弹性起漂小跳
  speed: number;            // 沿 moveYaw 的前向速度 (m/s)，倒车为负
  moveYaw: number;          // 实际速度矢量方向 (rad, 0 = +Z, Math.atan2(dx, dz))
  slipAngle: number;        // 车头相对行进方向的横滑偏角 (rad)
  steerVisual: number;      // 平滑后的前轮/方向盘转角 [-1, 1]
  wheelSpin: number;        // 四轮累计滚动弧度

  // 漂移与蓄力状态
  drifting: boolean;
  driftDir: -1 | 0 | 1;     // -1 左漂, +1 右漂（左转对应 +yaw 需按右手系验证符号！）
  driftCharge: number;      // 蓄力时间等效值
  driftTier: DriftTier;
  postDriftWindow: number;  // 0.32s 断位拉车头判定窗
  lastDriftDir: -1 | 0 | 1;
  counterSnapUsed: boolean;

  // 各类加速与氮气
  miniTurboTimer: number;
  miniTurboBonus: number;
  nitroCharges: number;     // 0 | 1 | 2 管大氮气
  nitroGauge: number;       // 0..100 当前充能进度
  nitroTimer: number;
  padBoostTimer: number;
  draftTimer: number;       // 尾流累积计时
  draftBoostTimer: number;
  rocketReady: number;      // 倒计时油门蓄力质量
  spinoutPenalty: number;   // 过早死踩油门的轻度打滑 (0.3s)

  // 赛道进度与状态
  segIndex: number;
  trackS: number;           // 闭环绝对弧长 [0, totalLength)
  progressS: number;        // 从 START_S 算起的累计正向进度 [0, totalLength]
  lateralD: number;         // 相对赛道中心线右法向偏移 (m)
  passedCheckpoint: number; // 0..12
  wrongWayTimer: number;
  stuckTimer: number;
  onCurb: boolean;
  finished: boolean;
  finishTimeMs: number;
  place: 1 | 2 | 3;
}
```

> **坐标系符号铁律（执行 Agent 务必统一）**：
> Three.js 为右手系，`+Y` 朝上。设朝向角 `yaw` 满足前向单位向量 `fwd = (Math.sin(yaw), 0, Math.cos(yaw))`，右向单位向量 `right = (-Math.cos(yaw), 0, Math.sin(yaw))`（或核对 `cross(fwd, up)`：`fwd × (0,1,0) = (-cos, 0, sin)` 指向右侧！）。
> - 因此：**左转（A/←，steer = -1）使 `yaw` 增大（`+Δyaw`）**；**右转（D/→，steer = +1）使 `yaw` 减小（`-Δyaw`）**！
> - 务必在 `kartPhysics.ts` 顶部写一个 5 行注释把 `fwd / right / turnSign` 定义锁死，所有转向、漂移偏角、护栏法向、AI 转向全部共用同一组 `fwdOf(yaw)` / `rightOf(yaw)` 辅助函数，绝不混用正负号！

**逐项物理规则**：
1. **油门与阻力**：
   - 目标极速 `capSpeed = baseCap + activeBoostBonus`：
     - 小喷叠加：`MT +4.5` / `SMT +6.8` / `UMT +9.2` m/s（分别持续 `0.65s` / `1.05s` / `1.55s`）；
     - 断位拉车头额外顺势喷：`+2.2 m/s`（`0.35s`）；
     - 大氮气（N2O）：`+10.5 m/s`（按车型持续 `2.50–2.95s`）；
     - 加速带：`+7.5 m/s`（`0.85s`）；
     - 尾流加速：`+4.2 m/s`（`1.40s`）；
     - 多种加速同时激活时取 `Math.max(miniTurbo, nitro, pad) + 0.35 * 次级叠加`，上限不超过 `47.5 m/s`（171 km/h），防止超速穿弯。
   - 按油门时：`speed += accel * (1 - 0.55 * (speed / capSpeed)) * dt`（若加速态激活，额外赋予 `28 m/s²` 推背感拉升至 `capSpeed`）。
   - 路肩减速：`onCurb`（`|lateralD| > 5.6m`）时 `capSpeed *= 0.88`，给相机和车身叠加 `Math.sin(elapsed * 45) * 0.025m` 轻度颠簸。
   - 松油门滑行阻力 `7.5 m/s²`；刹车减速 `28 m/s²`，最低倒车速度 `-9 m/s`。
2. **非漂移抓地转向**：
   - `turnRate = (2.15 - 0.55 * clamp01(speed / 36)) * speedFactor`（极低速时按 `speed / 6` 衰减避免原地陀螺）。
   - `moveYaw -= steerInput * turnRate * dt`（按上述右手系 `steer=+1` 右转减 `yaw`）。
   - `slipAngle` 以 `exp(-12 * dt)` 平滑归零。
3. **起漂小跳（Hop）与漂移状态**：
   - 当 `!drifting && hopTimer <= 0 && driftPressed && speed >= 12`：触发 `hopTimer = 0.14s`。
   - `hopTimer` 期间视觉高度 `hopY = Math.sin((1 - hopTimer / 0.14) * Math.PI) * 0.34`。
   - `hopTimer` 结束且仍按住漂移键时：若 `Math.abs(steerInput) > 0.12`，锁定 `driftDir = steerInput > 0 ? 1 : -1`（`+1` 右漂，`-1` 左漂），进入 `drifting = true`！
   - 漂移中每帧更新：
     - 内切系数 `inward = steerInput * driftDir`（`+1` 同向打满切内弯，`0` 松手自然滑，`-1` 反向打满拉宽外线）；
     - **反打控弯角速度**：`driftTurnRate = (1.28 * preset.driftTurnMul) * (0.92 + 0.56 * inward)`（范围约为基础值的 `0.36x ~ 1.48x`，反打绝不会倒转甩飞，完美还原跑跑/马车 8 控弧手感！）；
     - `moveYaw -= driftDir * driftTurnRate * dt`；
     - **车头横滑角**：目标 `targetSlip = -driftDir * (0.34 + 0.12 * Math.max(0, inward))`（视觉车头朝弯心多偏 19°~26°），平滑插值到 `slipAngle`；
     - 漂移速度维持：轻微侧滑损耗 `speed *= (1 - 0.08 * dt)`，不会掉成龟速；
     - **三档蓄力**：`driftCharge += dt * (0.78 + 0.52 * Math.max(0, inward)) * preset.chargeRate`；
       - `>= 0.75` → Tier 1（蓝火 MT）
       - `>= 1.55` → Tier 2（橙火 SMT）
       - `>= 2.55` → Tier 3（紫火 UMT）
     - **氮气槽同步积攒**：当 `nitroCharges < 2`，`nitroGauge += dt * (26 + 15 * Math.max(0, inward))`；满 `100` 则 `nitroCharges++`、`nitroGauge -= 100`（满 2 管停涨）。
   - **松开漂移键（或车速掉下 `9 m/s`）**：
     - 退出漂移；若 `driftTier >= 1`，立即释放对应档位小喷，并开启 `postDriftWindow = 0.32s`、`lastDriftDir = driftDir`、`counterSnapUsed = false`！
4. **断位拉车头 + 衔接喷（KartRider Counter-Snap）**：
   - 当 `postDriftWindow > 0 && !counterSnapUsed && steerInput * lastDriftDir < -0.35`：
     - 标记 `counterSnapUsed = true`，`slipAngle *= 0.25` 瞬间利落拉正车头；
     - 在当前小喷基础上叠加 `+2.2 m/s` / `0.35s`，并派发事件 `counter_snap`（HUD 闪现「断位拉车头！」+ 音效点缀）。
5. **手动大氮气（N2O）**：
   - 按下 `Ctrl / E / F` 且 `nitroCharges > 0 && nitroTimer <= 0.15`：消耗 1 管，启动 `nitroTimer = preset.nitroDur`，触发高能爆燃音效、双尾焰、FOV 拉宽与镜头轻震。
6. **起跑完美喷（Rocket Start）**：
   - 3-2-1 倒计时总长 `2.7s`（每数字 `0.9s`）。在倒计时剩余 `1.0s .. 0.0s` 内按油门累积 `rocketReady`，若超过 `0.45s` 且未在 `> 1.5s` 就全程死按，发车瞬间触发 **完美起跑喷**（`+8.0 m/s` 持续 `1.1s`）。
7. **尾流加速（Slipstream）**：
   - 每帧检测是否在任一前车后方 `3.5m .. 18m`、横向偏差 `< 2.1m` 且车速 `>= 20 m/s`：累计 `draftTimer` 满 `1.1s` 触发 `+4.2 m/s` 尾流冲刺 `1.4s`（带白色气流线视觉提示）。
8. **弹性擦墙与自动防卡死**：
   - 每帧将 `(x, z)` 投影到当前段及前后各 2 段（处理跨段与弯角），得到 `(segIndex, trackS, lateralD, tx, tz, rx, rz)`；
   - 当 `|lateralD| > KART_WALL_HALF_W`（`6.45m`）：
     - 位置拉回 `lateralD = sign * KART_WALL_HALF_W`；
     - 速度矢量只保留沿赛道切线向前的分量并衰减 `× 0.86`（最低留 `8 m/s` 防死停），且把 `moveYaw` 朝赛道切线方向回弹修正 `35%`，若处于漂移态且猛撞外墙才安全中断漂移，绝不穿墙或卡死！
   - 车车碰撞（3 车两两检测，球半径 `1.05m`）：位置各推开一半重叠量，轻度交换横向偏移量，零飞天零鬼畜。
   - 自动复位：卡滞（`speed < 2.2 && throttle && !countdown` 超 `1.5s`）或玩家按 `R`，将车瞬平滑归位至 `trackS` 中心线（`lateralD = 0`、`moveYaw = tangentYaw`、`speed = 10 m/s`、`slipAngle = 0`）。

#### 3.4.3 2 位社区 AI 街坊车手控制器（`kartPhysics.ts`）
AI 车手与玩家**跑完全同一套 `stepKartPhysics` 函数**（保证视觉动作、起漂小跳、轮胎火花、排气管氮气全部真实演出，不是假轨道移动！）：
- **前瞻寻路（Pure Pursuit）**：在闭环上采样前方 `lookAhead = 14 + speed * 0.35` 米处的目标点（外直道略偏向内弯心或临近加速带），计算相对偏角输出 `steerInput`；
- **AI 主动漂移**：前瞻检测到 `18..32m` 内即将进入 90° 弯道（`arc` 段）且车速 `> 22 m/s` 时，自动按下 `driftPressed` 入弯起漂，出弯直道自动松漂出蓝/橙/紫小喷；
- **两位差异化人设**：
  - **AI-1 稳健切弯手**（默认分配社区缓存 VRM 角色，避开玩家所选模型）：基准速度系数 `0.89`，漂移蓄力偏蓝/橙火，偶放氮气；
  - **AI-2 蓉城漂移王**：基准速度系数 `0.975`，精准贴弯心出橙/紫火，长直道满管即爆氮气，是玩家冲第 1 名的目标标杆；
- **克制防断层橡皮筋**：
  - 若 AI 领先玩家 `gap > 40m`，配速系数平滑下调最多 `-0.11 * clamp01((gap - 40) / 90)`（保证玩家失误后还能追上缠斗）；
  - 若 AI 落后玩家，**严禁作弊加速**（配速上浮上限严格 `<= +0.025`），保证技术好的玩家能干净拉开差距夺冠。

---

### 3.5 精雕 3D 资产与防坑实现（`frontend/src/diorama/kartAssets.ts` & `vrmFigure.ts`）

#### 3.5.1 流线倒角 3D 卡丁车模型（严禁直棱直角）
每辆卡丁车总尺寸约 **长 2.25m × 宽 1.42m × 高 0.92m**（与 1.60m 坐姿 VRM 车手比例协调，在 12m 宽街道上体量感十足）：
- **底盘与流线前鼻翼**：用 `THREE.Shape` 描出尖圆 F1 鼻锥 + 流线侧翼轮廓，经 `ExtrudeGeometry({ depth, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.07, bevelSegments: 4 })` 挤出，**生成后必须将 UV 归一化到 `[0..1]`**，贴上程序化赛车拉花 `CanvasTexture`（高光清漆感 `metalness: 0.25, roughness: 0.28` + 白色赛号徽章 `01 / 07 / 88`）；
- **左右流线侧箱（Sidepods）**：带倒角进气口 + 碳纤维纹装饰贴图；
- **座舱桶椅与防滚架**：弧形靠背 + `TubeGeometry` 金属圆管防滚护栏 + 立体前倾仪表台与可旋转三辐方向盘（`steeringWheelPivot` 跟随 `steerVisual` 真实转动）；
- **四颗精雕宽胎与轮毂**：`LatheGeometry` 车出圆肩橡胶宽胎（后轮更宽 `r=0.28m, w=0.28m`，前轮 `r=0.24m, w=0.21m`）+ 五辐金属轮毂盖；前两轮挂在 `frontLeftPivot / frontRightPivot` 上随转向偏转 `±0.46 rad`，四轮绕局部 X 轴随 `wheelSpin` 滚转；
- **后置引擎舱、尾翼与双排气管**：圆角双层定风尾翼 + 两根金属拉丝斜向上排气管 + 排气口内嵌双层半透明发光尾焰圆锥（小喷按蓝/橙/紫变色拉长，大氮气呈现高能蓝紫脉冲火舌）+ 刹车尾灯条。

#### 3.5.2 VRM 车手坐姿驱动（`frontend/src/engine/vrmFigure.ts`）
新增接口与方法：
```ts
export interface VrmKartPose {
  steer: number;      // [-1, 1] 左负右正
  driftDir: -1 | 0 | 1;
  boosting: boolean;
  celebrate: boolean; // 冲线夺冠欢呼
}
```
- **绝对防坑铁律（历史踩坑教训）**：
  - `VRMUtils.rotateVRM0` 将 `vrm.scene.rotation` 置为 `(π, 0, π)`。**`updateKart` 严禁触碰 `this.vrm.scene.rotation`！** 所有整体倾角、压弯和位移只能作用于 `this.poseGroup` 或 `this.root`；
  - 所有归一化骨骼旋转均沿用 `vrmFigure.ts` 现有的 `ease` + `axisSign` 体系：
    - 双大腿前抬（`leftUpperLeg.x = -1.35`, `rightUpperLeg.x = -1.35`）、小腿微屈踩踏板（`leftLowerLeg.x = 0.72`, `rightLowerLeg.x = 0.72`）；
    - 双上臂前伸抬起（`leftUpperArm.x = -1.08 + steer * 0.12`, `rightUpperArm.x = -1.08 - steer * 0.12`，`z` 内收贴肩），前臂微屈握紧方向盘；
    - 过弯压弯：`spine.z` 与 `poseGroup.rotation.z` 朝弯心轻度倾斜，加速时 `spine.x` 微微前倾贴低风阻，`head.y` 朝弯心方向预转 `0.28 rad`；
    - 冲线欢呼（`celebrate = true`）：高举右臂挥手 + 切换 `happy` 表情；
    - 坐姿落座高度通过 `poseGroup.position.y` 精确对齐卡丁车桶椅座面（务必实测坐骨紧贴座椅、脚不穿底盘、头高于风挡）。

#### 3.5.3 临时赛事家具与漂移特效（`kartAssets.ts`）
全部纳入独立 `raceRoot = new THREE.Group()`，退赛直接从 `scene` 移除并释放：
1. **起跑/终点龙门拱门**：立于 `START_S` 道路两侧人行道外缘，横跨 12m 路面，配黑白方格旗顶棚、发光「蓉城卡丁车 · 起点/终点」灯箱与三组实时红→绿起跑信号灯；
2. **弯道防走错发光导向护栏（Chevron Barriers）**：在 12 个弯道外侧与十字路口非行进岔口放置圆角水马护栏 + 高对比度滚动黄黑/霓虹青动态发光箭头贴图（`tex.offset.x` 随时间流动指明弯道方向），一眼看清该往哪拐，零迷路；
3. **红白相间赛用弯道路肩（Racing Kerbs）**：铺设在 12 个 90° 弯道内侧边缘（`y = KART_ROAD_Y + 0.025m`，带 `polygonOffset` 防闪烁），视觉强化弯心 Apex 切入点；
4. **10 块路面发光加速带**：斜向滚动霓虹青金箭纹面板（`y = KART_ROAD_Y + 0.028m`，法线严格朝 `+Y`，UV 归一化）；
5. **动态胎印（Skidmarks）与漂移火花/胎烟**：
   - 使用固定容量环形对象池（如 160 片低多边形暗色半透明地面胎印片 `InstancedMesh` + 120 颗粒子 `InstancedMesh`），零每帧 `new THREE.Mesh` GC 抖动！
   - 漂移时双后轮接地处持续喷出对应档位颜色火花（未满档白金 → 蓝火 `#38bdf8` → 橙火 `#fb923c` → 紫火 `#c084fc`）+ 浅灰胎烟，落地地面留双轨轮胎印。
6. **天空穹顶**：直接调用 `createVividSkyDome(440)`（复用 `frontend/src/diorama/parkourAssets.ts:29`），不重复造代码。

---

### 3.6 舞台隔离与追尾相机（`KartController.ts` & `BoutiqueDioramaStage.ts`）

#### 3.6.1 `BoutiqueDioramaStage.ts` 接入要点
参照 `parkour` 的成熟接入模式（`BoutiqueDioramaStage.ts:749-870`）：
- 新增 `private kart: KartController | null = null;` 与 `private kartSavedAtmo`；
- 在 `setSelfArcadeVenue(venueId)` 中：
  - 将 `venueId === 'parkour' || venueId === 'drone' || venueId === 'kart'` 纳入原生 3D 实景直驱分支；
  - `venueId === 'kart'` 时调用 `this.setKartWorldIsolation(true)`：隐藏 `residentRoot`、`remoteRoot`、`life.group`、`selfRing`、`arcadeBeacons`，**并且额外隐藏 `this.selfAvatar.root.visible = false`**（因为玩家本人已坐进卡丁车内的 VRM 车手，不能留个空壳站在马路上！）；
  - 退出时（`venueId === null`）调用 `stopKartMode()` + `setKartWorldIsolation(false)`，务必恢复 `this.selfAvatar.root.visible = true`、`this.camera.fov = 34`、`this.camera.near = 1.5`、`this.camera.up.set(0, 1, 0)`、原昼夜天气与原相机目标。
- 在 `BoutiqueDioramaStage.ts` 的键盘/滚轮/指针事件拦截处（`if (this.parkour || this.drone || this.kart) return;`）将输入完整让渡给 `KartController`；
- 在 `tick()` 渲染循环中优先判断 `if (this.kart) { this.kart.update(dt, elapsed); this.renderer.render(this.scene, this.camera); return; }`（跳过不必要的社区 NPC/路人逻辑更新，榨干 60fps 性能）。

#### 3.6.2 动感追尾相机（`KartController.ts`）
卡丁车的“爽感”一半来自相机动态反馈：
- **双视角切换（`C` 键）**：
  - 标准追尾视角（默认）：车后 `5.6m`、高 `2.45m`，注视车前方 `6.5m` 处；
  - 低趴贴地竞速视角：车后 `4.2m`、高 `1.72m`，速度压迫感更强。
- **滞后跟航（Spring Yaw Follow）**：相机跟随 `moveYaw`（而不是猛摆的 `visualYaw`！），并用平滑滞后因子追踪，让玩家在漂移时能清晰欣赏车尾横向甩出的帅气姿态；
- **动态 FOV 与微震**：基准 `FOV = 54°`，随车速平滑增至 `62°`，小喷再拉宽 `+5°`，大氮气拉宽 `+12°`（最高 `74°`）+ 极轻高频微震，加速推背感立现；
- **发车巡礼镜头**：`ready` 选车阶段，相机绕玩家卡丁车斜前方 35° 柔和低角度展示车体与 VRM 车手；点「开始飙车」后 0.6s 平滑切回发车格后方进入 3-2-1 倒计时！

---

### 3.7 轻量 Web Audio 合成器（`frontend/src/diorama/kartAudio.ts`）
零音频文件、按需延迟初始化（首次点击「开始飙车」触发 `AudioContext.resume()` 满足浏览器自动播放策略）：
- **引擎声**：双振荡器（`sawtooth` + `triangle` 差一八度）经低通滤波器（`BiquadFilterNode`），基频随车速 `52Hz → 185Hz` 连续滑音，氮气期间共振增益轻提；
- **漂移胎噪**：循环白噪声 Buffer 经带通滤波器（`1100Hz`），仅在漂移且接地时平滑淡入；
- **蓄力升档提示音**：进蓝火 / 橙火 / 紫火瞬间各播一声清脆上行音阶提示（`C5 → E5 → G5#`），不看屏幕也能听声盲判松漂时机；
- **爆喷 / 加速带 / 3-2-1-GO / 冲线**：短促滤波噪声扫频与明快和弦；
- 提供 `setMuted(boolean)`、`suspend()`、`dispose()`（退出场馆立即关闭 `AudioContext`，绝不留后台杂音）。

---

### 3.8 前端竞速 HUD 与小地图接入（`KartArcadeOverlay.tsx` / `App.tsx` / `Minimap.tsx`）
- **`KartArcadeOverlay.tsx`**：
  - 复用 `frontend/src/components/arcade/arcadeOverlayUi.tsx` 的 `ArcadeTopScoreStrip` 与 `SettlementCashBadge`；
  - 赛前发车面板（`phase === 'ready'`）：顶部轻量悬浮，不遮挡画面中央的 3D 卡丁车实景预览；提供 3 款整车卡片（带 3 项可视化属性条）、3 位缓存 VRM 车手头像切换、4 档天色切换、「自动油门」开关、「音效」开关、简明键位说明与社区最快圈速 Top 5；
  - 局内竞速 HUD（`phase === 'countdown' | 'running' | 'paused'`）：
    - 左上：大号实时名次（`1st / 3`）、圈速计时（`00:28.45`）、当前街段名 + 进度条、右下/左上轻量 **大风车 SVG 迷你赛道雷达**（实时标出 3 辆车的位置圆点，玩家金色、AI 蓝/红）；
    - 右上：静音开关、自动油门、镜头(`C`)、复位(`R`)、暂停、退出；
    - 底部中央：三档漂移蓄力光条（漂移时浮现蓝/橙/紫动态充能）与高光 Callout 徽章（`完美起跑！`/`紫火超级小喷！`/`断位拉车头！`/`尾流加速！`/`方向反了！按 R 复位`）；
    - 右下：动感时速数字（`142 km/h`）+ 双管大氮气指示槽（满管发光提示 `Ctrl / E 喷射`）；
  - 完赛结算面板（`phase === 'finished'`）：自动调用 `submitArcadeResult`（`venueId: 'kart'`, `modeKey: 'pinwheel_1lap'`, `score: Math.max(100, 600_000 - finishTimeMs)`, `metricLabel: "${fmtTime(finishTimeMs)} · 第${place}名"`, `durationSec: Math.round(finishTimeMs / 1000)`, `streak: 4 - place`, `wonRival: place === 1 ? '蓉城漂移王' : undefined`），展示 3 车完赛成绩单、烟火零花钱奖励、是否破全服纪录、Top 10 社区最快单圈榜，以及「再来一局 / 返回社区」。
- **`Minimap.tsx`**：
  - 读取 `ARCADE_VENUES.find((v) => v.id === 'kart')`，在 `quickSpots` 顶部增加「卡丁车」按钮并在 `spotVenueMap` 映射 `卡丁车: 'kart'`。

---

## 4. 推荐分阶段执行清单（按依赖顺序）

执行 Agent 可按以下 6 步依次推进，每步保持最小干净改动：

- [ ] **Phase 1 — 共享协议与后端结算**
  - 更新 `packages/shared/src/arcade.ts`（新增 `'kart'` 与 `ARCADE_VENUES` 条目）
  - 更新 `backend/src/routes/arcade.ts`（榜单白名单 + `pinwheel_1lap` 权威结算与反编码时间分）
  - 更新 `backend/src/residentEngine/arcade.ts`（`isTownWide` 包含 `'kart'`）
- [ ] **Phase 2 — 卡丁车纯物理引擎与 VRM 坐姿驾驶**
  - 实现 `frontend/src/diorama/kartPhysics.ts`（2,046.5m 大风车闭环、`CORNER_R=10.5m`、10 加速带、3 款车型、航向解耦漂移、三档小喷、断位拉车头、2 管氮气、起跑喷、尾流、弹性擦墙、2 位差异化 AI）
  - 扩展 `frontend/src/engine/vrmFigure.ts`（新增 `VrmKartPose` 与 `updateKart`，严格走 `poseGroup` 与归一化骨骼）
- [ ] **Phase 3 — 精雕 3D 资产与纯 Web Audio 音效**
  - 实现 `frontend/src/diorama/kartAssets.ts`（3 款倒角流线卡丁车、前轮转向+滚转、起跑拱门、流动发光箭头防迷路护栏、红白路肩、加速带、双轨胎印与三色火花/胎烟对象池、复用 `createVividSkyDome`）
  - 实现 `frontend/src/diorama/kartAudio.ts`（引擎、胎噪、升档音阶、氮气、倒计时、冲线、静音与释放）
- [ ] **Phase 4 — 实景直驱控制器与 3D 沙盘挂载**
  - 实现 `frontend/src/diorama/KartController.ts`（发车巡礼→3-2-1→竞速→冲线完整状态机、3 车+3 VRM 车手同步、动态双视角追尾相机、键盘控制、HUD 快照推送、退出 100% 释放）
  - 修改 `frontend/src/diorama/BoutiqueDioramaStage.ts`（`setKartWorldIsolation` 含隐藏 `selfAvatar.root`、生命周期代理方法、`tick` 渲染分流与输入拦截）
- [ ] **Phase 5 — 竞速 HUD 界面与入口联动**
  - 实现 `frontend/src/components/arcade/KartArcadeOverlay.tsx`
  - 修改 `frontend/src/App.tsx` 与 `frontend/src/components/Minimap.tsx`
- [ ] **Phase 6 — 编译构建与交付验收**
  - 运行 `npm run typecheck` 与 `npm run build`（**严禁写或跑单元测试**）
  - 按下方第 5 节验收清单完成手检/实测确认

---

## 5. 验收检查清单（交付前自检）

1. **编译构建**：`npm run typecheck` 与 `npm run build` 均 0 报错通过。
2. **零新建地图与干净还原**：卡丁车全程跑在现有社区 4×4 街道上；退出卡丁车返回社区后，起跑拱门/护栏/路肩/加速带/卡丁车/胎印 100% 消失，玩家化身、20 位 AI 居民、路人车流、FOV 与原昼夜天色完整恢复，无残余引擎噪音。
3. **车体与 VRM 视觉校验**：卡丁车无直棱直角方块感，前轮随 `A/D` 真实偏转、四轮滚动；VRM 车手头朝上端坐座椅、双手扶方向盘、过弯压弯，无倒立/钻地/穿模。
4. **手感核心回路**：
   - `Shift/Space + A/D` 触发肉眼可见的起漂小跳，车尾横滑，同向贴弯心、反向能平稳拉宽外线；
   - 漂移蓄力依次亮起蓝 → 橙 → 紫火花并伴随升档提示音，松漂瞬间明显喷射提速 + FOV 拉宽；
   - 松漂后 0.3s 内轻点反方向触发「断位拉车头」顺势加速；
   - 氮气槽满 1 管后按 `Ctrl/E/F` 喷出长效高能尾焰；
   - 擦撞护栏顺滑沿墙滑出不死停卡墙；按 `R` 可立即居中复位。
5. **AI 与单圈结算**：2 位 AI 街坊正常起漂过弯、不穿楼不卡死；跑完 1 圈 12 个检查点冲线后正常弹出领奖台结算、向后端记账发放烟火零花钱并刷新 Top 10 最快圈速榜。
6. **核显 60fps 性能**：无每帧新建几何/材质，胎印与火花采用复用对象池，3 车同屏过弯帧率平稳。
