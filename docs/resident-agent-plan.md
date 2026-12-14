# 街坊代理化改造方案（定稿）

> 定稿依据：[ADR 0019](./adr/0019-resident-agent-react-loop.md)（决策记录）、[ADR 0018](./adr/0018-resident-field-of-vision.md)（视野）、[GLOSSARY.md](../GLOSSARY.md)（术语）。
> 本文记录完整的前因后果、可实现细节、验收标准与已拍板的全部架构边界；ADR 0019 记录精炼结论与理由。

---

## 1. 前因：用户反馈链

用户在实机游玩中按时间顺序报了这些问题，每一条都已定位根因并修掉或定下方案：

| # | 现象 | 根因 | 处置 |
|---|---|---|---|
| 1 | 群里街坊答非所问，每次同一句 | 根 `.env` 没配 `LLM_API_KEY`，后端走本地兜底文案 | 改用界面「模型」弹窗运行时配置，已接入 `deepseek-v4.1-flash` |
| 2 | 小陈、小宝、阿飞叠在一起 | 去地标 / 赴约时钉死一个坐标 | 改为「区域 + 随机落点 + 互相避让（1.5m）」 |
| 3 | 两个街坊没凳子却坐着 | `deriveInteractionSlots` 给每个地标门口派生座位，沙盘里那里没有椅子 | 沙盘模式不再从地标派生座位，只保留 12 张真实长椅 |
| 4 | 晓雨被叫出来，走到玩家面前就消失 | 站定后被判定为「室内隐身态」 | 已走出门 / 真人在 8m 内 / 正在跟随 → 绝不隐身 |
| 5 | 跟廖老板和晓雨同时说话，只有晓雨回 | 私聊只发给选中的人；「附近」只让最近的 1 人插话 | 改为大声说话时 12m 内全体听众各自判断是否相关 |
| 6 | 廖老板和小陈就站在晓雨面前，晓雨说没看到 | 对话提示词里根本没有「周围有谁」 | 新增视野通道（ADR 0018） |
| 7 | 夜晚太黑 | 路灯 24 根、点光源 6 盏 | 路灯 72 根、点光源 10 盏、探照灯 6 束、夜景提亮 |
| 8 | **街坊像傻子一样站着不动、0 秒回话、不知道自己在哪** | **没有 per-agent 闭环：动作结果不回喂、感知是散装切片、动作与对话割裂、唤醒靠全局轮转** | **本方案** |

第 8 条是本方案要解决的核心问题：「agent 就是 llm + harness，一位街坊就是一个街坊代理，llm 是大脑，给它配上感知小镇与驱动身体的 harness；既要更像真人，又不能 token 爆炸，靠倒置前缀缓存与焦点调度把账单压住。」

---

## 2. 现状：代码事实（已核实）

### 2.1 驱动方式与实时同步

- 后端唯一仿真步进：`backend/src/residentEngine.ts` 的 `setInterval(() => this.step(), 50)`（50ms），不直接调 LLM，只推进移动并按分频轨道触发逻辑。
- 前端快照推送：`backend/src/realtime.ts` 以 20Hz（50ms）广播 `world:snapshot`，前端 `BoutiqueDioramaStage.ts` 对 `x/z`（`lerpK = dt * 8.5`）和 `yawRad`（`yawRate = 14`）做平滑插值。
- 现有分频轨道：

| 频率 | 做什么 | token |
|---|---|---|
| 每步（50ms） | 沿 A* 路径走路、赴约到点出发、外卖调度 | 0 |
| 1s | 视野扫描（ADR 0018）、主动问候 | 0 |
| 1.2s | 跟随真人 | 0 |
| 4s | 时钟广播 | 0 |
| 5s | 生活导演抽卡 + 按小时作息换地点（规则） | 0 |
| 14s | 街坊两两偶遇（站定且相距近的一对聊几句，8 分钟冷却） | 触发时 1 对 |
| 15s | 并坐约会 / 目击吃醋扫描 | 0 |
| **90s** | **宏观心跳：`macroCursor++` 轮转，只唤醒 1 位街坊**（同一人约 30 分钟一轮） | 1 次 |
| 3~5 分钟 | 群聊主动破冰 | 若干 |
| 12~18 分钟 | 恋爱私信 | 若干 |

