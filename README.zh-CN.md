<div align="center">

# 🏮 AITownGame · 成都烟火社区 3D AI 小镇

**一个开源的 3D 实时多智能体生活社区：20 位由大语言模型驱动的成都街坊在 300×300m 微缩街区中自主漫步、真实视线感知、群聊吃瓜、派送外卖，并与真人玩家实时互动。**

<p>
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

<p>
  <a href="#-为什么选择-aitowngame">同类对比</a> ·
  <a href="#-核心引擎20-位具身街坊如何跑得又快又省">核心引擎</a> ·
  <a href="#-认识这-20-位成都街坊与九宫格街区">20 位街坊</a> ·
  <a href="#-实机截图">实机画廊</a> ·
  <a href="#-系统架构">系统架构</a> ·
  <a href="#-快速启动">快速启动</a> ·
  <a href="#-路线图">路线图</a>
</p>

<p>
  <a href="https://github.com/lkw0831/AITownGame/actions/workflows/ci.yml"><img src="https://github.com/lkw0831/AITownGame/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/lkw0831/AITownGame/releases"><img src="https://img.shields.io/github/v/release/lkw0831/AITownGame?include_prereleases&color=f59e0b" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-blue.svg" alt="License: AGPL-3.0" /></a>
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Three.js-0.187_+_VRM-000000?logo=threedotjs&logoColor=white" alt="Three.js + VRM" />
  <img src="https://img.shields.io/badge/React-19_+_Vite_6-61DAFB?logo=react&logoColor=111" alt="React 19" />
  <img src="https://img.shields.io/badge/Node.js-24_原生_SQLite-339933?logo=node.js&logoColor=white" alt="Node.js 24 原生 SQLite" />
  <img src="https://img.shields.io/badge/Socket.IO-20Hz_实时同步-010101?logo=socketdotio&logoColor=white" alt="Socket.IO 20Hz" />
  <img src="https://img.shields.io/badge/LLM-双档_ReAct_+_前缀缓存-10A37F?logo=openai&logoColor=white" alt="双档 ReAct + 前缀缓存" />
</p>

<img src="./docs/screenshots/01-diorama-day.png" alt="AITownGame — 成都烟火社区 300x300m 3D 程序化微缩沙盘（晴日全景）" width="100%" />

<table>
  <tr>
    <td align="center" width="25%"><strong>👥 20 位具身街坊</strong><br/><sub>8–72 岁跨代际 · 真实邻里关系网</sub></td>
    <td align="center" width="25%"><strong>🏙️ 300×300m 程序化 3D</strong><br/><sub>无百兆场景模型 · 普通核显流畅跑</sub></td>
    <td align="center" width="25%"><strong>⚡ 200–400ms 零延迟感</strong><br/><sub>0-Token 脊髓反射 + 双档 ReAct</sub></td>
    <td align="center" width="25%"><strong>🔑 零 Key 开箱畅玩</strong><br/><sub>原生 SQLite 免编译 · 界面热配模型</sub></td>
  </tr>
</table>

</div>

---

## ⚔️ 为什么选择 AITownGame？

市面上大多数 AI 小镇项目要么是 2D 像素点阵加固定气泡，要么是响应慢、Token 消耗高、难自托管的回合制实验品。**AITownGame** 以**成都烟火社区**的真实市井日常为灵感，专注打造一个**真机流畅可玩、低成本可自托管、架构完全透明的 3D 实时多智能体社区**：

