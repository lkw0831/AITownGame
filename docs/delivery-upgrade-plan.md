# 淘金闪购与外卖员街坊实施计划（交接文档）

> **交接说明**：本文档沉淀自 `/grill-with-docs` 两轮对齐结论，配套领域术语已同步至 [GLOSSARY.md](../GLOSSARY.md)，架构取舍见 [ADR-0010](./adr/0010-town-delivery-and-rider-resident.md)。
> **前置关系**：可独立于 [phone-upgrade-plan.md](./phone-upgrade-plan.md) 实施；若两者并行，仅在 `TownPhone.tsx` 的 `PHONE_APP_REGISTRY` 与真人联系人来源处做轻量汇合即可。
> **编码原则**：保持最小完整改动，彻底清理废弃分支，不做历史兼容垫片。

---

## 一、已锁定的产品与交互边界

1. **第 12 位街坊（25 岁男外卖员）**
   - 姓名：**陆飞**，花名：**骑手阿飞**（`id: 'res_lu_fei'`），25 岁男生，日常普通话（`< 50` 岁规则），`lookupStyle: 'phone_fast'`，租住幸福巷 3 号院 2F（`lm_apt3_2f_home`）。
   - 性格：爽朗麻利、全街路况活地图、最怕差评和电瓶车半路亏电；空单时在玉林广场 / 茶馆口 / 时代天街边等单刷手机，可正常当面聊天、加微聊、拉群。
   - **7×24 全天接单**：外卖订单优先级高于常规作息（深夜睡觉被叫醒会带一句疲惫拟人吐槽后照常出车）。
2. **「淘金闪购」首期菜单（5 样本土商品，绑定街区真实取餐点）**
   | 商品 ID | 名称 | 展示参考价 | 取餐点（真实地标 / Prop） |
   | :--- | :--- | :---: | :--- |
   | `egg_waffle` | 成都蛋烘糕（奶油肉松/芝麻白糖） | ¥8 | 玉林街口小吃串串摊（`prop_snack_promenade`） |
   | `chuanchuan` | 玉林冷锅串串（微辣冒脑花配菜） | ¥18 | 时代天街串串小吃摊（`prop_snack_mall`） |
   | `fresh_cake` | 现烤肉松小蛋糕（永辉烘焙） | ¥16 | 时代天街 1F 永辉超市（`lm_mall_1f_supermarket`） |
   | `bingfen` | 冰粉小宝·手搓红糖冰粉 | ¥9 | 广场手搓冰粉摊（`lm_bingfen_stall`） |
   | `jasmine_tea` | 老王茶馆·冰镇/热泡碧潭飘雪 | ¥12 | 老王茶馆（`lm_teahouse_mj1`） |
   - **暂不做货币与余额扣款**：参考价仅用于拟人展示，不建钱包/工资系统。
3. **3D 电瓶车与进楼规则**
   - 室外（`floor === 1` 且位于建筑 `floorBounds` 外部）派送行进时，阿飞切换为**骑行姿态 + 挂接的程序化 3D 小电驴**（含黄色/橙色外卖保温箱与头盔，预留 `/assets/models/delivery_scooter.glb` 热替换位），移动速度提升至约 `2.1×`（`~270px/s`）。
   - 进入建筑室内或上下楼时**自动下车步行**，杜绝电瓶车骑进室内/2F 穿帮。
4. **下单对象、统一送达与离线处理**
   - 支持给 **自己**、**任意街坊（含 8 岁无手机的乐乐）**、**任意已注册真人** 下单，并支持可选一句话留言（`≤ 40` 字）。
   - **统一规则：都送到身边**。
     - 收件人为**街坊**或**在线真人**：动态追踪送到其身边。
     - 收件人为**离线真人**（或配送途中下线）：骑手照常出车送到该玩家数据库持久化的上次下线点位（`last_x, last_y, last_floor`）完成投递，并写入未读到餐记录，对方下次登录可在淘金闪购查看“谁请你吃了什么 + 留言”，全程不暴露是否在线。
5. **队列、限流与防卡死**
   - 单骑手 **串行 FIFO 派单队列 + 真人优先**（一次跑 1 单：前往取餐点停留 `2~3s` → 配送到收件人身边交接 → 立刻接下一单）。
   - 每位真人最多同时 **2 笔未完成订单**，全服队列上限 **8 单**（满时提示“阿飞正在爆单狂飙，稍等片刻再点”）。
   - 配送阶段每 `~2s` 检查收件人位置，偏离 `> 120px` 或跨楼层即重规划路线；单笔配送超过 **45 秒**自动触发“放门口/电话通知已签收”兜底完成，防止队列死锁。
