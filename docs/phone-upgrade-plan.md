# 幸福巷手机升级实施计划（安卓 Mini-OS + 真人共享群与私聊 + 离线红点）

> **交接说明**：本文档基于当前代码库现状（见 [ADR-0008](./adr/0008-town-phone-and-street-feed.md) 与 [TownPhone.tsx](../frontend/src/components/TownPhone.tsx)）编写，供接手开发直接按模块实施。
> **总体原则**：尽量拟人化，但不必机械照搬现实规则；能简化就简化，彻底清理被替换的旧逻辑，**不做历史兼容包袱**。

---

## 一、已锁定的产品与交互边界

1. **安卓 Mini-OS 定位**
   - 在现有右侧悬浮 `TownPhone`（快捷键 `P`，不阻塞 3D 走动）和 `PHONE_APP_REGISTRY` 基础上升级，**不是**服务器跑安卓虚拟机装 `.apk`。
   - 外观改为安卓风格虚拟桌面：顶部状态栏（时间 / 信号 / 电量 / 收起，去掉 iOS 灵动岛）、桌面图标网格、底部三大导航键（**返回 / 主页 / 切换**）。
   - 底部「切换」键做轻量最近应用切换（切回上一个 App 或展示最近打开卡片，切回桌面不丢当前会话和输入框草稿），不做重型多实例保活框架。
2. **通讯录、隐私与信任边界**
   - 联系人列表及建群/拉人选人页分为两组：**「街坊（NPC）」**（仍排除无手机的陈小乐 `res_lele`）与 **「镇上居民（全服已注册真人）」**。
   - 真人列表仅展示花名（`displayName`），重名不做额外区分。
   - **严格隐私边界**：不暴露真人是否在线、不暴露地图位置、**不做真人「正在输入…」提示和已读回执**（仅保留街坊的「正在输入…」）。
   - **直接信任模式**：离线真人可直接被拉进群或发起 1v1 私聊，不做进群确认、退群防拉回或拉黑机制。
3. **群聊权限、配额与可见性**
   - 允许建**纯真人群（0 NPC）**和**真人 + NPC 混合群**（除自己外至少选 1 位有手机街坊或真人）。
   - 每人最多**自己创建 3 个群**（`MAX_CUSTOM_GROUPS_PER_ACCOUNT = 3`），被他人拉进的群不计入这 3 个名额。
   - **群主**可改群名 / 拉人 / 踢人 / 解散；**群主只能解散，不能退群**（避免群主转让逻辑）。
   - **被拉进的真人成员**可随时自行退出该群；被踢或群解散时，在线成员实时移除该会话并弹轻提示。
   - **历史消息可见性**：新拉进群的真人**只看入群后的消息**（按 `joined_at` 过滤）。
4. **真人 1v1 私聊**
   - 支持已注册真人之间在微聊内 1v1 私聊，复用同一套联系人列表。
   - 双方共享同一规范化会话 ID，按查看者动态展示对方当前花名；绝不触发 NPC / LLM。
5. **统一群聊发言规则（官方大群 + 所有自建群完全一致）**
   - 显式 `@街坊` → 被 `@` 街坊必回（单轮最多 3 人）。
   - 显式 `@真人`（且未同时 `@街坊`）→ **哪怕消息带网址链接，NPC 也不抢话**。
   - 未 `@` 任何人：
     - 含 `http(s)://` 链接 → 最相关 1 位街坊实时抓网页并按人设总结。
     - 纯文本 → 默认 1 位街坊按话题自然接茬；当**多真人短时间连聊**时启用冷却/低概率节流，避免每句必插嘴。
     - 纯真人群（0 NPC）直接跳过 NPC 调度。
6. **离线消息与红点策略**
   - 离线消息落盘 SQLite，并持久化每位玩家对每个会话的已读水位，重登恢复红点。
   - **自建群与 1v1 私聊**：显示精确未读数字，计入手机/微聊总未读角标。
   - **官方大群「幸福巷一家亲」**：仅显示**无数字小红点**（不把总角标撑成 `99+`）。

---

## 二、共享类型与数据模型改造

### 1. `packages/shared/src/phone.ts`
- 扩展会话类型：
  ```ts
  export type PhoneThreadKind = 'public_group' | 'custom_group' | 'dm' | 'player_dm';
  ```
- 新增轻量真人联系人类型（严禁包含在线状态或坐标）：
  ```ts
  export interface PhonePlayerContact {
    accountId: string;
    displayName: string;
    outfitColor: OutfitColorId;
  }
  ```
