# 成都烟火社区 · 社区娱乐场馆架构与分期实施计划

> 本文档固化经过两轮设计评审（Q1–Q12）确认的社区娱乐系统完整方案，配套术语见 [GLOSSARY.md](../GLOSSARY.md)「社区娱乐场馆」章节，核心架构决策见 [ADR-0020](./adr/0020-community-arcade-dual-layer-stage.md)。

---

## 1. 设计目标与核心原则

将现有 300×300m 九宫格成都沙盘中的 **4 处真实地标** 盘活为 **3 个独立精品网页游戏水准的社区娱乐场馆**：

1. **🏀 B5 街角篮球场 (`streetball`)** — 60 秒街球三分大赛 & 街坊球王 1v1 斗牛
2. **🎣 B9 滨水公园木栈道 (`fishing`)** — 三段式拟真垂钓（看影抛竿 → 读漂刺鱼 → 张力博弈遛鱼）
3. **🎵 B5 口袋公园 & B3 音乐厅广场 (`chengdu_beat`)** — 「蓉城节拍」双主题（夜市坝坝舞 / 蓉城民谣夜）4 轨节奏音游

### 四条不可妥协的设计原则

1. **双层融合舞台（Dual-Layer Arcade Stage）**：
   - 玩家走近场馆按 `E` 后，前景平滑展开占屏约 **85% 的独立高精 60fps Canvas 游玩舞台**（温暖国潮插画风 × 电影级光影景深 × 实时同步大地图昼夜与天气），把视觉表现与操控手感打磨到独立精品网页游戏水准；
   - 背景 3D 沙盘中的玩家化身同步切入游玩姿态（投篮/甩竿/热舞），并通过 20Hz 快照向全社区在线玩家与周边街坊广播在场状态。
2. **客户端 60fps 本地手感 × 服务端权威结算**：
   - 物理弹道、鱼线张力、音游节拍判定在前端本地 60fps 零延迟运行；
   - 开局校验、成绩合理性检查、**烟火零花钱（Pocket Cash）** 入账与全社区排行榜统一由后端 SQLite 权威持久化。
3. **极简经济，零系统臃肿**：
   - 仅建立 **烟火零花钱（¥）** 持久化余额（顶栏常驻徽章）+ 各场馆全社区排行榜；**不做**背包、装备商城、图鉴或头衔系统，专注纯粹可玩性与爽快变现。
4. **0-Token 实景围观 × 节流高光回流**：
   - 玩家开局时，原 B5 球场装饰路人自动退到边线观战；附近 1–3 位空闲 AI 街坊由 `ActionRunner` 调度走近观赛、做鼓掌/挥手动作并触发轻量 0-Token 即时气泡；
   - 仅在 **娱乐高光事件**（刷新榜首、战胜 NPC 球王、钓起稀世锦鲤或奇趣杂物、音游全连 S 级）发生时，按 5 分钟全局冷却注入街坊感知帧/记忆账本，并触发 1 次 `routine` 模型发到「烟火街坊一家亲」大群。

---

## 2. 统一娱乐底座（Shared Foundation）

### 2.1 共享协议（`packages/shared/src/arcade.ts`）
- `ArcadeVenueId`: `'basketball' | 'fishing' | 'rhythm_plaza' | 'rhythm_concert'`
- `ArcadeGameId`: `'basketball' | 'fishing' | 'rhythm'`
- `ARCADE_VENUES`: 唯一坐标与元数据清单（3D 坐标、触发半径、图标、主题色、关联地标、3D 互动状态文案、开放状态），供后端校验、3D 光环牌匾与小地图快捷寻路共同读取。
- `ArcadeActivityState`: 挂载在 `PlayerSnapshot.arcade?: { venueId; label; streak?: number }`，通过现有 20Hz `world:snapshot` 广播。
- `ArcadeLeaderboardEntry` / `ArcadeSubmitRequest` / `ArcadeSubmitResponse`：统一结算与排行榜契约。