6. **拟人闭环反馈与街坊自主点外卖**
   - **送达街坊**：阿飞冒泡交接台词；收件街坊产生正面心境变化（`moodShift` 变开心）、写入独立记忆库、提升下单真人的隐性人情关系（亲密度/人情债）；有手机的街坊结合留言发一条贴合人设的微聊致谢（如半夜给小陈点串串、给李大夫点冰粉会有特色反应）；无手机的 **乐乐** 仅当面冒泡欢呼致谢 + 写记忆库，严守无手机边界不发微聊。
   - **送达真人**：在线弹出到餐提示（含请客者与留言），离线保留未读到餐记录；给自己点则当面冒泡 + 轻提示享用，不发微聊。
   - **街坊自主点外卖日常**：接入 `LifeDirector` 零 Token 抽卡（遵守 5 分钟休眠，且仅在骑手队列 `≤ 1` 单时触发），真实驱动阿飞取餐→派送，并偶发大群烟火气动态（如“加班小陈点了份冷锅串串，阿飞刚飙车送进数码大厦”）。

---

## 二、共享包变更（`packages/shared`）

### 1. 新增 `packages/shared/src/delivery.ts`（并在 `index.ts` 导出）
- 常量与类型：
  ```ts
  export const RIDER_RESIDENT_ID = 'res_lu_fei';
  export const MAX_ACTIVE_ORDERS_PER_ACCOUNT = 2;
  export const MAX_GLOBAL_ACTIVE_ORDERS = 8;
  export const DELIVERY_REPATH_INTERVAL_MS = 2000;
  export const DELIVERY_TIMEOUT_MS = 45_000;

  export type DeliveryItemId =
    | 'egg_waffle'
    | 'chuanchuan'
    | 'fresh_cake'
    | 'bingfen'
    | 'jasmine_tea';

  export type DeliveryRecipientKind = 'player' | 'resident';
  export type DeliveryOrderStatus = 'queued' | 'picking_up' | 'delivering' | 'delivered';

  export interface DeliveryMenuItem {
    id: DeliveryItemId;
    name: string;
    subtitle: string;
    priceYuan: number;
    merchantName: string;
    /** Prefer landmarkId; fallback to propId (resolved to nearest walkable spot) so existing saved maps work seamlessly. */
    pickupLandmarkId?: string;
    pickupPropId?: string;
  }

  export interface DeliveryOrder {
    id: string;
    itemId: DeliveryItemId;
    itemName: string;
    priceYuan: number;
    merchantName: string;
    orderedByKind: 'player' | 'resident';
    orderedById: string;
    orderedByName: string;
    recipientKind: DeliveryRecipientKind;
    recipientId: string;
    recipientName: string;
    note: string;
    status: DeliveryOrderStatus;
    queuePosition?: number;
    acknowledged: boolean;
    createdAt: number;
    deliveredAt: number | null;
  }
  ```
- 导出 `DELIVERY_MENU: DeliveryMenuItem[]`（上述 5 样本土商品）。

### 2. 更新 `packages/shared/src/residents.ts`
- 在 `ResidentSnapshot` 中新增轻量载具与派送字段：
  ```ts
  vehicle?: 'delivery_scooter' | null;
  ```
- 在 `DEFAULT_RESIDENTS` 中新增第 12 位街坊 `res_lu_fei`：
  - `name: '陆飞'`，`nickname: '骑手阿飞'`，`age: 25`，`ageGroup: 'young'`，`occupation: '淘金闪购专送骑手'`；
  - `homeLandmarkId: 'lm_apt3_2f_home'`，`workLandmarkId: 'lm_plaza_center'`；
  - `cognitive`: 精通成都玉林/幸福巷捷径楼栋门牌、电瓶车续航与换电、各小吃摊出餐高峰与避坑、防差评沟通技巧；盲区为金融衍生品、后端代码架构、中医把脉；`lookupStyle: 'phone_fast'`；
  - `appearance`: 亮眼的淘金闪购骑手冲锋衣配色（如明黄/暖橙 `topHex: 0xf59e0b`，深灰裤 `bottomHex: 0x1f2937`）；
  - `schedule`: 08:00~11:30 广场/天街口等单，11:30~14:30 商业街午高峰巡航，14:30~17:30 茶馆外歇脚刷手机，17:30~22:30 广场/冰粉摊周边晚高峰等单，22:30~08:00 回 3 号院 2F 休息。
