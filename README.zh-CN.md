<div align="center">

# 🏮 AITownGame · 成都烟火九宫格 3D AI 社区

**一个开源的 3D 实时多智能体生活社区：20 位由大语言模型驱动的成都街坊在 300×300m 微缩街区中自主漫步、感知视野、群聊吃瓜、点外卖，并与真人玩家实时互动。**

<p>
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

<p>
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Three.js-0.187_+_VRM-000000?logo=threedotjs&logoColor=white" alt="Three.js + VRM" />
  <img src="https://img.shields.io/badge/React-19_+_Vite_6-61DAFB?logo=react&logoColor=111" alt="React 19" />
  <img src="https://img.shields.io/badge/Node.js-24_原生_SQLite-339933?logo=node.js&logoColor=white" alt="Node.js 24" />
  <img src="https://img.shields.io/badge/Socket.IO-20Hz_实时同步-010101?logo=socketdotio&logoColor=white" alt="Socket.IO 20Hz" />
  <img src="https://img.shields.io/badge/LLM-双档_ReAct_+_前缀缓存-10A37F?logo=openai&logoColor=white" alt="Dual-Tier ReAct" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-blue.svg" alt="License: AGPL-3.0" /></a>
</p>

<img src="./docs/screenshots/01-diorama-day.png" alt="AITownGame — 成都烟火九宫格 300x300m 3D 程序化微缩沙盘（午后晴天）" width="100%" />

</div>

---

## ✨ 项目亮点

区别于传统的 2D 像素点阵或回合制 AI 小镇演示，**AITownGame** 致力于打造一个**可真机畅玩、低成本可自托管的 3D 实时多智能体烟火社区（成都烟火社区）**，兼顾核显流畅渲染与真实可控的 LLM 延迟和成本。

- **🏙️ 300×300m 程序化九宫格 3D 微缩沙盘**：基于 Three.js 程序化建城 + VRM 角色骨骼渲染（无需数百 MB 场景大模型）。内置口袋公园喷泉、灯光篮球场、太平洋 IMAX 影城、老成都火锅与茶馆街区、综合农贸市场、动态公交与车流，支持 **清晨 / 午后 / 黄昏 / 夜晚** 实时昼夜光影与 **晴 / 雨后 / 细雨** 天气切换。
- **🧠 具身街坊代理架构（双模型分档 + 3 工具 ReAct 闭环）**：
  - **双档模型路由**：`routine` 档使用高速低价模型驱动 NPC 自主行为、12m 大声说话批量海选、街坊笔记与记忆摘要；`chat` 档可独立配置高智商对话模型（支持界面热生效），专攻真人当面互动与手机微聊。
  - **倒置 Prompt 前缀缓存**：严格按「全镇字节级一致静态前缀 → 单街坊静态人设 → 个人生活主线摘要 → 会话冻结尾档 → 易变感知帧」排布上下文，让 20 位街坊跨人共享 KV Prefix Cache，显著压降 Token 成本与首字延迟。
  - **3 工具具身 ReAct 回合**：街坊可自主调用 `perform_turn`（串联 `nod`/`wave`/`shake` 肢体手势、走动、落座、说话与好感/人情/记忆结算）、`phone_search`（带自然过渡语的联网查证与网页阅读）以及 `walk_and_observe`（先走过去看清人或地标再续思回复）。
  - **0-Token 脊髓反射与隔离并发通道**：真人靠近搭话 200~400ms 内触发 0-Token 停步转身反射；LLM 调度拆分「真人交互 / 后台自主」隔离通道，支持 `AbortController` 连续追问静默打断合并。
- **📱 完整的社区社交与生活系统**：
  - **小镇手机**：内置邻里微信群聊、1v1 私聊、`@街坊` 快捷点名、发链接让街坊读网页、小红书风格 **街坊笔记**（支持点赞评论）以及带骑手实景派送的 **淘金闪购外卖**。
  - **SQLite 持久化记忆与关系网**：按年龄分层保留记忆天数，持续维护亲密度、面子值、人情账、心动修罗场、情绪/执念状态及最近 200 条思考决策日志。
  - **可选川话 / 普通话语音合成**：接入硅基流动 `CosyVoice2`，按街坊年龄自动区分老成都川话与生活化普通话，并内置本地语音缓存省额度。
- **🔍 内置 `F9` 街坊思维透视抽屉**：随时按 `F9` 实时观测任意街坊的**此刻感知帧**（真实视线遮挡、距离与方位）、单槽动作执行器状态、自主思考预算闸门、全局 Prompt Cache 命中率与逐轮决策日志。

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
  > **暂时没有 API Key？** 项目默认内置**本地川味兜底对话模式**，开箱即可畅游 3D 社区并体验全部交互，随时在右上角 **「模型」** 弹窗中热填写并测试切换双模型！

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

可在项目根目录创建 `.env`（所有配置均可选，LLM 与语音合成也可在游戏内 **「模型」** 弹窗直接热配置与测试）：

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3001` | 后端 HTTP 与 Socket.IO 监听端口 |
| `LLM_BASE_URL` | — | `routine` 行为驱动模型的 OpenAI 兼容 Base URL |
| `LLM_API_KEY` | — | `routine` 模型 API Key |
| `LLM_MODEL` | `hy4flash-free` | 自主行为、周围听众筛选、街坊笔记与记忆摘要用模型 |
| `CHAT_LLM_BASE_URL` | *（默认复用 `LLM_BASE_URL`）* | 可选：真人对话专用 `chat` 档 Base URL |
| `CHAT_LLM_API_KEY` | *（默认复用 `LLM_API_KEY`）* | 可选：真人对话专用 API Key |
| `CHAT_LLM_MODEL` | *（默认复用 `LLM_MODEL`）* | 可选：更强推理/文风模型，专用于当面聊天与手机微聊 |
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

## 🤝 欢迎参与贡献

欢迎提交 Issue、Pull Request、新成都地标、多模型兼容适配或智能体交互实验！

1. Fork 本仓库并创建特性分支（`git checkout -b feat/your-idea`）。
2. 提交前请确保三端编译与构建通过：`npm run typecheck && npm run build`。
3. 发起 Pull Request 并简述你的改动动机与验证结果。

---

## 📄 开源协议

本项目源代码采用 **[GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE)** 开源协议。`frontend/public/assets/models/vrm/` 下的第三方 VRM 角色模型资产沿用其各自原始授权条款。

<div align="center">
  <sub>致敬成都的市井烟火气 —— 每个转角都在发生自己的故事。</sub>
</div>
