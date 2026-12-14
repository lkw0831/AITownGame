# 街坊代理化改造方案（送审稿）

> 面向对象：审核本方案的 coding agent。读完这份文档应当能独立判断方案是否成立、哪里会出问题，而不需要额外上下文。
> 定稿依据：[ADR 0019](./adr/0019-resident-agent-react-loop.md)（决策记录）、[ADR 0018](./adr/0018-resident-field-of-vision.md)（视野）、[GLOSSARY.md](../GLOSSARY.md)（术语）。
> 本文是「前因后果 + 可实现细节 + 验收标准 + 留给审核者挑刺的点」，ADR 只记录结论与理由。

---

## 1. 前因：用户反馈链

用户（项目所有者）在实机游玩中按时间顺序报了这些问题，每一条都已定位根因并修掉或定下方案：

| # | 现象 | 根因 | 处置 |
|---|---|---|---|
| 1 | 群里 NPC 答非所问，每次同一句 | 根 `.env` 没配 `LLM_API_KEY`，后端走本地兜底文案 | 改用界面「模型」弹窗运行时配置，已接入 `deepseek-v4.1-flash` |
| 2 | 小陈、小宝、阿飞叠在一起 | 去地标 / 赴约时钉死一个坐标 | 改为「区域 + 随机落点 + 互相避让（1.5m）」 |
| 3 | 两个 NPC 没凳子却坐着 | `deriveInteractionSlots` 给每个地标门口派生座位，沙盘里那里没有椅子 | 沙盘模式不再从地标派生座位，只保留 12 张真实长椅 |
| 4 | 晓雨被叫出来，走到玩家面前就消失 | 站定后被判定为「室内隐身态」 | 已走出门 / 真人在 8m 内 / 正在跟随 → 绝不隐身 |
| 5 | 跟廖老板和晓雨同时说话，只有晓雨回 | 私聊只发给选中的人；「附近」只让最近的 1 人插话 | 改为大声说话时 12m 内全体听众各自判断是否相关 |
| 6 | 廖老板和小陈就站在晓雨面前，晓雨说没看到 | 对话提示词里根本没有「周围有谁」 | 新增视野通道（ADR 0018） |
| 7 | 夜晚太黑 | 路灯 24 根、点光源 6 盏 | 路灯 72 根、点光源 10 盏、探照灯 6 束、夜景提亮 |
| 8 | **NPC 像傻子一样站着不动、0 秒回话、不知道自己在哪** | **没有 per-agent 闭环：动作结果不回喂、感知是散装切片、唤醒靠全局轮转** | **本方案** |

第 8 条是本方案要解决的核心问题。用户原话（大意）：「agent 就是 llm + harness，一个 NPC 就是一个 agent，llm 是大脑，怎么给它配上感知小镇的 harness？能不能用 agent 的方式驱动单个 NPC？要用 ReAct 让 NPC 更像真人，但不能 token 爆炸，要靠前缀缓存把账单压住。」

---

## 2. 现状：代码事实（审核时请以此为准）

### 2.1 驱动方式

`backend/src/residentEngine.ts`