- 顺手在 `resolveResidentLandmark` 别名中补充 `/小吃|串串|蛋烘糕/`，并确保 `defaultMap.ts` 兼容（无需强改用户已有 `town_map.json`，取餐坐标可直接从 `prop_snack_promenade` / `prop_snack_mall` 实时解析并吸附最近可行走点）。

---

## 三、后端持久化、派单引擎与活人闭环

### 1. SQLite 表结构（`backend/src/db.ts`）
新增 `delivery_orders` 表：
```sql
CREATE TABLE IF NOT EXISTS delivery_orders (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  price_yuan INTEGER NOT NULL,
  merchant_name TEXT NOT NULL,
  ordered_by_kind TEXT NOT NULL,
  ordered_by_id TEXT NOT NULL,
  ordered_by_name TEXT NOT NULL,
  recipient_kind TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  recipient_name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  acknowledged INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  delivered_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_delivery_orders_status ON delivery_orders(status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_delivery_orders_recipient ON delivery_orders(recipient_kind, recipient_id, created_at DESC);
```
核心方法：
- `createDeliveryOrder(...)` / `updateDeliveryOrderStatus(id, status, deliveredAt?)`
- `listDeliveryOrdersForAccount(accountId, limit = 30)`：返回与该玩家相关的订单（自己下单的 + 别人送给自己的），以及当前全服活跃队列概览。
- `countActiveOrdersByAccount(accountId)` & `countGlobalActiveOrders()`：用于限流校验（`2` / `8`）。
- `acknowledgeReceivedDeliveries(accountId)`：将 `recipient_kind = 'player' AND recipient_id = accountId AND status = 'delivered'` 标为已读（用于离线收餐红点/提醒消红）。
- 服务启动恢复：若重启时残留 `queued / picking_up / delivering` 订单，自动重新载入阿飞内存队列或按超时归档，避免卡死。

### 2. 单骑手派单状态机（`backend/src/residentEngine.ts`）
在 `ResidentEngine` 中维护轻量的单骑手任务状态：
- **队列管理**：`deliveryQueue: DeliveryOrder[]` + `activeDelivery: ActiveDeliveryTask | null`（字段：`order`, `phase: 'to_pickup' | 'waiting_pickup' | 'to_recipient'`, `phaseStartedAt`, `lastRepathAt`, `deliverStartedAt`）。
- **入队优先级**：真人订单插在尚未开始的街坊自主订单之前，同类型严格 FIFO。
- **接单唤醒与深夜吐槽**：
  - 任何新单入队且 `activeDelivery === null` 时，立即接管阿飞的行动（打断当前作息、离座、清除常规日程覆盖），并更新 `r.activityLabel`（如 `淘金闪购 · 前往取【成都蛋烘糕】` → `淘金闪购 · 配送【成都蛋烘糕】给程序员小陈`）。
  - 若当前虚拟时间在 `23:00~07:00`，阿飞起步时冒泡一句深夜吐槽（零 Token 随机池，如“凌晨两点还整串串，这届街坊真精神！”）。
- **取餐与动态送达**：
  1. `to_pickup`：解析取餐点坐标（优先 `pickupLandmarkId`，否则查 `map.props` 的 `pickupPropId` 并取摊前可行走点），用 `MultiFloorNavigator` 寻路；到达后切 `waiting_pickup` 停留 `2.5s`（冒泡“老板，淘金闪购取餐！”）。
  2. `to_recipient`：
     - 目标坐标解析函数 `resolveRecipientTarget(order)`：
       - `resident` → 直接读 `this.residents.get(recipientId)` 的 `(x, y, floor)`；
       - `player` → 先查在线玩家实时坐标（通过注入回调 `getOnlinePlayerPose(accountId)`），若不在线则读 `db.getAccountById(recipientId)` 的 `(lastX, lastY, lastFloor)`。
     - 每 `DELIVERY_REPATH_INTERVAL_MS`（`2000ms`）重查一次目标位置：若位移 `> 120px` 或换楼层则重新寻路。
     - 判定送达：同楼层且距离 `≤ 72px`，**或** `now - deliverStartedAt >= DELIVERY_TIMEOUT_MS`（`45s` 保底签收）。
