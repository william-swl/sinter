# 动态领域框架图（Dynamic Domain Framework）执行计划

> 状态：**执行中**。计划已确认；原型 `.specs/prototype/dynamic-framework.html` 已出稿、待确认，步骤 6（界面）等原型确认后再做。

## Goal

把当前「导入文档 → 切 `section` → 一次性吐出 12 个局部概念 + 5 个平铺问题」的冷启动，升级为**自动、动态维护的领域学习框架图**：

1. **自动更新**：每次新资料摄入（或后台框架协调）后，基于全局视角输出结构化 Patch，经 `Writer.commit` 自动合入 `concepts/*.md` 并产生一条快照（可一键回退）；用户手动改过结构或锁定的节点不被静默覆盖。
2. **自身先验知识 + 联网检索**：结合「已摄入资料摘要 + 模型领域先验 + 后台受控联网检索」，补齐单篇文档覆盖不到的领域支柱与缺口节点。
3. **只放入口问题**：不再一口气往队列塞 5 个平铺问题，只把框架图上**当前最先该击破的 1～2 个入口节点**的切入问题放进队列；其余节点保留在图谱上，按前置依赖顺序逐个击破。

## 核心设计决策

- **复用 `concepts/*.md` 作为唯一真源**：不另建第二套框架存储文件；扩展 Frontmatter 可选字段，既有概念文件无需迁移脚本。
  - `role?: 'pillar' | 'topic' | 'concept'`（默认 `concept`）：区分领域支柱 / 模块 / 具体知识点。
  - `prereqs?: string[]`（默认 `[]`）：前置概念 ID 列表，表达学习先后顺序（图谱中画虚线依赖边）。
  - `coverage?: 'uncovered' | 'partial' | 'covered'`（默认根据 `related_raw` 推断）：明确区分「领域应知但资料未覆盖的缺口」与「资料已有但未掌握的盲区」。
  - `locked?: boolean`（默认 `false`）：用户手动修改父级/标题/依赖后自动置为 `true`，后台协调器不得覆盖其结构字段。