- 两道休眠闸门：0 人在线 → `step` 直接 return；所有真人静止超过 `IDLE_DORMANCY_MS`（5 分钟）→ 所有 LLM 轨道停跑，只保留走路与 0 token 作息。
- 现有移动与姿态状态存在多个并行写点：`followTarget`、`pendingCommitment`、`deliveryOrder`（外卖骑手阿飞）、`seatSlotId`、`pendingSlotId`、`zone / nextStrollAt`、`actionPose`、`talkingUntil`。

### 2.2 大脑与全部 8 个 LLM 入口

`backend/src/llmClient.ts` + `backend/src/notesService.ts`：

- 现有 8 个调用入口：`generateDialogue`、`generatePostSearchDialogue`、`generateIdleDecision`、`judgeNearbyRelevance`、`generateProactiveGroupOpener`、`generateProactiveRomanceDm`、`generateStreetNote`、`generateStreetNoteComment`。其中 `judgeNearbyRelevance` 与笔记两个入口目前各自使用独立 `systemPrompt`。
- 并发队列 `maxConcurrent = 2`：虽有优先级排序，但**无法防止已发出的低优先级慢请求占满全部 2 个槽位**，从而阻塞真人搭话。
- 关闭思考参数：`DISABLE_THINKING_FIELDS` 已同时发送 `{ thinking: { type: 'disabled' }, enable_thinking: false, reasoning_effort: 'none' }`，但 `postChatCompletion` 中的 `strictNoExtraKeys` 在遇到任意 400/422 时会**一刀切删掉全部 3 个字段**并永久缓存，极可能是实测出现 `completion_thinking_tokens` 的直接原因。
- `generateDialogue` 的两处结构特征：
  1. **前缀缓存被打碎**：`buildSystemPrompt` 以单街坊人设开头（20 人互不共享前缀）；`user` 段第一行就是易变的 `现实日期 | 小镇时间 | 所在区域`，而静态规则和 JSON schema 反而排在最末尾。
  2. **重度玩法状态耦合**：一次 `DialogueDecision` 同时承担 20+ 个内在状态与玩法副作用字段——`privateNote`、`memorySummary`、`importance`、`affinityDelta`、`faceDelta`、`addFavor`、`strongHumanRequest`、`commitPlace/Delay/Activity`、`followPlayer`、`stopFollow`、`moodShift`、`resolveObsession`、`endConversation`、`needSearch / searchQuery / lookupMode`、`bubbles`、以及恋爱/告白/吃醋/约会/撮合字段。

### 2.3 感知、记忆与 3D 表现层现状

- **听觉**：12m（`CHAT_NEARBY_RADIUS_PX` = 480px）内同楼层街坊全体成为听众；私聊当前在 `r.thinking === true` 时直接拒收（返回「正在想怎么回你呢」）。
- **视觉**：`backend/src/residentVision.ts`（ADR 0018）：视距 25m（看手机/思考时 12m）、120° 锥角、视线遮挡、7 个动作词、1Hz 扫描。
- **记忆**：每位街坊独立 SQLite 街坊记忆库（`residentMemory.ts`）：按年龄段遗忘、人情关系账本（亲密度 / 面子 / 人情债）、心境状态与恋爱记录。
- **3D 表现层（`ResidentSnapshot` + `Avatar3D`）**：目前支持位移、`yawRad`（全身朝向）、`moving`、`seatSlotId`、`actionPose`（`'phone' | 'think' | null`）、`moodCue`、`vehicle`、`indoors`。**尚不支持独立的点头/招手/摇头手势动作**。

### 2.4 网关实测（2026-12-14）

自建 OpenAI 兼容网关，模型 `deepseek-v4.1-flash`，配置存 `data-diorama/town.db` 的 `town_meta.llm_config`（`.gitignore` 已覆盖 `data/town.db*`、`data-diorama/`、`data-glb/`、`.env`，顺手补一条 `data-*/` 防漏网）。

| 项目 | 结果 |
|---|---|
| 原生 function calling | **可用**：带 `tools` 的请求正确返回 `tool_calls` 与合法 JSON 参数 |
| 自动前缀缓存（367 token 相同前缀，连续 3 次） | 全部 miss（`prompt_cache_hit_tokens: 0`） |
| 自动前缀缓存（2118 token 前缀） | 第 2 次 `hit 1792 / miss 326`，单次费用 **0.16 → 0.03（约 1/5）** |
| 显式 `cache_control: {type:'ephemeral'}` | 无额外效果，自动缓存即可 |
| 计费字段 | `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens` / `credit`；`completion_thinking_tokens` 也会出现（Step 0 做单字段协商探针确认能否彻底关闭） |