### 2.2 后端权威持久化与接口（`backend/src/db.ts`, `arcadeService.ts`, `app.ts`, `realtime.ts`）
- `accounts` 表新增 `pocket_cash INTEGER NOT NULL DEFAULT 0`（兼容迁移 `ALTER TABLE`），并在 `AccountProfile` 暴露 `pocketCash: number`。
- 新增 `arcade_scores` 表：`(id, game_id, mode_key, account_id, display_name, score, metric_label, earned_cash, created_at)`，支撑分模式社区 Top 10 排行榜与个人历史最佳。
- 实时状态事件：`socket.on('arcade:enter', { venueId })` / `socket.on('arcade:update', { label, streak })` / `socket.on('arcade:leave')` — 更新 `PlayerSnapshot.arcade`、通知附近 AI 街坊围观并广播给前端 3D 沙盘（B5 篮球场同步触发路人让场）。
- 权威结算接口：
  - `GET /api/arcade/leaderboard?gameId=...&modeKey=...`
  - `POST /api/arcade/submit`（鉴权校验、数值上下界防刷校验、计算/核验 `earnedCash`、累加 `accounts.pocket_cash`、写入 `arcade_scores`、判断是否破榜并触发节流 **娱乐高光事件**）。

### 2.3 3D 沙盘入口与小地图导览
- **3D 脉冲光环 + 悬浮牌匾**：在 4 个场馆坐标放置带柔和脉冲光圈的交互点，走近自动触发 `NearAction`（`按 E ...`）。
- **小地图彩色场馆按钮**：在 `Minimap.tsx` 为 4 个娱乐场馆显示专属高亮标识，点击后 A* 自动寻路至门口。
- **顶栏常驻 `¥ 烟火零花钱` 徽章**：每次结算入账实时跳动更新并弹出收款提示。

---

## 3. 分期实施路线图

### Phase 1（当前落地）：统一底座 + 🏀 B5 街角篮球场 (`Streetball`)
- **视觉美术**：温暖国潮插画风 B5 成都街角半场——多层景深（天际线剪影、红砖洋房暖窗、银杏树冠、铁丝网、夜晚路灯光晕），实时同步大地图 `dawn/day/dusk/night` 与 `clear/puddles/rain`（雨天地面反光与雨丝）。
- **物理与手感**：
  - 鼠标拖拽拉弓瞄准（显示前 35% 抛物线虚线）+ 空格蓄力快投双操控；
  - 真实 2D 刚体重力、微风横向加速度、篮板反弹、前后篮圈圆碰撞、柔体篮网网格形变、空心 **SWISH** 火焰粒子与轻微震屏；
  - 5 点位动态轮换（底角 / 45° / 弧顶 / 远投 / Logo 球）、每第 5 球 **金色花球（2× 分）**、连进 3 球进入 **On Fire（火焰拖尾 + 1.5× 分）**。
- **双模式**：
  1. **60 秒街球三分大赛**（追分冲榜 + 零花钱 `¥8–¥45`）；
  2. **街坊球王 1v1 斗牛**（5 球回合制 PK，3 档街坊对手：稳健大爷 / 花式青年 / 社区球王，AI 实时演示真实抛物线出手，胜出奖金翻倍）。
- **Web Audio 音效**：运球/出手破风、空心刷网、打铁哐当、篮板闷响、On Fire 燃音、哨声与欢呼。

### Phase 2（下一期）：🎣 B9 滨水湖畔钓鱼 (`Waterfront Fishing`)
- 三段式循环：看水影/荷叶标点抛竿 → 拟真浮漂读口（轻点/顶漂/黑漂 Perfect Hook）→ 张力 × 鱼冲刺双博弈遛鱼（含跃水洗鳃动画与雨天大鱼率微升）。
- 成都鱼获池（鲫鱼、草鱼、黄辣丁、小龙虾、稀世金鳞锦鲤及“老解放鞋”奇趣彩蛋），按稀有度 × 斤两直结零花钱并角逐「滨水鱼王重量榜」。

### Phase 3（第三期）：🎵 蓉城节拍 (`Chengdu Beat`)
- B5 口袋公园（夜市坝坝舞主题 3 曲）+ B3 音乐厅广场（蓉城民谣夜主题 3 曲），Web Audio 多轨程序化合成器与谱面时钟毫秒级同步。
- 4 轨（`D/F/J/K` + 鼠标/触控）、单击/长按滑条/双押、三档难度、Perfect/Great/Good/Miss 判定、FEVER 全屏流光与单曲社区榜。