- 扩展 `PhoneThread`：
  - `memberIds: string[]`：继续只存**街坊 ID**（保持语义清晰，避免人机 ID 混放）。
  - `playerMemberIds: string[]`：群内/私聊内的**真人账号 ID**（自建群含群主与所有被拉真人；`player_dm` 含双方 2 人；`public_group` / `dm` 可为空数组或按需填充）。
  - `playerMembers?: PhonePlayerContact[]`：携带对应真人的最新花名与色系，供前端渲染标题、成员列表与 `@` 快捷标签。
  - `unreadCount?: number`：针对当前查看者的未读消息数（`public_group` 仅用于判定是否显示小红点）。
- 新增规范化真人私聊 ID 生成函数：
  ```ts
  export function playerDmThreadIdFor(accountA: string, accountB: string): string {
    const [first, second] = [accountA, accountB].sort();
    return `pdm:${first}:${second}`;
  }
  ```

### 2. `backend/src/db.ts`（SQLite 表结构与查询）
- 在 `TownDatabase` 构造函数中新增两张表（直接建表，不做兼容垫片）：
  ```sql
  CREATE TABLE IF NOT EXISTS phone_thread_players (
    thread_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (thread_id, account_id)
  );
  CREATE INDEX IF NOT EXISTS idx_phone_thread_players_acc
    ON phone_thread_players(account_id, thread_id);

  CREATE TABLE IF NOT EXISTS phone_thread_reads (
    account_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    last_read_message_id INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, thread_id)
  );
  ```
- 核心 DB 方法改动：
  - `listRegisteredPhoneContacts(excludeAccountId?: string): PhonePlayerContact[]`：查询 `accounts` 返回 `id / display_name / outfit_color`（按 `display_name` 排序），**严禁返回密码、坐标或在线态**。
  - `listPhoneThreadsForAccount(accountId: string)`：
    - 返回 `public_group`、自己的 `dm`、自己作为群主或位于 `phone_thread_players` 中的 `custom_group` 与 `player_dm`。
    - 动态计算每条会话对当前账号的 `unreadCount`：统计 `phone_messages` 中 `id > last_read_message_id`、`sender_id != accountId` 且 `created_at >= joined_at`（若该会话存在 `joined_at`）的数量。
    - `player_dm` 的 `title` 动态取对方账号当前 `display_name`；`lastMessagePreview` 同样受 `joined_at` 过滤约束，避免列表页泄露入群前消息。
  - `getPhoneThreadForAccount(accountId: string, threadId: string)`：校验访问权（`public_group` 全员可读；`dm` 仅 `owner_account_id`；`custom_group` / `player_dm` 须在 `phone_thread_players` 中）。
  - `getPhoneMessagesForAccount(accountId: string, threadId: string, limit = 100)`：若为 `custom_group`，按该成员的 `joined_at` 过滤 `created_at >= joined_at`。
  - `createCustomGroup(ownerId, rawTitle, rawResidentIds, rawPlayerIds)`：
    - 校验 `owner_account_id = ownerId` 的自建群数量 `< 3`（被拉进的不计入）。
    - 过滤无效街坊（无手机）与不存在的玩家账号，自动去重并排除自己，要求 `residentIds.length + otherPlayerIds.length >= 1`。
    - 向 `phone_thread_players` 写入群主与所有受邀真人（`joined_at = now`）。
  - `updateCustomGroup(ownerId, threadId, patch)`：
    - 仅群主可改；允许更新 `title`、`residentIds`、`playerAccountIds`（群主始终保留在群内，校验除群主外至少还有 1 位街坊或真人）。
    - 对比旧真人成员集合，计算 `addedPlayerIds`（以 `now` 写入 `joined_at`）与 `removedPlayerIds`（删除成员行与已读行），并返回供上层推送。
  - `leaveCustomGroup(accountId, threadId)`：
    - 若 `accountId === thread.ownerAccountId`，直接报错拒绝（“群主只能解散群聊，不能退出”）。
    - 删除 `phone_thread_players` 与 `phone_thread_reads` 中该成员记录，并写入一条系统消息 `${displayName} 退出了群聊`。
  - `deleteCustomGroup(ownerId, threadId)`：
    - 返回解散前的 `playerMemberIds`（供上层广播移除通知），并级联删除 `phone_messages`、`phone_thread_players`、`phone_thread_reads` 与 `phone_threads`。
  - `ensurePlayerDmThread(accountId, targetAccountId)`：
    - 禁止与自己私聊；校验目标账号存在；使用 `playerDmThreadIdFor` 创建或复用会话，将双方写入 `phone_thread_players`（`joined_at = 0` 或 `now`）。
  - `markPhoneThreadRead(accountId, threadId, upToMessageId?)`：
    - 若未传 `upToMessageId`，取该会话当前最大 `phone_messages.id`；`UPSERT` 写入 `phone_thread_reads`（单调递增 `MAX(last_read_message_id, excluded.last_read_message_id)`）。
  - `getThreadPlayerAccountIds(threadId: string): string[]`：供实时多播使用。