---

## 3. 定稿设计

### 3.1 目标

让每位街坊成为 `LLM + harness` 驱动的**街坊代理**：**感知帧 → 反射与思考 → 具身动作执行 → 结果回喂 → 记忆结算** 的闭环；既保留现有恋爱、人情、外卖、手机微聊、执念与故事弧玩法完整无损，又让街坊反应像真人，且通过倒置前缀缓存、极简复合工具组与玩家焦点 LOD 把账单与延迟压住。

### 3.2 统一感知帧（Perception Frame）

每位街坊按需构造一份统一快照，所有街坊视角调用（对话、听众海选、问候、空闲决策、动作回喂）共用同一数据源，不再各读各的切片：

```
time        小镇时钟文本（易变，排在 user 末尾段）
where       所在区域名 + 活动标签 + 是否室内/骑车
body        当前物理状态（走路/奔跑/坐着/打电话/托腮思考）+ 当前执行中的动作
mood        心境与执念简版（lifeState）
seen        视野里的人：姓名、距离 m、方位、动作、是否面朝自己   ← ADR 0018
heard       本帧新听见的话：说话人、内容、距离、是否点名
phone       未读微聊条数 / 最新一条摘要
lastActions 上一轮动作的结果：成功 / 失败 / 被打断 / 目标已走远，附一句人话描述
commit      未完成的承诺（去哪、几点出发）或正在派送的外卖单
```

### 3.3 显著性门控（0 token）+ 玩家焦点 LOD + 硬直通铁律

1. **硬直通铁律（绝不静默装死）**：
   - 真人直接私聊、面对面点名、手机单聊/群 @、或近身（< 3m）面向搭话，**永久绕过显著性倍率与自主预算闸门**。
   - 心情差或正在忙时，真人搭话依然触发回复——情绪与忙碌体现在**回复态度与动作**上（例如「我现在烦着呢」「等哈，我先把这单送到」），绝不静默吞掉。
2. **玩家焦点 LOD（替代全镇 20 人 90s 无事件轮询）**：
   - **活跃关注圈（玩家周边 35~45m 内，通常 3~6 人）**：全开显著性门控，触发源为 12m 内大声说话、视野出现新人、真人在 3m 内、赴约到点、自主发呆计时到期。
   - **远端街区（超出活跃圈）**：完全交给 0 token 规则层（`lifeDirector`、按小时作息、路人潮汐），不跑定时 LLM 兜底；仅在手机未读 / 赴约到点 / 街坊大事件时唤醒。
3. **克制写实风的活跃节奏 + 冷却（Q6 定论）**：
   - 活跃圈内以克制写实为主：刚进入新街区、新面孔首次入眼、熟人或恋人擦肩时给予高权重触发一次自然反应（点头、顺口招呼、走近两步）；随后同批人进入 **3~5 分钟熟悉冷却**，避免吵闹复读。
4. **动态阈值倍率（仅作用于自主搭话、围观插嘴、路过主动招呼）**：
   - 心情差 ×1.5、正在忙（送外卖 / 打电话）×2、恋爱高甜 ×0.7。
5. **12m 当街大声说话的听众海选（Q3 定论）**：
   - 被点名者走**硬直通**免海选；
   - 其余 12m 内听众继续保留 1 次**常规模型批量海选（`judgeNearbyRelevance`）**，将其输入升级为读取各听众的统一感知帧，挑出 0~3 位相关听众后再各自唤醒街坊代理，防止广场多人抢话与瞬间并发爆炸。

### 3.4 极简复合工具组、双通道状态结算与真 ReAct 边界

- **极简复合原生工具组（Q7 定论，共 3 个工具，不依赖 parallel tool calling）**：
  协议优先原生 function calling，网关不支持时退回同构 JSON 模拟，共用同一个执行层。全镇 20 位街坊发送**完全相同的 3 个工具定义**（无手机街坊在个人设定里禁用 `phone_search` 并由执行器兜底拒绝，保住公共前缀字节一致）。