| 对比维度 | 传统 AI 小镇演示 | 🏮 AITownGame |
| --- | --- | --- |
| **3D 画面与硬件门槛** | 2D 贴图，或依赖数百 MB 外部场景模型，核显卡顿 | **300×300m 九宫格纯 Three.js 程序化沙盘** + 轻量 VRM 骨骼；Intel 核显也能流畅跑，内置清晨/午后/黄昏/夜晚与晴/雨后/细雨实时光影 |
| **交互响应手感** | 搭话后 NPC 原地僵直 3–8 秒等模型返回 | **0-Token 脊髓反射**（200–400ms 立即停步转身）+ **真人/后台隔离并发车道** + `AbortController` 追问静默打断合并 |
| **智能体具身行动** | 只吐文字气泡，身体与环境割裂 | **3 工具具身 ReAct**：支持串联手势（点头/挥手/摇头）、A* 走动落座、掏手机 `phone_search` 联网查证、`walk_and_observe` 先走近看清再回复 |
| **Token 成本与缓存** | 单一贵模型驱动全镇，每轮重复计费完整上下文 | **双档模型路由**（便宜高速模型跑自主生活，强模型专攻真人聊天）+ **倒置前缀缓存**让 20 位街坊跨人共享全镇静态 KV Cache |
| **社区生活生态** | 孤立的 1v1 聊天框 | 完整 **小镇手机**（微信大群/私聊、`@点名`、发链接读网页）、小红书风 **街坊笔记**、骑手实景派送 **淘金闪购外卖**、分龄 **川话/普通话 TTS** |
| **部署与可观测性** | 黑盒 Prompt，需外接数据库或 C++ 本地编译 | **Node 24 内置 `node:sqlite`** 零编译开箱即跑 + 内置 **`F9` 街坊思维透视抽屉**（实时视线感知帧、缓存命中率、预算与逐轮决策日志） |

---

## 🧠 核心引擎：20 位具身街坊如何跑得又快又省？

想在普通服务器上把 20 个实时 3D LLM 智能体跑得既聪明又不烧钱，关键在于把 **Prompt 缓存布局、具身工具设计、并发调度** 当作核心系统工程来做：

### 1. 倒置 Prompt 前缀缓存（20 人跨角色共享 KV Cache）