---

## 三、REST API 与 Socket.io 实时同步

### 1. REST 接口（`backend/src/app.ts`）
| 接口 | 改动 / 新增说明 |
| :--- | :--- |
| `GET /api/phone/threads` | 返回 `{ ok, threads, streetFeed, contacts }`（`contacts` 为全服已注册真人列表，不含自己）。 |
| `GET /api/phone/threads/:id/messages` | 改为调用 `db.getPhoneMessagesForAccount(accId, thread.id, 100)`，自动按 `joined_at` 过滤；同时可顺手标记已读或由独立接口标记。 |
| `POST /api/phone/threads/:id/read` | **新增**：上报已读水位，更新 `phone_thread_reads`。 |
| `POST /api/phone/dm` | 扩展支持 `{ residentId }` 或 `{ playerAccountId }`；新建真人私聊时通过实时层通知对方（若在线）`phone:thread:upsert`。 |
| `POST /api/phone/groups` | 接收 `{ title, memberIds, playerMemberIds }`（`memberIds` 为街坊 ID），建群后向所有在线真人成员推送 `phone:thread:upsert`。 |
| `PATCH /api/phone/groups/:id` | 仅群主可用；接收 `{ title?, memberIds?, playerMemberIds? }`；更新后向保留/新增的在线成员推 `phone:thread:upsert`，向被踢出的在线成员推 `phone:thread:removed`（`reason: 'kicked'`）。 |
| `POST /api/phone/groups/:id/leave` | **新增**：非群主退群；向退群者推 `phone:thread:removed`（`reason: 'left'`），向其余在线成员推 `phone:thread:upsert` 与系统消息 `phone:message`。 |
| `DELETE /api/phone/groups/:id` | 仅群主可用；解散后向除群主外所有在线成员推 `phone:thread:removed`（`reason: 'disbanded'`）。 |

### 2. Socket.io 事件与多播改造（`backend/src/realtime.ts`）
- **初始同步**：`world:init` 中 `phoneThreads` 已带持久化 `unreadCount`，同时下发 `phoneContacts: PhonePlayerContact[]`；新玩家注册后可广播 `phone:contacts:update` 或在打开通讯录/建群页时刷新 `GET /api/phone/threads`。
- **推送封装升级**：
  - 将 `ResidentEngineHooks` 中的 `targetAccountId: string | null` 改为 `targetAccountIds: string[] | null`：
    - `null`：全服广播（`public_group`）；
    - `string[]`：遍历集合，向所有当前在线的玩家 Socket 多播。
  - **覆盖范围**：
    1. `phone:message`：玩家发消息、NPC 回复、系统退群/进群提示、**`publishFeedPost` 中的街坊私下吐槽 `privateVent`**（修复目前只推给 `grp.ownerAccountId` 的漏推问题）。
    2. `phone:typing`：仅街坊触发，按同样多播逻辑推给群内在线真人；**真人输入绝不发 `phone:typing`**。
    3. `phone:thread:upsert`：下发针对**接收者视角**组装好的 `PhoneThread`（确保 `player_dm` 标题和 `unreadCount` 各自正确）。
    4. `phone:thread:removed`：payload `{ threadId, title, reason: 'kicked' | 'disbanded' | 'left' }`。
- **可选 Socket 事件**：增加 `phone:read`（`{ threadId, lastReadMessageId? }`）供前端查看活跃会话收到新消息时低成本推进已读水位。

---

## 四、统一群聊路由、NPC 防抢话与并发锁修复（`backend/src/residentEngine.ts`）

### 1. 统一路由逻辑（`public_group` 与 `custom_group` 走完全同一套函数）
1. **快速跳过**：
   - `thread.kind === 'player_dm'` → 直接返回，绝不调用 NPC / LLM。
   - `thread.memberIds.length === 0`（纯真人群）→ 直接返回。
