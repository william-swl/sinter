# Codex 模型切换/候选与 PDF 解析迁移至 LiteParse

状态：待确认

## Goal

1. 修复设置页切换不同 CLI dialect（`claude` vs `codex`）时未清空 `model` 的问题。
2. 基于本机 Codex（`codex-cli 0.179.0`，`~/.codex/models_cache.json`）补充 Codex 常见模型候选，并补齐对应测试。
3. 将 PDF 解析迁移至 `@llamaindex/liteparse`，并保持与现有摄取管线（`pipeline.ts`、`l1.ts`）、引用/分节及测试的兼容与可追溯性。

## 调研结论（已核实）

### 本机 Codex 可用模型

来自 `~/.codex/models_cache.json`（`client_version: 0.179.0`，`fetched_at: 2026-12-20T11:08:44.433791Z`），默认配置 `~/.codex/config.toml` 中 `model = "gpt-6.1-terra"`。

`visibility: "list"` 的模型（均支持 `image` 输入）：
- `gpt-6.3-astra`（`text`, `image`, `audio`）
- `gpt-6.2-astra`（`text`, `image`）
- `gpt-6.2-sol`（`text`, `image`）
- `gpt-6.1-terra`（`text`, `image`）— 当前本机默认
- `gpt-6.1-sol`（`text`, `image`）
- `gpt-6-astra`（`text`, `image`）
- `gpt-6-sol`（`text`, `image`）
- `gpt-6-luna`（`text`, `image`）
- `gpt-5.6-luna`（`text`, `image`）

`visibility: "hide"` 的模型（不建议默认放入候选）：`gpt-reserve`、`gpt-5.6-sol`、`gpt-5.6-terra`、`codex-auto-review`。

### 现有 PDF 解析依赖面

当前使用 `pdfjs-dist`（`6.5.438`）+ `@napi-rs/canvas`（`1.2.1`），集中于：
- [src/main/ingest/pdf.ts](../../src/main/ingest/pdf.ts)（导出 `extractPdf`、`assessPdf`、`pdfLines`、`renderPages` 等）
- 调用方：
  - [src/main/ingest/pipeline.ts](../../src/main/ingest/pipeline.ts)
  - [src/main/browser/l1.ts](../../src/main/browser/l1.ts)
- 相关测试：
  - [tests/node/ingest/parse.test.ts](../../tests/node/ingest/parse.test.ts)
  - [tests/node/ingest/whitepaper.test.ts](../../tests/node/ingest/whitepaper.test.ts)
- 相关规则文档：`docs/logic/ingest.md`（若存在 PDF 解析规则 R-ING-04 .. R-ING-07）

### LiteParse 能力差异提示

`@llamaindex/liteparse` 基于 PDFium，提供：
- `parse()`：按页提取空间文本与 `textItems`（含坐标/边界框）
- `screenshot()`：将页面渲染为 PNG `Buffer`
- 可选本地 OCR 与 `is-complex` 复杂度检测

与当前 `pdfjs-dist` 实现的关键差异：
- `pdf.ts` 目前依赖 `imageOps`、`vectorOps`、`invisibleTextOnly`（用于 `assessPdf` 决定走 `text` 还是 `vision`），以及 `font`/`bold`/`outline`（用于标题识别）。LiteParse 的 `parse()` 公开结构不包含这些 `pdfjs-dist` 操作码/书签信息，迁移时需要确定页面路由（`text` / `vision` / `skip`）与 OCR 的取舍策略。

## Scope（预计涉及文件）

### 任务 1 & 2：CLI dialect 切换与 Codex 模型候选
- `src/renderer/settings/SettingsDialog.tsx`（修复切换不同 CLI dialect 时清空 `model`；新增 `CODEX_MODELS` 或动态读取机制）
- `src/shared/` 或 `src/main/providers/cli.ts`（如复用 CLI dialect 判断逻辑，避免前后端各写一份正则）
- `tests/renderer/` 对应设置页测试（如已有 `SettingsDialog` 测试则补充，否则新增）
- （视确认结果）`docs/logic/providers.md`