每一轮思考请求严格按**「最静态 → 最易变」**自顶向下排布上下文，最大化命中上游 Prompt Prefix Cache，显著压降 Token 账单与首字延迟：

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ [system] ① 全镇字节级一致静态块（20 位街坊 100% 共享）                        │
│            九宫格社区导览 · 认知与人情宪法 · 统一 3 工具 Schema 与输出规范     │  ◄─ 全镇跨人共享命中
├────────────────────────────────────────────────────────────────────────────┤
│ [system] ② 单街坊静态档案                                                   │
│            性格 · 说话风格 · 固定亲友关系 · 分龄记忆衰减与不用手机约束         │  ◄─ 单人长时缓存命中
├────────────────────────────────────────────────────────────────────────────┤
│ [user]   ③ 个人 200 字生活主线摘要快照（后台 routine 模型惰性异步刷新）        │
│          ④ 对话窗口冻结尾档（对方关系账本 + 初始检索记忆）                     │  ◄─ 会话窗稳定命中
├────────────────────────────────────────────────────────────────────────────┤
│ [user]   ⑤ 易变感知帧（当前时间 · 真实 3D 视线遮挡 · 听见的话 · 姿态状态）     │
│          ⑥ 追加式多步工具返回历史（单回合 45s / 最多 3 步上限）                │  ◄─ 仅增量计费
└────────────────────────────────────────────────────────────────────────────┘
```

### 2. 极简 3 工具具身 ReAct 闭环

全部 20 位街坊共用同一套 3 工具协议（兼容原生 Function Calling 与无工具接口的 JSON 仿真降级）：

| 工具名 | 类型 | 街坊能做什么 |
| --- | --- | --- |
| `perform_turn` | 终结动作 | 在单次原子回合中串联有序肢体动作（`stop` / `turn` / `gesture` / `walkTo` / `sit`）、当面发言或发手机气泡，并同步结算心情、执念、亲密度、面子值、人情账、心动关系、小本本与情节记忆。 |
| `phone_search` | 异步 ReAct | 掏手机实时联网查证，或打开真人发来的网页链接精读——查询前自动先说一句自然过渡语（如 *“莫急，我掏手机帮你搜一下哈”*），查完再带人设总结回复。 |
| `walk_and_observe` | 异步 ReAct | 先通过 A* 寻路真实走过去（40m 内）凑近观察目标人物或地标，抵达后基于最新视野感知帧继续思考再开口。 |

### 3. 双档模型路由、玩家聚焦 LOD 与单槽仲裁

- **双档模型路由**：`routine` 档用高速低价 Flash 模型驱动 NPC 自主漫步、12m 大声喊话批量海选、街坊笔记与记忆摘要；`chat` 档可随时在右上角 **「模型」** 弹窗独立热配更强模型，专攻真人当面与手机对话。
- **玩家聚焦 LOD 与预算闸门**：用围绕在线玩家 42m 半径的显著性聚焦圈 + 单人冷却 + 滑动窗口自主预算取代盲目全镇轮询；**真人主动搭话 / `@点名` / 私聊永远硬直通，绝不限流也不扣自主预算**。
- **单槽 `ActionRunner` 仲裁器**：严格按 6 级优先级仲裁全身动作（`真人直接交互 > 正在送外卖 > 跟随真人 > 赴约/通话 > 自主动作 > 区域踱步`），带 1.2s 移动目标动态重算与 >20m 走远止损，彻底杜绝动作打架。

---

## 👥 认识这 20 位成都街坊与九宫格街区

每位街坊都有自己的真实住址、24 小时作息表、分龄记忆窗口和持续演化的邻里人情账，不只是站桩对话机器人：

| 街坊 | 年龄 | 社区角色 | 关系网与烟火看点 |
| --- | :---: | --- | --- |
| **张嬢嬢（张淑芬）** | 58 | 退休会计 · 院坝情报中心 | 8 岁乐乐的外婆；全社区物价与八卦最灵通，最讲邻里人情面子 |
| **王老板（王建国）** | 54 | 老王茶馆掌柜 · 资深麻友 | 圆滑热心的和事佬，白天泡蒙顶甘露、深夜常约老街坊吃老火锅 |
| **周片警（周明）** | 36 | 社区派出所片区民警 | 日常在中心广场巡逻、调解邻里摩擦，还在群里发反诈便民提醒 |
| **骑手阿飞（陆飞）** | 25 | 淘金闪购专送骑手 | 九宫格活地图；你在小镇手机点外卖，他会真骑电瓶车送上门 |
| **程序员小陈（陈浩）** | 29 | 科创办公楼后端工程师 | 熬夜修完慢查询 Bug 就奔老成都火锅涮毛肚，再去小酒馆听民谣 |
| **沈薇** | 33 | 西街小酒馆老板娘 | 前独立民谣乐手；白天爱去长野书局找老友老谭聊黑胶，晚上守店弹唱 |
| **乐乐（陈小乐）** | 8 | 锦官小学二年级学生 | 张嬢嬢外孙、何老师学生；放学爱在院坝追流浪橘猫，最怕写作业 |
| **吴婆婆（吴秀兰）** | 72 | 退休中学老教师 | 每天早市准时挑嫩菜，说一口温润慈祥的老成都川话 |

<details>
<summary><strong>📋 展开查看全部 20 位街坊完整名录与九宫格（B1–B9）街区导览</strong></summary>

#### 20 位成都街坊完整名录（10 男 / 10 女 · 8–72 岁）

1. **张淑芬（张嬢嬢）** · 58 岁女 · 退休会计 · 院坝情报中心
2. **王建国（王老板）** · 54 岁男 · 老王茶馆老板
3. **李明远（李大夫）** · 64 岁男 · 北街社区卫生服务站老中医
4. **周明（周片警）** · 36 岁男 · 社区派出所社区民警
5. **林晓雨（晓雨）** · 26 岁女 · 文创办公楼品牌策划
6. **陈浩（程序员小陈）** · 29 岁男 · 文创办公楼后端工程师
7. **赵敏（赵姐）** · 41 岁女 · 万象生活广场生鲜超市主管
8. **刘强（刘大爷）** · 67 岁男 · 退休老厂工人 · 院坝资深牌友
9. **孙婷（小孙柜员）** · 24 岁女 · 成都农商银行社区支行柜员
10. **吴小宝（冰粉小宝）** · 21 岁男 · 太平洋影城兼职 · 冰粉三轮车摊主
11. **陈小乐（乐乐）** · 8 岁男 · 锦官小学二年级 · 张嬢嬢外孙
12. **陆飞（骑手阿飞）** · 25 岁男 · 淘金闪购专送骑手
13. **廖大川（廖老板）** · 38 岁男 · 老成都火锅掌柜
14. **谭文博（老谭）** · 46 岁男 · 南巷长野书局与黑胶主理人
15. **赵小满** · 16 岁女 · 高一学生 · 赵姐女儿
16. **唐糖** · 28 岁女 · 南巷「爱转角」花艺咖啡店主 · 晓雨闺蜜
17. **沈薇** · 33 岁女 · 西街小酒馆老板娘 · 前民谣乐手
18. **何佳宁（何老师）** · 35 岁女 · 锦官小学语文老师 · 乐乐班主任
19. **陈桂芳（陈二姐）** · 51 岁女 · 综合农贸市场卤菜鲜肉摊主
20. **吴秀兰（吴婆婆）** · 72 岁女 · 退休老教师 · 社区老住户

#### 九宫格 300m × 300m 社区街区导览（B1–B9）

- **B1 西北 · 科创办公区**：12 层天府科创中心写字楼（1 楼含农商行网点）、极速图文打印、轻食小吃与雕塑水景广场。
- **B2 正北 · 万象影城商圈**：锦城万象汇商场、太平洋 IMAX 影城灯箱与甜心法式蛋糕坊。
- **B3 东北 · 音乐人文广场**：蓉城现代音乐厅、竹韵茶社、知行独立书店与四季阳光花店。
- **B4 正西 · 农贸便民街**：拱顶成都综合农贸市场、老街理发店、暖心母婴生活馆、老张五金建材、福利彩票店与聚宝斋典当行。
- **B5 正中 · 街角活力区**：露天灯光篮球场、樱花喷泉口袋公园、云朵咖啡烘焙与 24H 邻里便利店。
- **B6 正东 · 成都美食与超市街**：老成都火锅、正宗宜宾燃面、乐山跷脚牛肉、冰粉糖水·锅盔·冷锅串串铺与惠民大型生鲜超市。
- **B7 西南 · 教培退台住区**：启明星综合教培中心、文具蛋糕铺与 5 层向阳退台花园公寓。
- **B8 正南 · 院落住宅区**：7 层梧桐公寓双子楼、南巷一号/二号院红砖米白洋房，以及沿街中医大药房、萌宠生活馆、干洗店与幸福快递驿站。
- **B9 东南 · 滨水慢跑公园**：环湖红色塑胶慢跑道、木栈桥、垂柳湖面与大拱顶体育馆。

</details>

---

## 📸 实机截图

<table>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/02-diorama-night-rain.png" alt="夜晚细雨氛围" />
      <p align="center"><strong>动态夜晚与细雨氛围</strong><br/>湿润沥青反光、飘落雨丝、发光 IMAX 影城灯箱与暖色路灯光晕</p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/03-town-phone-dusk.png" alt="黄昏街景与小镇手机" />
      <p align="center"><strong>黄昏光影与小镇手机社交</strong><br/>邻里微信群实时八卦播报、街坊笔记直达链接与多人聊天面板</p>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <img src="./docs/screenshots/04-agent-inspector-f9.png" alt="F9 街坊思维透视观测抽屉" />
      <p align="center"><strong><code>F9</code> 街坊思维透视（只读观测抽屉）</strong><br/>实时查看视线感知帧、双档 Prompt Cache 命中统计、自主调用预算与当面近距离对话</p>
    </td>
  </tr>
</table>

---

## 🏗️ 系统架构

```mermaid
flowchart LR
  subgraph Client["前端 (React 19 + Three.js + VRM)"]
    Stage["BoutiqueDioramaStage<br/>300m 九宫格程序化沙盘"]
    HUD["摆龙门阵 / 小镇手机 / 街坊笔记<br/>双模型配置弹窗 / F9 观测抽屉"]
  end

  subgraph Server["后端 (Node 24 + Express 5 + Socket.IO 20Hz)"]
    Engine["ResidentEngine (50ms 步进)<br/>0-Token 脊髓反射 · 玩家聚焦 LOD"]
    Percept["AgentPerception<br/>统一感知帧 + 真实视线遮挡"]
    Runner["ActionRunner<br/>单槽优先级动作仲裁器"]
    LLM["ResidentLlmClient<br/>双档路由 · 真人/后台隔离通道<br/>倒置前缀缓存 · 3 工具 ReAct"]
    DB["Node 原生 SQLite<br/>全镇状态库 + 街坊独立记忆与日志库"]
  end

  Client <-->|"Socket.IO 20Hz 快照 + REST"| Server
  Engine --> Percept --> LLM
  LLM -->|"perform_turn / phone_search / walk_and_observe"| Runner
  Engine <--> DB