2. **显式 `@` 解析**：
   - **显式 `@街坊`**：沿用现有街坊昵称/全名匹配（单轮最多 3 人）。
   - **显式 `@真人`**：匹配 `@<花名>`（`custom_group` 匹配群内其他真人成员；`public_group` 匹配已注册其他真人或近期群内发言真人花名）。
3. **响应优先级**：
   - 若命中显式 `@街坊` → 被 `@` 街坊必回（最多 3 人）。
   - 否则若命中显式 `@真人` → **返回空数组，NPC 不抢话**（即使消息中包含 URL 也不抢话）。
   - 否则（未 `@` 任何人）：
     - 若含 `http(s)://` URL → 按领域相关性挑选 **1 位**街坊抓网页总结。
     - 若纯文本：
       - 判断是否处于**多真人连聊窗口**：统计该群最近消息中是否有 ≥2 位不同真人在近 60 秒内连续发言，且距上次街坊在该群发言不足 45 秒（常量可集中配置，如 `MULTI_HUMAN_NPC_COOLDOWN_MS = 45_000`）。
       - 若在多真人连聊冷却期内 → 默认潜水，或仅以较低概率（如 `20%`）由 1 位街坊简短接茬，避免每句必插嘴。
       - 否则 → 按现有本地相关性/心境/活跃度打分选 **1 位**街坊自然接茬。
4. **群成员上下文补齐**：
   - 传给 `llm.generateDialogue` 的 `phoneContext.groupMemberNames` 同时拼入群内街坊昵称与真人成员花名，避免 NPC 误以为群里只有发消息的那一个人。

