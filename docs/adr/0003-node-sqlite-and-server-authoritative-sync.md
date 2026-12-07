# Node 原生 SQLite 账号底座与客户端预测型服务端权威联机

status: accepted

M2 采用单一共享街区服，使用 Node 24 内置的 `node:sqlite`（`/data/town.db`，零 C++ 原生编译依赖）持久化 **Player Account**（`crypto.scrypt` 加盐密码哈希、花名、外套色系、上次下线坐标与楼层，支持 `.env` 可选 `INVITE_CODE` 注册门槛）与聊天记录（`chat_messages`），并以 HMAC-SHA256 Token 实施单点在线（后登录优雅踢出旧连接）。多人移动通过 `Socket.io` 采用「客户端本地预测 + 服务端复用 `packages/shared` 碰撞/限速校验 + 15Hz 快照广播 + 远端平滑插值」，兼顾公网延迟下的 WASD 零黏手手感与服务端权威一致性。同时刻意不提供「在线真人列表 / 一键找真人」功能，只保留视野内偶遇与附近/全街文字沟通，将「定向找人」留给 M3 的 AI 街坊（`Resident`）。

## Considered Options

- **引入 `better-sqlite3` 或 PostgreSQL**：Windows/Linux 跨平台易触发原生 C++ 编译或额外运维成本，而 `node:sqlite` 在当前 Node 24 环境开箱即用且可直接承接 M3 记忆库。
- **纯服务端驱动移动（客户端仅发按键）**：公网延迟 >80ms 时 WASD 明显顿挫，放弃。
- **在 M2 接入 WebRTC 实时开麦与在线找人列表**：无 TURN 服务器时跨网穿透不稳定且会与 M3 四川话 TTS 冲突；雷达找真人也会破坏老街区自然偶遇氛围，明确不做。