- **两层彻底分离**：`raw_cache/*/meta.json` 的 `sections` / `chunks` 继续只做底层证据与引用回查，不参与定义领域骨架。
- **联网检索安全与降级**：复用内置浏览器（[orchestrator.ts](file:///Users/william/projects/sinter/src/main/browser/orchestrator.ts) + [l1.ts](file:///Users/william/projects/sinter/src/main/browser/l1.ts)）在后台标签页静默执行检索，默认 `setVisible(false)` **不抢前台焦点**，同时保留独立标签入口供用户随时切过去查看；遵守 `isPublicLink` 安全边界。如遇到人机验证（CAPTCHA）、登录墙、断网或超时，**立即停止并优雅降级**为「资料 + 自身先验知识」，记录 `error.caught` / `ingest.degraded`，绝不阻塞摄入或绕过验证。
- **防环与一致性**：`parent_id` 沿用现有树校验；`prereqs` 在写入前做 DAG 环检测（去自环、丢弃成环边与悬空 ID）；全部写盘带 `expected` 哈希，冲突重读重试。
- **后台异步边界**：协调任务在每个 `await` 后检查 `aborted` / `closing`；走现有 `wiki_compiler` / 后台预算与熔断。

## Scope（预计涉及文件）

### 共享契约与规则文档
- [src/shared/schema.ts](file:///Users/william/projects/sinter/src/shared/schema.ts)：扩展 `ConceptFrontmatterSchema` 可选字段（`role`、`prereqs`、`coverage`、`locked`）；配置增加框架联网检索开关与预算上限（如 `learning.framework_web_search`）。
- [src/shared/desktop.ts](file:///Users/william/projects/sinter/src/shared/desktop.ts)（及按需 `src/shared/ipc.ts`）：支持节点 `prereqs` / `role` / `coverage` / `locked` 透传与手工解锁/触发重算 IPC。
- `docs/logic/framework.md`：新增 `R-FW-*` 规则文档（骨架协调、联网检索、缺口标记、入口问题挑选、锁定保护、自动更新与快照）。
- [docs/logic/kickoff.md](file:///Users/william/projects/sinter/docs/logic/kickoff.md)：同步冷启动与入口问题入队规则说明。

### 主进程（核心逻辑）
- `src/main/browser/search.ts`（新增）：基于内置浏览器 [orchestrator.ts](file:///Users/william/projects/sinter/src/main/browser/orchestrator.ts) 的静默检索器
  - 复用 `WebContentsView`（独立后台标签，默认隐藏、不抢焦点，暴露标签 ID 供用户随时切过去查看）；
  - 根据框架协调器生成的 1～3 个领域检索词加载搜索页并提取 `{ title, url, snippet }[]`（可复用 [l1.ts](file:///Users/william/projects/sinter/src/main/browser/l1.ts) 的 `pageContent`）；
  - 严格超时、结果数上限、关闭工作区时中止；遇到 CAPTCHA / 登录墙 / 空页直接停止并回退为先验知识，不尝试绕过。
  - 可被测试通过接口 stub 注入，单测不依赖外网或 Electron。
- `src/main/learning/framework.ts`（新增）：领域框架协调器（Framework Reconciler）
  - 汇总已有概念骨架（含 `locked`）、已摄入资料摘要、以及后台检索摘要；
  - 校验模型返回的 Patch（新建 / 更新节点、调整 `parent_id` / `prereqs`、更新 `coverage`、给出入口问题候选）；
  - 保护 `locked` 节点结构不被修改，校验 `parent_id` 树无环与 `prereqs` DAG 无环；
  - 以单次 `Writer.commit` 提交全部变更并产生一条快照（`reason: framework <source>`）；
  - 挑选前置依赖已满足（或无前置）且尚未 `mastered` 的 **1～2 个入口问题**返回给队列。
- [src/main/learning/kickoff.ts](file:///Users/william/projects/sinter/src/main/learning/kickoff.ts)：接入框架协调器；短文档兼容保留一次合并调用优化，改为只入队入口问题（上限 2 个）。
- [src/main/learning/graph.ts](file:///Users/william/projects/sinter/src/main/learning/graph.ts)：用户手动改父级 / 改前置依赖时自动标记 `locked: true`，并允许在概念上保存 `prereqs`。
- [src/main/fs/concepts.ts](file:///Users/william/projects/sinter/src/main/fs/concepts.ts)：保留新字段透传（`Concept` 继承自 `ConceptFrontmatter`），确保 `buildTree` 兼容。
- [src/main/services.ts](file:///Users/william/projects/sinter/src/main/services.ts)（及 [src/main/ingest/pipeline.ts](file:///Users/william/projects/sinter/src/main/ingest/pipeline.ts)）：连接联网检索依赖与协调器调用，处理中止信号。

### UI 原型、前端与双语
- `.specs/prototype/dynamic-framework.html`（新增，先标「待确认」）：覆盖框架图节点（支柱/主题/知识点、覆盖度徽标、前置依赖虚线、当前推荐入口高亮）、锁定图标与深浅色主题、中英文。
- 脑图渲染组件（React Flow 节点、边与布局）：展示 `role` 层级样式、`coverage` 徽标、`prereqs` 虚线边、推荐入口高亮，以及「刷新框架 / 解锁节点」操作。
- `src/renderer/i18n/locales/{en,zh}.json`：严格同步新增中英文文案 key。

### 测试
- `tests/node/learning/framework.test.ts`（新增）：`[R-FW-*]` 确定性单测（Patch 合并、同义/重复去重、`locked` 保护、`prereqs` 防环与悬空 ID 剔除、联网失败优雅降级为先验、单次快照与版本冲突重试、只入队 1～2 个入口问题）。
- `tests/node/browser/search.test.ts`（新增）：后台浏览器静默检索的超时、结果上限、CAPTCHA/登录墙停止与离线降级测试（通过 stub，不依赖外网）。
- `tests/node/learning/kickoff.test.ts`：更新并补全「只放入口问题」回归用例。
- 渲染层图谱测试与 `i18n.test.ts` / `traceability.test.ts` 全部通过。

## 分步检查单

- [ ] 1. 编写 UI 原型 `.specs/prototype/dynamic-framework.html`（中英文、深浅色、节点状态与依赖边）并确认视觉方案。
- [x] 2. 扩展 `ConceptFrontmatterSchema` 与配置项（`src/shared/schema.ts`），同步编写 `docs/logic/framework.md`。
- [x] 3. 在 `src/main/browser/orchestrator.ts` 增加后台静默标签能力（不抢焦点、可随时切换查看），实现 `src/main/browser/search.ts` 与确定性测试 `tests/node/browser/search.test.ts`（离线 stub，不连外网）。
- [x] 4. 实现 `src/main/learning/framework.ts`（骨架协调、Patch 合并、`locked` 保护、`prereqs` DAG 防环、入口问题挑选、快照提交）与 `tests/node/learning/framework.test.ts`。
- [x] 5. 接线 `kickoff.ts`、`graph.ts`、`services.ts`（自动触发框架更新、用户手工改动置 `locked: true`、只入队 1～2 个入口问题）并更新 `kickoff.test.ts`。
- [ ] 6. 按确认后的原型更新脑图 UI（节点样式、依赖边、覆盖度与入口高亮）及 `en.json` / `zh.json` 双语文案。
- [ ] 7. 运行 `pnpm check`（lint + typecheck + test）与 `pnpm build`，全部通过后将结论同步至 `.specs/roadmap.md` 并删除本临时计划文件。

## 已确认的细节

- **联网检索通道**：直接使用内置浏览器静默检索（不抢前台焦点，保留后台标签供用户随时切过去查看；遇到验证页/断网自动停止并降级为先验知识）。
- **框架入口问题上限**：每轮框架更新最多向队列放 **2 个**入口问题（前置依赖已满足、优先级最高的节点）。

## 执行记录（步骤 2–5）

- 联网检索词不再另调一次模型：取文档标题加框架顶层最多两个节点标题（`searchQueries`）。
- 联网检索在没有挂到窗口的隐藏 `WebContentsView` 里读一页即关，没有做「用户可切过去查看的独立标签」。
- `kickoff.ts` 已删除，其职责并入 `framework.ts`；`KickoffSchema.questions` 改为节点上的可选 `question`，入队只取入口（≤2）。
- 「刷新框架」的 IPC 与界面随步骤 6 一起做。