| 工具 | 角色 | 参数与行为 |
|---|---|---|
| `perform_turn` | **终结本轮（单次完成全部微动作 + 说话 + 即时结算）** | 一次下发有序 `actions` 列表（`stop / turn / gesture / walkTo / sit`）、可选 `speech` / `bubbles`（留空即“什么都不做”），以及实时玩法结算字段（见下）。常规回复 100% 锁定在 **1 次 LLM 调用**内，绝不退化成多轮乒乓。 |
| `phone_search` | **真多步 ReAct 工具（外部信息查询）** | `query` / `url`（2~5s，配合 `actionPose='phone'` 与口头过渡句），复用现有联网查证与读链接，把结果以 `role: 'tool'` 追加回喂进入下一轮思考。 |
| `walk_and_observe` | **真多步 ReAct 工具（具身走去查看，Q8 定论）** | `target`（人名或中文地标，**限制目标 ≤ 40m**）。到达后由 `ActionRunner` 回调采一帧新视野回喂同一思考回合做**单次续思**（单回合最多续思 1 次，超时 45s 或中途被打断自动作罢）。 |

- **双通道状态结算（Q1 定论，按实时性二分）**：
  - **随 `perform_turn` 同轮生效（实时可见字段）**：`speech / bubbles`、`followPlayer / stopFollow`、`commitPlace / Delay / Activity`、`strongHumanRequest`、`moodShift`、`resolveObsession`、`affinityDelta / faceDelta / addFavor`、`romance* / acceptConfession / sootheJealousy / acceptDateLandmark / matchmakeImpression`、`privateNote / memorySummary / importance`。
  - **异步交常规模型懒更新（低频总结字段）**：每位街坊的 200 字近期自身生活主线快照（见 3.7）。
- **思考回合（Episode）上限**：仅对与真人的互动开启多步思考回合，上限 **3 步或 45 秒**；街坊偶遇、群聊破冰保持单步；「什么都不做」（`perform_turn` 不含 `speech`）是一等公民。

### 3.5 统一动作执行器（ActionRunner）、中断合并与渠道约束

- **单槽状态机收口**：后端抽象一层 `ActiveAction` 仲裁器，统一托管 `route / yawRad / seatSlotId / actionPose / gesture` 的写入与取消回调，彻底收口现有 `followTarget`、`deliveryOrder`、`pendingCommitment`、`maybeStrollInZone` 之间的竞争。
- **中断优先级**：
  `真人直接交互 > 正在送外卖（可边送边简短回应，不硬停单） > 跟随真人 > 赴约赶路 / 正在通话 > 自主动作 > 区域踱步`
- **一期动作原语（由 `perform_turn.actions` 有序下发，单轮执行）**：

| 动作原语 | 参数 | 耗时 | 结果回喂示例 | 3D 渲染层 |
|---|---|---|---|---|
| `stop` | — | 0.2s | 「你停下脚步」 | 现有 `moving=false` |
| `turn` | `toward`（人名/地标） | 0.3s | 「你转身面向廖老板」 | 现有 `yawRad`（20Hz 平滑插值） |
| `gesture` | `kind: 'nod' \| 'wave' \| 'shake'` | 0.5s | 「你朝他点了点头/招了招手」 | **一期新增**：`ResidentSnapshot.gesture` + `Avatar3D` 轻量程序化骨骼动画（VRM 降级头/身微倾，Q5 定论） |
| `walkTo` | `target`, `distM`（默认 2） | 按路程 | 「你走到了廖老板身边（2m）」/「那条路走不通」 | 现有 A* 导航 |
| `sit` | `slotId?` | 1s | 「你坐下了」/「附近没有空位」 | 现有 `seatSlotId` |

- **并发追问：可中断 + 静默合并重试（Q2 定论）**：
  - 废除现有「正在想怎么回你呢」报错拒收；
  - 若街坊正在执行**未开口的动作**（如走近途中），新消息立刻中断动作并合并进新感知帧；
  - 若 **LLM 请求已在途**尚未吐词，静默缓存追问，借 `AbortController` 取消/作废旧结果，把未答旧句与新追问合并重发；
  - 若已经开口说完，则顺延进入下一轮。
- **移动/开口途中目标跑远止损（Q9 定论）**：
  - `walkTo(玩家)` 期间每 1.2s 动态刷新玩家坐标；
  - 一旦玩家跑出 **20m 外、切换楼层或下线**，立刻中止靠近，把「刚走过去对方已经走远了」写入 `lastActions`，并**取消尚未说出的当面台词**（绝不对空气隔空喊话）。
- **手机微聊频道收敛（Q4 定论）**：
  - 微聊（单聊 / 群聊）同样复用全镇共享前缀与统一感知帧，但身体姿势由 0-token 反射层自动切 `actionPose = 'phone'`；
  - 微聊频道只允许 `phone_search`、赴约 `walkTo` 与 `perform_turn`（支持 `bubbles` 分段发言与玩法结算），不触发面对面的 `stop / turn / gesture / sit`。