- **室外骑电瓶车 / 进楼自动下车**：
  - 在 `tick()` 移动逻辑中，当 `r.profile.id === RIDER_RESIDENT_ID && this.activeDelivery !== null`：
    - 判定 `const isOutdoors = r.floor === 1 && !findBuildingFloorAtPoint(this.map, r.x, r.y);`
    - 若 `isOutdoors`：`r.vehicle = 'delivery_scooter'`，移动速度倍率设为 `2.1`；
    - 否则：`r.vehicle = null`，恢复正常步行速度（进楼走楼梯/电梯上 2F）。
  - 派送队列清空后，立即 `r.vehicle = null`，让阿飞回归常规作息。
- **送达闭环处理 `completeDelivery(task)`**：
  1. 更新 DB 状态为 `delivered`，冒泡阿飞交接台词（如“您的淘金闪购到咯，趁热吃，给个五星好评哈！”），广播 `delivery:update`。
  2. **若收件人是街坊**：
     - 触发正面心境（`happy`）+ 写入该街坊独立 `ResidentMemory`（记录“谁请我吃了什么 + 留言”）；
     - 若由真人下单：提升该街坊与下单真人的 `SocialRelationship`（亲密度 +8~12，面子 +5，并触发 `onFamiliarityChange`）；
     - 若该街坊有手机（`hasResidentPhone`）：异步生成 1 条贴合人设且回应留言的微聊私聊致谢（复用现有 LLM 客户端，超时或休眠则走按商品/人设定制的本地川渝语料兜底）；
     - 若是无手机的 **乐乐**（`res_lele`）：不发微聊，改为在 3D 地图上给乐乐触发一条欢呼气泡（如“哇！是蛋烘糕！谢谢哥哥姐姐！”）+ 写入乐乐记忆库。
  3. **若收件人是真人**：
     - 若是他人请客：通过 Socket 推送 `delivery:received`（离线则等下次上线通过 `unacknowledgedCount` 提醒）；
     - 若是给自己点：在线推送 `delivery:received` 弹轻提示“你的【xx】已送达，趁热享用！”。

### 3. 街坊自主点外卖日常（`backend/src/lifeDirector.ts`）
- 在现有零 Token `LifeDirector` 心跳中新增轻量日常事件池（如：`res_chen_hao` 20:00~00:30 加班点 `chuanchuan`、`res_lin_xiaoyu` 14:00~18:00 午后点 `fresh_cake`、`res_zhang_niangniang` 16:00~19:00 给自己/乐乐点 `egg_waffle`、`res_sun_ting` 午休点 `bingfen`、`res_liu_daye` 下午点 `jasmine_tea`）。
- 触发条件：非休眠状态 + 冷却期满足 + **当前骑手队列 `<= 1` 单**（绝不与真人抢骑手）。
- 触发后直接调用 `ResidentEngine.enqueueNpcDelivery(...)`，并在大群偶发一条零 Token `StreetFeed`（如“数码大厦的小陈加班顶不住了，刚在淘金闪购点了一份冷锅串串”）。

### 4. REST API 与 Socket.io（`backend/src/app.ts` & `backend/src/realtime.ts`）
- REST 接口：
  - `GET /api/delivery/menu`：返回 `DELIVERY_MENU`。
  - `GET /api/delivery/orders`（需鉴权）：返回 `{ ok, orders, activeQueueCount, unacknowledgedCount }`。
  - `POST /api/delivery/orders`（需鉴权）：校验 `itemId`、`recipientKind`、`recipientId`、`note`（截断 40 字）、单人 `2` 单 / 全服 `8` 单限流；禁止自己给阿飞送餐给自己卡死（若给阿飞自己点餐，允许阿飞取完餐原地开吃自夸一句，避免自追死循环！）；入队并广播 `delivery:update`。
  - `POST /api/delivery/ack`（需鉴权）：清除离线收到外卖的未读提醒。
- Socket.io 事件：
  - `delivery:update`：订单状态变化时推送给下单者、收件者（在线）及可按需更新淘金闪购进度条；
  - `delivery:received`：外卖送达真人时推送（含 `itemName`、`orderedByName`、`note`、`isSelf`）。

---

## 四、前端 3D 骑行演出与「淘金闪购」App

### 1. 3D 小电驴挂载与骑行姿态（`frontend/src/engine/avatar3d.ts` & `TownStage.ts`）
- `avatar3d.ts`：
  - 新增 `setVehicle(vehicle: 'delivery_scooter' | null)`：
    - 挂载一个轻量程序化 Three.js `Group`（车轮 + 车身踏板 + 车把 + 黄色保温外卖箱 + 车头暖白小灯，同时给骑手头部切换显隐一顶黄色骑手头盔）；预留 `loadCachedGlb('/assets/models/delivery_scooter.glb')` 异步替换车体槽位。
    - 骑行状态下调整四肢姿态：双腿微屈踏板姿态、双臂前伸握把、车身随移动轻微起伏（替代步行摆腿动画）。