- 唯一仿真步进：[`setInterval(() => this.step(), 50)`](../backend/src/residentEngine.ts#L441)。`step` 本身不调 LLM，只推进位移并按各自间隔做检查。
- 分频轨道：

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
- LLM 调用的大头是**事件驱动**：真人当面说话、敲门、微信单聊、群 @、外卖。

### 2.2 大脑

`backend/src/llmClient.ts`

- [`chatJson`](../backend/src/llmClient.ts#L479-L515)：固定 `messages: [system, user]` 两条，`temperature 0.72`、`max_tokens 768`，并发队列最多 2（真人对话插队），失败/超时/429 走四川话本地兜底。
- [`buildSystemPrompt`](../backend/src/llmClient.ts#L573-L609)：人设 + 地图目录 + 《川渝街坊人情与认知宪法》，**内容稳定**（唯一能命中缓存的段）。
- [`generateDialogue`](../backend/src/llmClient.ts#L611-L760) 的 user prompt 顺序（**这是缓存被打碎的直接原因**）：

  1. `现实日期 | 小镇时间 | 你正在：区域（活动）` ← 每分钟变、随日程变
  2. 影院排片、心境、恋爱块、手机场景块
  3. 对话对象与关系
  4. 视野段落（ADR 0018，每帧不同）
  5. 检索记忆（每次按当前话语取 top-k）
  6. 最近几轮对话、本轮话语
  7. 赴约/跟随规则、联网查证规则 ← **静态**
  8. JSON schema ← **静态，却在最后**

- 决策是固定 JSON 字段，由引擎解析后执行：`speech`、`privateNote`、`memorySummary`、`importance`、`affinityDelta`、`faceDelta`、`addFavor`、`strongHumanRequest`、`commitPlace`、`commitDelayMinutes`、`commitActivity`、`followPlayer`、`stopFollow`、`moodShift`、`resolveObsession`、`endConversation`、`needSearch` / `searchQuery` / `lookupMode`、`bubbles`、恋爱相关字段。
- 其它调用：`generateIdleDecision`（90s 心跳用）、`generatePostSearchDialogue`（两段式联网查证）、`judgeNearbyRelevance`（一次调用批量判断所有听众）、`generateProactiveGroupOpener`。

### 2.3 感知

- **听觉**：真人在「附近」大声说话，12m（`CHAT_NEARBY_RADIUS_PX` = 480px，40px/m）内同楼层街坊全体成为听众，各自判断是否相关（`handleHumanNearbyChat`）。
- **视觉**：`backend/src/residentVision.ts`（纯几何）：视距 25m（打电话/托腮思考时 12m）、120° 正面锥、楼体遮挡（线段 vs 楼体 footprint）、7 个动作词、1Hz 扫描，结果存 `ResidentRuntime.sightings`。
- **真人 GPS**：`hooks.getPlayerPosition`（坐标 / 楼层 / 朝向 / 是否入座），用于召唤、跟随、赴约取点、问候。
- **自身状态**：时钟、所在区域、活动标签、心境（lifeState）、记忆检索。
- **缺口**：三处调用方各读各的切片（对话读视野段落、判断读听众名单、问候读 `sightings`）；动作结果不回喂。

### 2.4 记忆

每位街坊独立 SQLite 记忆库（`residentMemory.ts`）：按年龄段遗忘、关系账本（亲密度 / 面子 / 人情债）、心境与生活事件。

### 2.5 手脚

引擎侧执行器：`planResidentDestination`（A* 寻路）、`applyPlannedSteps`、`trySitAtPendingSlot`（入座）、`updateFollowers`（跟随，落点在玩家身后约 3.6m）、`maybeStrollInZone`（区域内踱步）、`scanProactiveGreetings`、`knockResidentOutdoors`、`isHiddenIndoors`（室内隐身态）。

### 2.6 网关实测（2026-12-14）

自建 OpenAI 兼容网关，模型 `deepseek-v4.1-flash`，配置存 `data-diorama/town.db` 的 `town_meta.llm_config`（**API key 明文存储，不要把 `data*/` 提交到公开仓库**）。

| 项目 | 结果 |
|---|---|
| 原生 function calling | **可用**：带 `tools` 的请求正确返回 `tool_calls` 与合法 JSON 参数 |
| 自动前缀缓存（367 token 相同前缀，连续 3 次） | 全部 miss（`prompt_cache_hit_tokens: 0`） |
| 自动前缀缓存（2118 token 前缀） | 第 2 次 `hit 1792 / miss 326`，单次费用 **0.16 → 0.03（约 1/5）** |
| 显式 `cache_control: {type:'ephemeral'}` | 无额外效果，自动缓存即可 |
| 计费字段 | `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens` / `credit`；`completion_thinking_tokens` 也会出现（模型自带思考 token，同样计费） |

**结论**：缓存门槛约 1k token；静态前缀必须够长且逐字节一致；易变内容必须排在最后。

---

## 3. 定稿方案

### 3.1 目标

让每个街坊成为 `LLM + harness` 的代理：**观察 → 思考 → 行动 → 看结果 → 记忆** 的闭环；反应和动作更像真人；token 与账单可控。

### 3.2 感知帧（Perception Frame）

每位街坊每帧一份统一快照，所有调用方（对话、相关性判断、问候、空闲决策、动作结果）都读它，不再各读各的切片。

建议字段：

```
time        小镇时钟文本（易变）
where       所在区域名 + 活动标签
body        是否在走路/奔跑/坐着/打电话/托腮思考
mood        心境摘要（lifeState 简版）
seen        视野里的人：姓名、距离 m、方位（正前方/斜前方）、动作、是否面朝自己   ← ADR 0018
heard       本帧新听见的话：说话人、内容、距离
phone       未读微聊条数 / 最新一条摘要
lastActions 上一轮动作的结果：成功 / 失败 / 被打断，附一句人话描述
commit      未完成的承诺（去哪、几点出发）
```

排序要求：**易变字段必须排在提示词最后**（见 3.6）。

### 3.3 显著性门控（0 token）

由规则计算「此刻是否值得思考」，超过阈值才调 LLM。触发源：

- 听见话（12m 内的大声说话 / 被点名）
- 视野里出现新人（`sightings` 集合变化）
- 承诺到点（`pendingCommitment.departAtMs`）
- 真人在 3m 内
- 手机有未读
- 发呆计时器到期（保留 90s 轮转作为兜底，避免冷门街坊永远不动）

阈值随状态浮动：**心情差 ×1.5、正在忙（送外卖 / 打电话）×2、恋爱高甜 ×0.7**。

### 3.4 ReAct 深度与思考回合（Episode）

- **默认单步**：一次调用产出「想法 + 动作，或什么都不做」。
- **多步回合只对与真人的互动开启**（当面搭话、被点名、手机单聊）：上限 **3 步或 45 秒**，结束写一条记忆摘要后开新回合。
- NPC 间偶遇、群聊破冰保持单步。
- 「什么都不做」是一等公民：现在流程是「先决定该说话，再去问模型」，改造后模型有权决定不回应。

### 3.5 动作工具（Action Tools）

协议：**优先原生 function calling**（实测可用）；网关不支持时退回 JSON 模拟（提示词里写工具表，模型返回 `{"think":"…","actions":[{"name","args"}]}`）。两种实现共用同一个动作执行层。

第一期 8 个工具，每个带耗时、执行结果回喂、可中断：

| 工具 | 参数 | 耗时 | 结果回喂示例 |
|---|---|---|---|
| `lookAt` 看向某人 | `who` | 0.3s | 「你转头看向廖老板」 |
| `stop` 停步 | — | 0.2s | 「你停下脚步」 |
| `turn` 转身 | `toward` | 0.3s | 「你转过身来」 |
| `walkTo` 走近某人 | `who`, `distM`（默认 2） | 按路程 | 「你走到了廖老板身边（2m）」/「那条路走不通」 |
| `nod` 点头 / 招手 | `who`, `kind` | 0.5s | 「你朝他点了点头」 |
| `phone` 掏手机查 | `query` | 2~5s | 查证结果摘要（沿用现有两段式联网查证） |
| `sit` 坐下 | `slotId?` | 1s | 「你坐下了」/「附近没有空位」 |
| `say` 开口说话 | `text`, `to?` | 反应延迟 | 气泡 + 聊天记录 |

**动作可中断**：被打断（被搭话 / 被点名）立即停下，结果回喂「你被廖老板叫住了，停下脚步」，并把「被打断」写进下一轮观察。

**中断优先级**：真人搭话 > 跟随真人 > 自主行为（踱步、作息、偶遇）。

### 3.6 提示词重排（缓存命中的关键）

所有调用统一成：

```
system  ← 全部静态：人设 + 宪法 + 工具表 + 输出格式；逐字节一致；长度 ≥ ~1k token
user    ← ① 稳定记忆摘要（低频更新）
          ② 易变观察：时间 / 位置 / 视野 / 听觉 / 本轮话语
          ③ 多步回合的追加历史（assistant 工具调用 + tool 结果）
```

- **稳定记忆摘要**：每 10 轮对话或每小时更新一次（取先到者），内容 = 关系印象 + 未结人情 + 最近 3 条高权重事件，≤ 200 字。
- **静态前缀不得随意改动**：改人设 / 规则 / 工具表会让全部街坊缓存失效，应批量低频改。
- 多步回合用**追加式 messages**（原生 tools 时是 `assistant.tool_calls` + `role: 'tool'`），不要每次重拼整段。

### 3.7 反应延迟

被点名 0.3~0.8 秒；闲聊 0.8~2.5 秒；需要想的问题先「嗯…」再答。延迟期间街坊应处于「正在做某事 / 正在想」的可视状态，不阻塞其它街坊。

### 3.8 两档模型

- `常规模型`：空闲决策、相关性判断、动作选择、NPC 间偶遇、群聊破冰。
- `对话模型`：与真人当面对话、手机单聊、恋爱 / 冲突关键节点。
- 界面：现有「模型」弹窗加**两个输入框**，保存即时热生效；常规模型留空时回退到对话模型。配置沿用 `town_meta.llm_config`（需要新增一个字段，注意旧配置兼容）。

### 3.9 预算闸门与决策日志

- 每街坊每小时 12 次、全局每分钟 30 次；超限后**只保留与真人的对话**，其余降级为 0 token 规则行为。
- 决策日志：每街坊保留最近 200 条（唤醒原因、显著性分、模型决定、动作结果），写 SQLite。调阈值、排查「他为什么突然不理我」全靠它。

### 3.10 不做的事

- **不做缓存保温**（给冷门街坊定期发极短请求）：20 人各每 4~5 分钟一次 ≈ 5 次/分钟，比现状贵约 7 倍，只为省首次 miss。
- **不把 0 token 自主神经层塞进 LLM**：生活导演、按小时作息、路人潮汐全部保留，代理循环只接管意识层。
- 不改 ADR 0018 的视野规则。

---

## 4. 实施顺序与验收

| 步骤 | 内容 | 行为是否变化 | 验收标准 |
|---|---|---|---|
| 1 | 提示词重排 + 稳定前缀 + 两档模型输入框 | 否 | 同一街坊连续两次调用，第二次 `prompt_cache_hit_tokens` 明显大于 0；账单单价下降 |
| 2 | 感知帧抽取 + 动作结果回喂 | 基本不变 | 街坊能说出「我到了 / 我坐下了 / 走不通」；三处调用方读同一份帧 |
| 3 | 动作工具层（原生 tools）+ 反应延迟 + 可中断 | 是 | 街坊会出现「愣一下→看向你→再开口」「掏手机→查完再说」「走一半被叫住停下」 |
| 4 | 显著性门控 + 预算闸门 + 决策日志 | 是 | 空闲时 LLM 调用频率可控；日志能解释每次唤醒 |

每步交付要求（项目规范）：`npm run typecheck` + `npm run build` 通过；**不新增、不运行单元测试**。

---

## 5. 风险与留给审核者挑刺的点

1. **缓存门槛与前缀长度**：实测 367 token 不命中、2118 token 命中 1792。system 段必须稳定 ≥ ~1k token。若工具表 + 规则 + 人设不足 1k，需要有意识地补充静态内容（而不是接受不命中）—— 请评估这一条是否值得。
2. **记忆摘要更新会失效缓存**：每小时一次是否可接受？是否应改为「只在关系/事件发生实质变化时更新」？
3. **思考 token 计费**：`completion_thinking_tokens` 会出现（实测 21），即模型自带推理也在计费。是否需要在网关侧关闭？多步回合会放大这一项。
4. **动作耗时与现有状态机的交互**：带耗时的动作会与 `thinking`、跟随、踱步、区域落点互相打断，中断优先级（真人搭话 > 跟随 > 自主）是否够用？是否需要显式的「当前动作」字段并写进快照给前端？
5. **显著性阈值的可解释性**：阈值浮动（心情差 ×1.5 等）会不会让街坊显得「忽冷忽热」？是否需要给玩家一个可见的理由（气泡里说「我在忙」）。
6. **两档模型的配置兼容**：旧配置只有单个 `model`，新增字段时如何回退；网关是否两个模型都可用（目前只确认了 `deepseek-v4.1-flash`）。
7. **预算闸门与体验**：每街坊每小时 12 次是否过紧？热门街坊在多人在线时可能不够，是否应改为「与真人相关不限流，自主行为限流」。
8. **原生 tools 与缓存**：多步回合的 `tool` 消息是追加式的，理论上缓存友好；但工具表放在 system 里，工具表一旦变更全量失效——工具表是否应与规则分离到不同段以便单独失效？
9. **并发**：LLM 队列最多 2 并发。20 个街坊在多人在线时排队会不会让「反应延迟」不可控？是否需要按显著性优先级排队。
10. **安全**：API key 明文存在 `data*/town.db`，请确认 `.gitignore` 覆盖。

---

## 6. 相关文件索引

- `backend/src/residentEngine.ts` —— 仿真步进、轨道调度、动作执行器、对话入口 `handleHumanTalk` / `handleHumanNearbyChat`
- `backend/src/llmClient.ts` —— 提示词拼装、`chatJson`、各 `generate*` 方法、批量相关性判断
- `backend/src/residentVision.ts` —— 视野几何（ADR 0018）
- `backend/src/residentMemory.ts` —— 记忆库、关系账本、心境
- `backend/src/lifeDirector.ts` —— 0 token 生活导演
- `backend/src/realtime.ts` —— socket 入口、玩家状态、`getPlayerPosition`
- `packages/shared/src/dioramaColliders.ts` / `dioramaWorld.ts` —— 沙盘楼体与碰撞数据
- `frontend/src/components/LlmSettingsModal.tsx` —— 模型配置弹窗（两档模型输入框要加在这里）
- `docs/adr/0018-resident-field-of-vision.md`、`docs/adr/0019-resident-agent-react-loop.md`
