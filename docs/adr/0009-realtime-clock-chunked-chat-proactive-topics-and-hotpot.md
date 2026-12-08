# ADR-0009: 1:1 Real-Time Clock, Chunked Phone Messaging, Proactive Diverse Group Topics & Xiaoming Chongqing Hotpot

## Status
Accepted

## Context
After delivering the Town Phone Mini-OS and Living Life Engine (ADR-0007 / ADR-0008), four immersion gaps stood out:
1. The 60× accelerated virtual clock (`1 real second = 1 virtual minute`) broke real-world presence and felt disconnected from when the player actually visits the neighborhood.
2. Residents always dumped their entire reply in a single phone chat bubble, which felt robotic compared to how real people type in WeChat-like group and DM chats.
3. Group chats stayed completely silent unless a human spoke or a 0-token director alert fired — residents never casually initiated everyday topics on their own.
4. The north commercial strip next to Pacific Cinema (`时代天街`) lacked a signature Sichuan-Chongqing luxury dining landmark where residents and players hang out after movies or late at night.

## Decision

### 1. 1:1 Real-Time System Clock & Real-Time Director Pacing
- `TownClockState` synchronizes 1:1 to server local system time (`new Date()`, 1 real minute = 1 game minute), carrying `year/month/dayOfMonth/weekdayLabel/hour/minute/minuteOfDay/day` (`day` derived from local calendar epoch day) and `formatted` (`MM月DD日 周X HH:MM`).
- TopBar keeps the manual `自动 / 白天 / 夜晚` lighting override so players visiting late at night can still inspect daytime scenery if desired.
- `TownLifeDirector` decouples from virtual-day-only pacing: while non-dormant (active online humans), personal life twists trigger on a real-time active cooldown (`20–35 real minutes`, capped per calendar day), and mini-arc stages advance after `15–25 real minutes` instead of waiting 3 real hours. During dormancy, all timers pause at zero token cost.

### 2. Single-Call Chunked Phone Messaging (`bubbles: string[]`)
- Applies **only to Town Phone (DM + Group)**; face-to-face world speech remains a single bubble so 3D overhead bubbles and Sichuan dialect TTS playback do not collide.
- To avoid extra LLM calls, the dialogue JSON schema adds an optional `bubbles: string[]` (1–3 short natural segments; defaults to `[speech]` when absent).
- Backend persists each bubble as its own `phone_messages` row and delivers them sequentially with realistic `0.8–2.2s` typing pauses (`phone:typing` active between bubbles). Resident memory records the joined reply once. If a player sends a follow-up mid-burst, remaining in-flight bubbles finish cleanly rather than abruptly dropping.

### 3. Active-Only Proactive Diverse Group Topics
- Runs strictly while non-dormant; every `3–5 real minutes`, if a group thread (`group_public` or one of a player's up to 3 custom groups) has been quiet for `>= 2 minutes`, pick **one** eligible group and **one** phone-owning resident member to open a conversation.
- Topic seeds intentionally span a **wide, everyday spectrum** far beyond food & drinks:
  - Occupation-specific: coding/AI/debugging/framework questions (`res_chen_hao`), banking/deposit rates/card limits (`res_sun_ting`), seasonal health/sleep/checkup tips (`res_li_daifu`), movie releases & seat tips (`res_lin_xiaoyu`), anti-scam/traffic reminders (`res_zhou_pianjing`), grocery/bargain/housekeeping tips (`res_zhang_niangniang`, `res_zhao_jie`), tea/mahjong/neighborhood stories (`res_wang_laoban`, `res_liu_daye`), side-hustle/night-market stories (`res_wu_xiaobao`).
  - General modern Chinese internet & daily life: 小红书种草/避雷、知乎热榜、刷短剧上头、拼多多/外卖凑单、体检报告、熬夜掉头发、周末周边游、手机续航、养猫逗狗、快递驿站、房租物业、孩子作业辅导等 — rotated with an in-memory anti-repeat window.
- ~25% chance to warmly `@mention` an active online player familiar with the resident.
- Follow-up is strictly bounded: `0–2` other group members chime in naturally (max 1 opening + up to 2 replies, then auto-stop — zero runaway loops).

### 4. Luxury 2-Story Building: 「小明重庆老火锅」 (`bldg_hotpot`)
- Placed directly east of `时代天街（太平洋电影院）` along `幸福路` (`u: 37.8..49.2, w: 11.0..20.0`), shifting `华西协和社区医院` slightly east (`u: 52.8..63.8`) and repositioning the north bus stop cleanly so there is zero footprint overlap.
- Supports 2-floor cutaway & portal stairs:
  - `1F`: 「小明重庆老火锅_1楼大堂九宫格卡座」 (`lm_hotpot_1f_hall`, multiple seats)
  - `2F`: 「小明重庆老火锅_2楼豪华观景包间」 (`lm_hotpot_2f_vip`, VIP round-table seats)
- **No new boss NPC** (remains 11 residents); several existing residents' evening/late-night schedules (open until `02:00`) and life twists connect to the hotpot restaurant.
- Non-destructive startup migration (`ensureHotpotBuildingInMap`) automatically merges `bldg_hotpot`, its portals/landmarks/collision walls, and hospital shift into existing `data/town_map.json` files if `bldg_hotpot` is missing.
- Exterior asset path: `/assets/realistic/hotpot_ext.webp` (45° oblique photorealistic luxury 2-story Sichuan-Chongqing hotpot facade with wooden flying eaves, glowing red lanterns, warm 2F terrace, and legible "小明重庆老火锅" signage).

## Consequences
- Clock-dependent tests pass an injectable `nowMs` / `clockProvider` so unit tests stay 100% deterministic.
- Existing saved `data/town_map.json` upgrades seamlessly without wiping custom edits.
- Token spend remains bounded: chunked bubbles cost 0 extra calls, proactive topics pause completely in dormancy and cap at 1 starter + ≤2 replies every 3–5 minutes.
