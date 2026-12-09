# AITownGame 项目级验证规范

> 本规则仅对当前项目（`AITownGame`）生效，在本项目内优先级高于全局 `~/.gemini/config/rules/workflow.md` 中的“单元测试 / 禁止构建”条款；全局规则中的其余编码精简、死代码清理与命令输出精简规范继续生效。

## 验证与交付要求

1. **不需要单元测试**：
   - 前后台（`packages/shared`、`backend`、`frontend`）代码改动均**不需要编写、维护或运行单元测试（UT / vitest）**，除非用户在当次对话中明确要求。
2. **只需确保编译与构建通过**：
   - 功能实现或修改完成后，运行并确认以下编译与构建检查通过即可交付：
     - 三端类型编译检查：`npm run typecheck`
     - 前端构建：`npm run build`
