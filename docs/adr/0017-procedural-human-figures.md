# ADR 0017: 人物与外卖车全部程序化重绘（放弃人物 GLB）

- **状态**：已采纳（2026-12-13）
- **关联术语**：[GLOSSARY.md](../../GLOSSARY.md)（`人物构建器`、`造型表`）

## 背景

沙盘里的 20 位具名街坊全部退回 `Avatar3D` 的程序化兜底人（方块躯干 + 圆柱四肢 + 球头），原因是沙盘传入 `EMPTY_MODELS` 且不给 `modelUrl`；路人则是另一套胶囊人。截图实测：头部被发套整个盖住、没有五官，躯干是纯方块，关节处有硬接缝。

`Avatar3D` 本身支持带 Mixamo 骨架的 GLB，主舞台也会给每个居民传 `/assets/models/residents/${id}.glb`，但仓库里只有 `res_lin_xiaoyu.glb` 一个文件，其余 19 人没有模型。AI 生成管线（`scripts/rig-avatar-hf.mjs`）依赖 `HF_TOKEN` 与 ZeroGPU 配额，10 万面级模型还要减面，20 人各 3MB 对核显不友好。

## 核心决策

1. **人物与外卖车全部用 three.js 程序化重绘，零 GLB。** 删除 `Avatar3D` 里的 GLB 加载、Mixamo 骨架提取、动画混合器、`modelUrl`、`availableModels`、`loadIfAvailable`；`res_lin_xiaoyu.glb` 与生成脚本保留在仓库但不再被调用。
2. **写实比例低多边形**：成人 7 头身、基准 1.74m，沿用 `heightScale`；头身比随身高插值（0.62 → 约 5.2 头身，0.87 → 约 6.2 头身），避免儿童变成缩小版成人。
3. **刚体分段 + 圆润关节过渡，不做蒙皮。** 沙盘视角下蒙皮收益很小，却要处理权重、阴影包围盒、射线拾取与 46 个骨架同屏的核显开销。
4. **共用一套构建器** `frontend/src/engine/humanFigure.ts`：街坊、化身、路人、篮球手、慢跑者都从同一个参数化人体生成，材质全局缓存共享。
5. **造型由前端推导，后端零改动。** 上装/下装/发色沿用 `appearance`；发型款式、服饰、配饰、体型按 `DEFAULT_RESIDENTS` 的 `gender`/`age`/`ageGroup`/`occupation` 查表得到。
6. **规格**：上装 5 种（T 恤/衬衫/夹克/毛衣/大衣）、下装 4 种（长裤/短裤/半身裙/连衣裙）、鞋 3 种、发型 8 种、配饰 7 种（眼镜/帽子/围巾/包/耳机/工牌/发带）；几何五官 + 眨眼，眉嘴随 `moodCue` 变化；`elderly` 组整体前倾 3°~5°。
7. **面数预算**：具名街坊 ≤6k 三角面，路人 ≤3k；同屏 46 人合计约 18 万。
8. **接口与行为全部保留**：坐下、看手机、思考、情绪、骑行、道具（手机、外卖车+头盔、雨伞、包、咖啡杯）不变；名牌与气泡高度改为按实际身高自适应。
9. **验收**：先出 1 男 1 女街坊 + 1 路人样板进沙盘确认，再铺开；两个舞台都截图，性能对比 `renderer.info.render.triangles` 与帧时间。

## 考虑过的方案

- **沿用 AI 生成 GLB 管线**：造型上限最高，但依赖外部配额与定妆图，体积与面数对核显不友好，且 19 人无模型。
- **程序化 `SkinnedMesh`**：关节无接缝，但权重、拾取、包围盒与骨架开销都高于刚体分段，收益不抵风险。
- **Blender 脚本建模**：本机未安装，需先装软件，流程更重。
- **现成 CC0 角色库**：外网下载受限（kenney.nl 返回 403），不可靠。
- **描边卡通风格**：与沙盘写实建筑的光照不搭。

## 影响

- `TownStage`、`BoutiqueDioramaStage`、`GlbTownStage` 三处调用方去掉 `availableModels` 首参与 `modelUrl`；`TownStage.fetchAvailableModels` 不再对化身调用 `loadIfAvailable`，建筑与道具的 GLB 通道不受影响。
- 玩家化身与远程玩家共用 `Avatar3D`，一并换成新模型。
- 人物材质改用 `MeshPhysicalMaterial`（布料 sheen、鞋包 clearcoat），着色成本略高于 `MeshStandardMaterial`，由面数与合并网格兜住。