### 3.6 两阶段「0-token 反射 + 并行 LLM 推理」

把拟人反应节奏与 LLM 网络耗时重叠，而不是叠加：

- **Layer 0（0-token 身体反射，T+0.2~0.4s）**：真人点名或近身搭话时，引擎不等待 LLM 返回，立刻执行自然生理反应——停步或减速、平滑转身面向玩家、切入倾听/思考态；**与此同时并发发出 LLM 请求**。
- **Layer 1（LLM 返回后衔接）**：
  - 若 LLM 耗时 0.8~1.8s，返回后直接无缝执行 `actions` 剧本与开口；
  - 若 LLM 极快（< 0.6s），补齐最小自然间隔（点名 ≥ 0.5s，闲聊 ≥ 0.9s）；
  - 需要联网查证的复杂问题，先出简短口头过渡（「等哈我查一哈」+ `actionPose='phone'`）再走第 2 步 ReAct。

### 3.7 提示词倒置重排（全镇共享前缀优先）

所有街坊视角调用统一为以下字节布局：

```
system  ← ① [全镇 20 人 100% 字节一致的公共静态区，自然 ≥ 1.2k~1.5k token]
             成都九宫格风貌与地标名录 + 行为宪法 + 统一 3 工具定义与输出规范
          ② [单街坊静态档案，~300~500 token]
             人设 + 性格口癖 + 固定关系 + 认知与记忆留存规则（无手机等约束写在此处）
user    ← ③ [单街坊自身生活主线快照，≤ 200 字，每人 1 份（Q10 定论）]
             近期自身经历、未结人情与街坊近况（懒更新，跨说话人共享缓存）
          ④ [对话窗口冻结区]
             当前对话对象的人情关系账本 + 首轮检索记忆（连续对话窗口内冻结不抖动）
          ⑤ [易变感知帧]
             时间 / 位置 / 身体与当前动作 / 视野 / 听觉 / 手机未读 / 上轮动作结果 / 本轮话语
          ⑥ [多步思考回合追加历史]
             assistant.tool_calls + role: 'tool'（仅追加，不重拼前段）
```

- **核心收益**：公共区位于 `system` 最顶部，只要过去数分钟内小镇里任意街坊调用过同一模型，**其余 19 位街坊冷启动也能直接命中公共区前缀缓存**，自然突破 ~1k token 门槛、无需注水。
- **记忆快照懒更新策略**：仅在下次调用该街坊且距离上次更新超过 1 小时或新增高权重事件 ≥ 5 条时，异步交由常规模型刷新；连续对话窗口内保持冻结。
- **8 个入口归口**：梳理 `generateStreetNote` / `generateStreetNoteComment` 等入口，凡需街坊人设的尽量复用同一公共前缀头部。

### 3.8 两档模型、并发车道隔离与思考开关协商

- **按任务域划分两档模型（避免同街坊连续对话跨模型击穿前缀缓存）**：
  - `常规模型`（低价快模型）：`judgeNearbyRelevance` 听众海选、200 字记忆快照懒刷新、`generateStreetNote / Comment`、街坊偶遇/群聊破冰与低优自主决策；
  - `对话模型`（高质量模型）：真人面对面互动、手机私聊与群聊、高情绪/恋爱/冲突节点。
  - 配置项：在 `frontend/src/components/LlmSettingsModal.tsx` 增加「常规模型」输入框（留空自动回退到对话模型），存 `town_meta.llm_config`，连接测试同时校验两个模型。
- **并发车道隔离（Lane Reservation）**：
  - 废除全局共享的 `maxConcurrent = 2`，升级为隔离车道（默认总并发 4：**真人交互专用 2 槽 + 后台自主/笔记/偶遇共享 2 槽**），配合 `AbortController` 及时释放被追问取消的在途请求。
- **关闭思考参数按字段协商**：
  - 改造 `llmClient.ts` 的 `strictNoExtraKeys`：首次探测逐字段确认网关接受的关思考参数，不再因其中一个字段报 400 而把全部关思考字段删光。

### 3.9 预算闸门、决策日志与 `F9` 思维透视抽屉

- **预算闸门**：
  - 单街坊自主行为限流（6~12 次/小时，配合焦点 LOD 绰绰有余）+ 全局硬顶 30 次/分钟；
  - **真人交互既不被预算闸门拦截，也不扣减该街坊的自主额度**；超限仅将自主轨道降级为 0 token 规则层。