- `TownStage.ts`：
  - 同步 `ResidentSnapshot.vehicle` 到 `vis.avatar.setVehicle(s.vehicle ?? null)`。

### 2. 手机「淘金闪购」App（`frontend/src/components/TownPhone.tsx` + `App.tsx` + `api.ts`）
- 在 `PHONE_APP_REGISTRY` 注册第 3 个应用：
  ```ts
  {
    id: 'delivery',
    name: '淘金闪购',
    subtitle: '阿飞专送 · 30秒达',
    gradient: 'from-amber-400 to-yellow-500',
  }
  ```
- App 内分两个清晰 Tab：
  1. **点外卖**：
     - 顶部快速选择收件人（快捷选「我自己」 / 下拉或分组选「街坊（含乐乐）」与「镇上居民」，不显示真人在线状态和位置）；
     - 5 样本土商品卡片（商品名、取餐商家、参考价标签 ¥8~¥18、一键点单）；
     - 可选一句话留言输入框（最多 40 字，带实用占位提示“例如：别熬夜了赶紧吃口热的”）；
     - 底部显示当前排队提示（如“阿飞空闲 · 立即出车”或“当前队列 2 单 · 预计马上送达”）。
  2. **订单进度 / 收餐记录**：
     - 顶部展示进行中订单（`排队中 → 取餐中 → 骑手配送中` 实时进度条 + 定位按钮 `[看阿飞在哪]`，方便玩家切镜头围观阿飞飙车！注：仅定位阿飞或街坊，不直接提供“定位收件真人”按钮）；
     - 下方展示历史订单与「别人请我吃的」记录（离线收到的带角标，进入即调 `/api/delivery/ack` 消红）。

---

## 五、实施顺序建议

1. **Step 1（共享定义 + 12 号街坊）**：新增 `packages/shared/src/delivery.ts`，更新 `residents.ts`（`res_lu_fei` + `vehicle` 字段）与 `index.ts`。
2. **Step 2（数据库 + 派单状态机 + 闭环）**：更新 `backend/src/db.ts`、`residentEngine.ts`、`lifeDirector.ts`、`realtime.ts`、`app.ts`。
3. **Step 3（3D 骑行演出）**：更新 `frontend/src/engine/avatar3d.ts` 与 `TownStage.ts`。
4. **Step 4（淘金闪购 App）**：更新 `frontend/src/api.ts`、`App.tsx`、`TownPhone.tsx`。
5. **Step 5（单元测试）**：新增 `backend/src/__tests__/delivery.test.ts` 并跑全套 `npx vitest run`。

---

## 六、单元测试与验收清单（`backend/src/__tests__/delivery.test.ts`）

- [ ] **第 12 位街坊加载**：`res_lu_fei` 正常初始化独立记忆库、拥有手机、可参与微聊与日常巡航。
- [ ] **下单校验与限流**：支持 5 样商品下单给自己/街坊/真人；单人超过 2 笔在途被拒；全服队列满 8 单被拒；留言超 40 字自动截断。
- [ ] **FIFO 队列与真人优先**：真人订单优先于未开始的街坊自主订单执行；街坊自主点单在队列 `> 1` 时不会抢占骑手。
- [ ] **室外骑车 / 进楼下车**：室外移动快照中 `vehicle === 'delivery_scooter'` 且移速加快；进入建筑（如数码大厦 2F / 3 号院 2F）后自动切为 `vehicle === null`。
- [ ] **动态追击与 45 秒保底签收**：目标移动时自动重算路径；模拟超时 45 秒时强制签收完成并推进下一单，队列不死锁。
- [ ] **送达闭环验证**：
  - 送达有手机街坊（如 `res_chen_hao`）：写入记忆库、好感提升、生成微聊致谢消息；
  - 送达无手机 `res_lele`：写入记忆库、**不**生成微聊消息；
  - 送达离线真人：骑手送至 `last_x/last_y/last_floor`，生成未读到餐记录，对方登录后可见且调用 `/api/delivery/ack` 后消红；
  - 给阿飞自己下单：取餐后正常自签收，不触发自追死循环。
