# raw/ 摄入状态可见 + 手动摄入入口

状态：待确认（原型 `.specs/prototype/raw-ingest-status.html`）

## Goal
左栏 raw/ 的每个文件都显示摄入状态；未摄入的文件有「摄入」按钮；点击后看得到阶段、进度、耗时和失败原因。

## 现状（缺口）
- 没有任何入口手动摄入「已在 raw/ 但还没缓存」的文件（文档说的「悬停手动摄入」并不存在）；原链抓取不再自动摄入后，这个缺口变成了硬伤。
- 摄入中只有一个很小的文字标签；完成后标签消失，看不出「已摄入」；失败原因只在悬停提示里。

## 设计
- 每行左侧状态点：灰=未摄入/排队，强调色=进行中，绿=已摄入，红=失败。
- 未摄入：行右「摄入」按钮；列表头在未摄入 ≥2 个时出现「全部摄入（N）」。
- 进行中：阶段名（解析 / 读图 n/24 / 摘要 / 提取概念）、已用秒数、3 段步骤条（解析 → 摘要 → 提取概念，当前段呼吸）；读图时加百分比进度条。
- 已摄入：绿色「✓ 已摄入」，悬停显示章节数与待复核页数。
- 失败：「重试」按钮，下一行直接显示原因（不再只在悬停里）。
- 状态来自现有 `ingest:changed` 事件与 `IngestStatus`；「已摄入」由 `indexed` 得出；耗时在渲染层从首次看到该状态起计时；「全部摄入」逐个排队，沿用串行流水线。

## Scope
`src/renderer/shell/LeftPane.tsx`（拆出 `RawRow.tsx`）、`i18n/locales/{en,zh}.json`、`src/shared/workspace.ts`（`raw` 项增 `sections?`、`pagesToReview?` 仅用于悬停）、`src/main/workspace/workspace.ts`、`docs/logic/ingest.md`（改正「悬停」描述，补状态规则）、测试、roadmap。

## Steps
- [ ] 确认原型
- [ ] 复现用例：未摄入文件有按钮并触发 `ingest.file`；各阶段显示；失败显示原因；已摄入显示
- [ ] RawRow 组件与「全部摄入」
- [ ] 文档同步；`pnpm check`、build、e2e
- [ ] roadmap 记一行并删除本计划