### 2. 修复 `activePhoneThreads` 并发吞消息
- 现状问题：[residentEngine.ts](../backend/src/residentEngine.ts#L1234-L1235) 在 `activePhoneThreads.has(thread.id)` 时直接 `return []`，多人同时发消息时后发者的 `@街坊` 会被静默吞掉。
- 简化修复方案（轻排队，不引入重型消息队列）：
  - 每个 `thread.id` 维护一个 `pendingPhoneTrigger: Map<string, PendingTrigger>`（最多缓存 1 条待处理触发）。
  - 当前线程正在生成回复时收到新消息：
    - 若新消息包含显式 `@街坊` 或网址，或当前无 pending，则写入/覆盖 `pendingPhoneTrigger`（显式 `@街坊` 优先不被普通闲聊覆盖）。
  - `dispatchPhoneReplies` 的 `finally` 块释放锁后，若发现存在 `pendingPhoneTrigger`，立即取出再跑一轮（读取最新 `recentMsgs` 上下文）。

---

## 五、前端安卓 Mini-OS 与微聊 UI 升级

### 1. 安卓 Mini-OS 手机壳（`frontend/src/components/TownPhone.tsx`）
- **顶部状态栏**：替换原 iOS 灵动岛胶囊，改为左侧虚拟时钟 + 右侧信号/Wi-Fi/电量图标与收起按钮（`X`）。
- **桌面（`home`）**：沿用现有 `PHONE_APP_REGISTRY` 图标网格与角标，保持后续挂接新 App 零侵入。
- **底部安卓三大导航键**（替换原底部小白条）：
  - **返回（◀）**：按当前层级逐级回退：`recentSwitcher` → 关闭；`groupFormMode !== 'none'` → 返回聊天/列表；`activeThread` → 返回会话列表；`activeApp !== 'home'` → 返回桌面；已在桌面则收起手机。
  - **主页（●）**：切回 `activeApp = 'home'`，**不清空** `activeThreadId` 和 `inputText`（再点进微聊可无缝继续刚才的聊天）。
  - **切换（■）**：维护轻量 `recentApps: PhoneAppId[]`（打开过哪些 App），点击弹出紧凑的最近任务卡片层（或只有 2 个 App 时支持一键切到上一个 App / 清除），不引入复杂多实例框架。

### 2. 微聊功能改造（`TownPhone.tsx` + `frontend/src/App.tsx` + `frontend/src/api.ts`）
- **通讯录 Tab**：
  - 上半区「街坊（NPC）」（保留熟络度、无手机置灰、`发消息`）；
  - 下半区「镇上居民」（全服已注册真人，只展示花名 + 外套色标头像 + `发消息`，**不展示在线状态或位置**）。
- **建群 / 群设置表单**：
  - 选人列表分为「街坊」和「镇上居民」两组；允许选 0 位街坊（纯真人群），只需总选人数 ≥ 1。
  - 顶栏配额计数仅统计 `t.kind === 'custom_group' && t.ownerAccountId === selfAccountId`（被拉进的群不占 `3/3` 名额）。
  - **群设置页按角色区分**：
    - 群主：可改群名、勾选/取消街坊与真人成员、底部显示「解散并删除该群聊」；
    - 非群主成员：只读查看群名与全部成员列表，底部显示「退出该群聊」。
- **聊天页增强**：
  - 群人数显示为 `memberIds.length + playerMemberIds.length`（官方大群按街坊数或显示“全街”）。
  - 输入框上方 `@` 快捷标签栏同时展示群内街坊与群内其他真人花名（排掉自己）。
  - 真人头像色采用其 `outfitColor` 映射色（复用现有外套色盘），不展示真人输入状态。
- **红点与状态同步（`App.tsx`）**：
  - `phoneUnreadByThread` 改为以服务端返回的 `thread.unreadCount` 初始化，收到新消息且未在当前查看该会话时前端 `+1`；点开会话或当前正在查看该会话收到新消息时，调用已读接口清零。
  - **角标规则**：
    - 会话列表里：`public_group` 未读 > 0 显示小圆红点（无数字），其余会话显示数字角标；
    - 顶部栏手机按钮与桌面「微聊」图标：统计所有**非官方大群**的未读数字之和；若数字为 0 但官方大群有未读，则显示无数字小红点。
  - 监听 `phone:thread:upsert`（新增/更新会话列表，保持官方大群置顶）与 `phone:thread:removed`（移除会话及缓存消息；若正好停留在该群，退回列表并 `showToast` 提示“你已被移出群聊 / 群聊已被群主解散”）。

---

## 六、实施顺序建议

1. **Step 1（共享类型 + DB 层）**：改 `packages/shared/src/phone.ts` 与 `backend/src/db.ts`，跑通数据库单测。
2. **Step 2（实时推送 + REST + 统一群路由）**：改 `backend/src/residentEngine.ts`、`backend/src/realtime.ts`、`backend/src/app.ts`，补齐多播、防抢话节流与并发排队。
3. **Step 3（前端接口与安卓 Mini-OS）**：改 `frontend/src/api.ts`、`frontend/src/App.tsx`、`frontend/src/components/TownPhone.tsx`。
4. **Step 4（单元测试与文档同步）**：补充 `backend/src/__tests__/phone.test.ts`，同步更新 [docs/adr/0008-town-phone-and-street-feed.md](./adr/0008-town-phone-and-street-feed.md)。

---

## 七、单元测试与验收清单（`backend/src/__tests__/phone.test.ts`）

交接实现完成后，需确保原有测试与以下新增测试全部通过（执行 `npx vitest run`）：

- [ ] **建群配额与权限**：A 建满 3 个群后无法再建第 4 个；A 拉 B 进群后，B 仍可自己新建 3 个群；非群主调 `PATCH`/`DELETE` 返回 400/403；群主调 `/leave` 被拒绝；被拉成员调 `/leave` 成功退出且其余成员收到系统消息。
- [ ] **纯真人群**：允许 0 NPC 建群；纯真人群发普通消息和 URL 均不触发 LLM 调用。
- [ ] **入群历史隔离（`joined_at`）**：A 在群里发消息后，再拉 B 进群，B 拉取消息列表**看不到**入群前的消息，但能看到入群后的新消息。
- [ ] **真人 1v1 私聊**：A 给 B 发私聊与 B 给 A 发起私聊命中同一个 `pdm:` 会话 ID；双方看到的 `title` 分别为对方花名；不触发 LLM。
- [ ] **离线消息与已读红点**：B 离线时 A 在群里和私聊发消息，B 重新拉取 `/api/phone/threads` 获得正确 `unreadCount`；B 上报已读后 `unreadCount` 归零；`public_group` 未读标记正确。
- [ ] **统一群聊路由与并发**：
  - 混合群与官方大群中，显式 `@真人`（含带 URL）时 NPC 不抢话；
  - 显式 `@街坊` 时被 `@` 街坊必回；
  - 多真人连聊冷却期内普通发言不触发 NPC 刷屏；
  - NPC 回复生成期间有新的显式 `@街坊` 消息到来时，不会被 `activePhoneThreads` 静默丢弃。
- [ ] **隐私边界校验**：`/api/phone/threads` 返回的 `contacts` 与 `playerMembers` 中不包含在线状态与地图坐标。
- [ ] **实时多播**：群主拉人、踢人、改名、解散及 NPC `privateVent` 私下吐槽均能通过 Socket 同步到群内其他在线真人。