- **决策与缓存观测日志（SQLite，每位街坊保留最近 200 条）**：
  - 记录：唤醒原因、显著性分与倍率、是否命中焦点 LOD、选用模型、动作剧本与执行结果、`prompt_tokens`、`prompt_cache_hit_tokens`、`completion_thinking_tokens`、`latency_ms`。
- **`F9` 思维透视调试抽屉（Q5 定论）**：
  - Step 0 同步提供一个按 `F9` 呼出的极简只读前端抽屉，直接展示当前选中街坊的实时感知帧、动作队列、最近决策日志与前缀缓存命中率，方便实机边逛边调参。

### 3.10 不做的事

- **不做缓存保温**（给冷门街坊定时发空请求）：成本远高于省下的冷启动 miss。
- **不把 0 token 自主神经层塞进 LLM**：生活导演、按小时作息、路人潮汐全部保留。
- 不改 ADR 0018 的视野几何规则。

---

## 4. 实施顺序与验收

| 步骤 | 内容 | 行为是否变化 | 验收标准 |
|---|---|---|---|
| **Step 0** | 关思考字段单字段协商 + 并发车道隔离（2 真人 + 2 后台 + `AbortController`）+ SQLite 决策与缓存指标日志 + `F9` 只读透视抽屉 + `.gitignore` 补 `data-*/` | 否 | 后台跑闲逛/笔记时真人搭话无排队抖动；`F9` 抽屉实时可见 `cache_hit / thinking_tokens / latency_ms` |
| **Step 1** | 倒置提示词重排（全镇公共前缀 → 个人档案 → 自身主线快照 → 对话窗口冻结区 → 易变帧）+ 两档模型配置弹窗与连接校验 | 否 | 任意两位街坊先后发言，第二位首轮即命中公共前缀缓存（`prompt_cache_hit_tokens > 1000`）；单次成本显著下降 |
| **Step 2** | 统一感知帧 + 0-token 反射层 + 追问可中断/合并重试 + 玩家焦点 LOD 门控 + 硬直通与预算闸门 + 听众批量海选接入感知帧 | 是 | 玩家搭话出现自然停步转身再开口、连发追问不再报错拒收；远处街坊不空转调 LLM，玩家周边克制活跃；日志可解释每次唤醒 |
| **Step 3** | `ActionRunner` 单槽状态机收口 + 极简 3 工具（`perform_turn` / `phone_search` / `walk_and_observe`）+ 20m 跑远止损 + `ResidentSnapshot.gesture` 与 `Avatar3D` `nod/wave/shake` 骨骼动画 | 是 | 出现「停步→转身→招手→走近→开口」「掏手机查完再说」「走去 40m 内查看并回报」「玩家跑远止损不隔空喊话」；外卖/跟随/恋爱/微聊玩法无回归 |

每步交付要求（项目规范）：`npm run typecheck` + `npm run build` 通过；**不新增、不运行单元测试**。

---

## 5. 相关文件索引

- `backend/src/residentEngine.ts` —— 仿真步进、轨道调度、移动与坐姿、对话入口 `handleHumanTalk` / `handleHumanNearbyChat`
- `backend/src/llmClient.ts` —— 提示词拼装、并发车道、关闭思考协商、全部 LLM 生成方法
- `backend/src/notesService.ts` —— 街坊笔记与评论的 LLM 调用入口
- `backend/src/residentVision.ts` —— 视野几何（ADR 0018）
- `backend/src/residentMemory.ts` —— 街坊记忆库、人情关系账本、心境状态
- `backend/src/lifeDirector.ts` —— 0 token 生活导演
- `backend/src/realtime.ts` —— 20Hz 快照广播、socket 入口、玩家位置与聊天分发
- `backend/src/db.ts` —— `town_meta.llm_config` 读写与 SQLite 存储
- `packages/shared/src/residents.ts` / `dioramaWorld.ts` —— `ResidentSnapshot` 协议与社区风貌指南
- `frontend/src/engine/avatar3d.ts` / `frontend/src/diorama/BoutiqueDioramaStage.ts` —— 3D 人物插值、朝向与骨骼手势动画
- `frontend/src/components/LlmSettingsModal.tsx` —— 两档模型配置弹窗
- `docs/adr/0018-resident-field-of-vision.md`、`docs/adr/0019-resident-agent-react-loop.md`