```

架构与设计文档：
- [街坊代理架构升级方案](./docs/resident-agent-plan.md)
- [ADR 0019 — 街坊代理 ReAct 回合与前缀缓存](./docs/adr/0019-resident-agent-react-loop.md)
- [领域术语表（`GLOSSARY.md`）](./GLOSSARY.md)

---

## 🚀 快速启动

### 环境要求

- **Node.js `>= 22.13`（推荐 Node 24）**：直接复用内置 `node:sqlite` 与原生 `.env` 加载，无需任何 C++ 原生编译。
- 任意 **OpenAI 协议兼容的大模型 API**（OpenAI、DeepSeek、Gemini OpenAI 接口、硅基流动、本地 vLLM / Ollama 等）。

> [!TIP]
> **暂时没有 API Key？** 项目默认内置**本地川味兜底对话模式**，开箱即可畅游 3D 社区并体验全部交互；随时可在右上角 **「模型」** 弹窗中热配置、连通性实测并切换双档模型与川话语音！

### 安装与开发运行

```bash
# 1. 克隆仓库
git clone https://github.com/lkw0831/AITownGame.git
cd AITownGame

# 2. 安装工作区依赖
npm install

# 3. 一键启动后端（3001）与前端开发服（5173）
npm run dev
```

浏览器访问 **`http://localhost:5173`**，注册一个新住户即可走进成都烟火社区！