### 任务 3：PDF 解析切换至 `@llamaindex/liteparse`
- `package.json`、`pnpm-lock.yaml`（安装 `@llamaindex/liteparse`，并在确认不再需要后移除 `pdfjs-dist`；`@napi-rs/canvas` 视 PPTX / 其他模块引用情况决定是否保留）
- `src/main/ingest/pdf.ts`（用 `LiteParse` 替换 `pdfjs-dist` 底层提取与渲染）
- `src/main/ingest/pipeline.ts`（仅当 `pdf.ts` 接口或 `page_routes`/OCR 策略变化时调整）
- `src/main/browser/l1.ts`（同步接口变化，如需）
- `electron.vite.config.ts` / 打包配置（确保 LiteParse 的原生/WASM 资产在 Electron 主进程和构建产物中正常加载）
- `tests/node/ingest/parse.test.ts`、`tests/node/ingest/whitepaper.test.ts`
- `docs/logic/` 对应 PDF 摄取规则文档

## 待确认问题

在开始改代码前，需要确认以下几点：

1. **Codex 模型候选来源**：
   - A. 直接在 `SettingsDialog.tsx` 硬编码本机 `visibility: "list"` 的模型列表（静态、跨机器一致、确定性好，但以后 Codex 更新模型需手动维护）。
   - B. 主进程尝试读取 `~/.codex/models_cache.json`（只取 `visibility: "list"`），读取失败时回退到精简静态列表。
   - 倾向哪一种？若选 A，希望放全部 9 个还是只放常用几个（如 `gpt-6.3-astra`、`gpt-6.2-sol`、`gpt-6.1-terra`、`gpt-6-luna`）？

2. **PDF 迁移范围（纯替换 vs 保留 `pdf_vision` 路由）**：
   - A. **仅用 LiteParse 替换 `pdfjs-dist` 底层**：文字提取与页面截图改用 `LiteParse`，并保留现有的 `text` / `vision` / `skip` 页面路由（用 LiteParse 提供的 `is-complex` 或文本密度/乱码检测替代 `imageOps`/`vectorOps`）。
   - B. **启用 LiteParse OCR，减少甚至取消 `pdf_vision` 模型调用**：扫描件优先用 LiteParse OCR 本地解析（需确认是否允许引入 Tesseract / OCR 依赖），复杂图表页仍交由视觉模型或全部交由 LiteParse。
   - C. **先保留 `pdfjs-dist` 仅用于 `assessPdf`/书签，或彻底移除 `pdfjs-dist`？**（按「不留旧物」原则，推荐彻底移除 `pdfjs-dist`，只保留 LiteParse。）

3. **Electron / `pnpm` 兼容性验证**：
   - 确认后我会先在工作区安装并实测 `@llamaindex/liteparse` 在 Node 26 与 `electron-vite build` 下的行为及准确 TypeScript 类型定义；如果它缺少 `outline`（PDF 书签）或字体大小导致标题识别变弱，是否接受先用 LiteParse 现有能力（bbox 高度/排版）做最简实现？

## 执行步骤检查单

- [ ] 确认上述 3 个开放问题并定稿本计划
- [ ] 任务 1：抽出/复用 CLI dialect 判断逻辑，修复 `SettingsDialog.tsx` 切换不同 dialect（`claude` vs `codex`）时自动清空 `model`
- [ ] 任务 2：按确认方案补充 Codex 模型候选，并编写单测覆盖「claude -> codex 清空 model」「codex -> codex 保留 model」「codex 下拉候选包含常见模型」
- [ ] 任务 3.1：安装 `@llamaindex/liteparse`，核查其 TS 类型、Node 26 与 Electron 打包兼容性（原生模块 / WASM）
- [ ] 任务 3.2：重写 `src/main/ingest/pdf.ts`（并视情况适配 `pipeline.ts`、`l1.ts`），移除 `pdfjs-dist`（不再需要时）
- [ ] 任务 3.3：更新 `tests/node/ingest/parse.test.ts`、`tests/node/ingest/whitepaper.test.ts` 及相关规则文档，确保文档与测试双向追溯
- [ ] 运行 `pnpm check`（lint、typecheck、vitest）与 `pnpm build` 全部通过
- [ ] 将关键结论同步至 `.specs/roadmap.md`，并删除本临时计划文件