### 类型检查与单端口生产运行

```bash
npm run typecheck   # 三端（shared / backend / frontend）类型检查
npm run build       # 构建前端静态产物至 frontend/dist
npm run start       # 单端口同时提供 API/Socket.IO 与前端页面（默认 3001）
```

---

## ⚙️ 环境变量说明

可复制 [`.env.example`](./.env.example) 为项目根目录 `.env`（所有配置均可选，LLM 与语音合成也可在游戏内 **「模型」** 弹窗直接热配置与测试）：

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3001` | 后端 HTTP 与 Socket.IO 监听端口 |
| `LLM_BASE_URL` | — | `routine` 行为驱动模型的 OpenAI 兼容 Base URL |
| `LLM_API_KEY` | — | `routine` 模型 API Key |
| `LLM_MODEL` | `hy4flash-free` | 自主行为、周围听众筛选、街坊笔记与记忆摘要用模型 |
| `LLM_CHAT_BASE_URL` | *（默认复用 `LLM_BASE_URL`）* | 可选：真人对话专用 `chat` 档 Base URL |
| `LLM_CHAT_API_KEY` | *（默认复用 `LLM_API_KEY`）* | 可选：真人对话专用 API Key |
| `LLM_CHAT_MODEL` | *（默认复用 `LLM_MODEL`）* | 可选：更强推理/文风模型，专用于当面聊天与手机微聊 |
| `EDITOR_TOKEN` | — | 可选：公网部署时保护模型/语音配置与 `F9` 调试接口的管理员口令 |
| `INVITE_CODE` | — | 可选：私有化部署时的注册邀请码 |
| `AUTH_SECRET` | *（自动生成）* | 多人账号登录 Token 签名密钥 |

---

## 🎮 操作说明

| 按键 / 操作 | 功能 |
| --- | --- |
| `W A S D` | 控制角色在社区街巷中漫步 |
| **点击地面 / 空椅 / 街坊** | 自动 A* 寻路移动、落座或走近搭话 |
| **左键拖拽 / `Shift` + 左键拖拽** | 平移视角 / 360° 自由旋转视角 |
| **鼠标滚轮** | 平滑缩放微缩沙盘视距 |
| `E` | 与附近街坊搭话、入座或触发场景互动 |
| `Enter` | 聚焦底部「街坊摆龙门阵」输入框（支持附近大声喊话 / 1v1 小声私聊） |
| `P` | 打开 / 收起 **小镇手机**（微信群聊、街坊笔记、淘金闪购外卖） |
| `F9` | 打开 / 收起只读 **街坊思维透视抽屉**（感知帧、缓存统计与思考日志） |

---

## 📂 目录结构

```text
AITownGame/
├── packages/shared/       # 共享 Zod Schema、300m 微缩沙盘坐标/碰撞、A* 寻路与 20 位街坊档案
├── backend/               # Express 5 + Socket.IO 20Hz 引擎、双档 ReAct LLM 客户端与 SQLite 持久化
├── frontend/              # React 19 + Tailwind 4 + Three.js 程序化沙盘、VRM 角色、手机与 F9 观测 UI
├── docs/                  # 架构方案、ADR 决策记录（0001–0019）与实机截图
└── GLOSSARY.md            # 代码与文档统一的领域术语词典
```

---

## 🗺️ 路线图

- [x] 300×300m 九宫格纯 Three.js 程序化微缩沙盘（实时昼夜光影与雨景材质）
- [x] 双档模型路由（`routine` / `chat`）、倒置 Prompt 前缀缓存与 3 工具具身 ReAct 闭环
- [x] 小镇手机社交全栈（微信群聊/私聊、街坊笔记、骑手实景外卖）与可选川话语音合成
- [x] `F9` 街坊思维透视抽屉（实时视线感知帧、Prompt Cache 统计与逐轮决策日志）
- [ ] 可进入式室内小场景（老成都火锅大堂、老王茶馆院坝、长野书局阅读角）
- [ ] 多街坊协同群体事件与成都季节限定氛围（夜市摆摊、灯会庙会）
- [ ] 自定义街坊人设编辑器与 Docker Compose 一键自托管镜像

---

## 🤝 参与贡献与社区规范

欢迎提交 Issue、Pull Request、新成都地标、多模型兼容适配或智能体交互实验！

- 贡献流程与开发规范请参阅 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- 版本变更记录见 [CHANGELOG.md](./CHANGELOG.md)，安全漏洞私密披露见 [SECURITY.md](./SECURITY.md)，社区行为准则见 [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)。

---

## 📄 开源协议

本项目源代码采用 **[GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE)** 开源协议。`frontend/public/assets/models/vrm/` 下的第三方 VRM 角色模型资产沿用其各自原始授权条款。

<div align="center">
  <sub>致敬成都的市井烟火气 —— 每个转角都在发生自己的故事。</sub>
</div>
