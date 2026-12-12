# 1B：文档摄入、状态机、上下文与编译队列

> 状态：已确认，执行中（已按 1A 结论复核，见「1A 复核后的调整」）

## Goal

跑通 v0.1 学习闭环的「后半脑」，并配上最小可用的对话与队列界面，使闭环能被人工端到端操作：

1. **摄入**：网页 HTML、代码片段、PDF 进入 `raw/` 后自动解析到 `.workbench/raw_cache/`。复杂 PDF（多栏、高密度公式、扫描件）按页转成图片，交给 `pdf_vision` 还原为 Markdown。
2. **冷启动 Kickoff**：解析完成后抽取概念骨架，合并进 `concepts/`（新概念状态为 `blind_spot`），刷新 `INDEX.md`，生成 3–5 个切入问题入队。
3. **问题队列状态机**：三种入队方式（`/q`、对话内划词 `⌘J`、盲区气泡勾选）；`open → exploring → suspected_resolved → resolved`；支持置顶和归档。
4. **隔离探索会话**：按「INDEX → 父级摘要 → 自动路由语料」的固定顺序组装上下文；父会话关闭时生成最终摘要，并回填给仍处于 `open` 的子问题。
5. **疑似核销与状态反哺**：每轮对话后后台扫描疑似已解答的问题；用户确认后标记为 `resolved`，结论经编译队列沉淀进概念文件；满足条件时概念自动跃迁为 `mastered`。
6. **串行防抖编译队列**：每个项目单线程 FIFO；同一会话 20 秒内的多轮问答合并为一次编译；提供「立即编译」；每次提交都先打快照。

**完成标志**：拖入一篇 PDF → 自动生成概念骨架和切入问题 → 从队列打开一个问题，进入隔离会话 → 对话中用 `/q`、划词、气泡各入队一次 → 出现疑似核销，确认后结论写进概念文件 → 该概念下的问题全部核销后自动变为 `mastered`。全程可在日志中按 `trace_id` 追溯。

## 1A 复核后的调整

1. **快照范围收窄**：只有知识文件（`concepts/*.md`、`.workbench/graph.json`）进快照时间轴。`queue.json`、`sessions/*.md`、`raw_cache/` 等状态文件仍经 `Writer` 写入（登记哈希、防回环），但不打快照。修改 R-FS-08 并补测试。
2. **CLI 结构化输出**：Claude / Codex CLI 不支持 JSON Schema 约束。请求带 `jsonSchema` 时，CLI 适配器把 Schema 写进 System 提示并从回复中提取第一个 JSON 对象；HTTP 适配器沿用原生 `response_format`。两条路径最后都用 zod 校验。
3. **真实验收前提**：默认配置的后台任务指向本地网关 `local_magpie`，本机未运行。人工验收前由用户决定后台任务改用哪个 Provider；用真实 CLI / API 联调会消耗用户账号额度，执行前先征得同意。自动化测试一律使用伪 Provider。
4. **toast**：1B 引入 toast 组件，同时补上 1A 留下的「工作区已打开 / 已创建」成功提示。
5. **双语错误**：摄入失败、对话失败等原因沿用 1A 的做法，以结构化对象传给界面翻译。

## 不在本计划内

- 多标签自由分屏、概念编辑器、脑图、快照时间轴界面（1C）。1B 的中间区一次只显示一个会话，通过左栏 `sessions/` 或队列切换。
- 内置浏览器、浏览器划词、下载入库、右键摄入（1C）。1B 的摄入入口只有「摄入」按钮和拖放文件到左栏。
- 体验打点与诊断包（1C）。

## 关键设计决定

| 主题 | 决定 | 理由 |
| :--- | :--- | :--- |
| HTML 正文 | `linkedom` + `@mozilla/readability` + `turndown` | 主进程里无需完整 jsdom，linkedom 更轻；三者都是成熟库 |
| PDF | `pdfjs-dist`（Node 端，按其文档使用 `@napi-rs/canvas` 渲染页面） | roadmap 既定；pdf.js 官方支持的 Node 渲染方式 |
| 结构化输出 | 所有后台任务（路由、骨架抽取、疑似核销、编译）都要求按 JSON Schema 输出，并用 zod 校验，校验失败按失败处理 | 后台写盘前必须可验证，不信任模型输出 |
| 状态机 | 纯函数 reducer，状态与事件全部列表化 | 便于做转移表测试，也便于文档逐条对应 |
| 编译输出 | 模型返回整篇重写后的 Markdown；先校验 Frontmatter，再与磁盘最新版比对，经 1A 的 `writer` 提交 | 与 roadmap §3.3「全文重写 + 同轨快照」一致 |
| Prompt Cache | 会话开始后 System 前缀（INDEX + 父级摘要）固定不变；新内容只追加在消息尾部 | 保护缓存命中率，roadmap §3.2 要求 |
| 测试中的模型 | 确定性伪 Provider，按任务类型回放 fixture | 测试不联网、可重复 |

## Scope（涉及文件）

```text
新增
├── docs/logic/ingest.md               # R-ING-*：类型分流、章节切分、复杂 PDF 判定阈值、缓存结构
├── docs/logic/kickoff.md              # R-KICK-*：骨架合并（slug 规则、去重）、初始状态、切入问题数量
├── docs/logic/queue.md                # R-Q-*：入队入口、状态转移表、置顶 / 归档、疑似核销阈值
├── docs/logic/context.md              # R-CTX-*：组装顺序、父级摘要（临时 / 最终 / 回填）、语料路由
├── docs/logic/compiler.md             # R-COMP-*：串行 FIFO、防抖合并、立即编译、校验失败不写盘、mastered 跃迁
├── src/shared/schema.ts               # 扩充：QueueItem、Session、RawCacheMeta、各任务的输出 Schema
├── src/main/ingest/detect.ts          # 按扩展名与内容嗅探分流
├── src/main/ingest/html.ts            # Readability + turndown → Markdown
├── src/main/ingest/code.ts            # 保留源码，按文件结构建索引
├── src/main/ingest/pdf.ts             # 文本层提取、章节切分、版面质量评估、按页渲染图片
├── src/main/ingest/pdf-vision.ts      # 图片分批交给 pdf_vision，结果写入缓存
├── src/main/ingest/pipeline.ts        # raw/ 新文件 → 解析 → 缓存 → Kickoff；状态推送界面
├── src/main/learning/kickoff.ts       # 骨架抽取与合并、切入问题生成
├── src/main/learning/queue-machine.ts # 纯状态机
├── src/main/learning/queue-store.ts   # queue.json 读写（经 writer）
├── src/main/learning/sessions.ts      # sess_*.md 读写、父子关系、摘要生成与回填
├── src/main/learning/context.ts       # 上下文组装，记录 context.assembled
├── src/main/learning/raw-router.ts    # 依据 raw_cache 元数据选 1–2 个片段
├── src/main/learning/resolver.ts      # 每轮后扫描疑似核销
├── src/main/learning/mastery.ts       # 概念 mastered 跃迁规则
├── src/main/learning/compiler.ts      # 串行防抖编译队列，记录 compiler.commit
├── src/main/learning/chat.ts          # 主对话：流式输出、/q 拦截、盲区气泡解析
├── src/renderer/store/learning.ts     # zustand：队列、会话、编译状态
├── src/renderer/chat/ChatView.tsx     # 原型 renderChatView：消息、隔离上下文标签、输入框、/q 提示
├── src/renderer/chat/BlindSpotBubbles.tsx
├── src/renderer/chat/SelectionPill.tsx# 对话内划词 ⌘J 入队
├── src/renderer/queue/QueueView.tsx   # 原型 renderQueueView / renderQueueCard
├── src/renderer/shell/CompilerPill.tsx# 顶栏编译状态（已同步 / 防抖合并中 / 立即编译）
├── src/renderer/shell/Toasts.tsx      # 原型 toast
├── tests/fixtures/                    # 文本 PDF、无文本层 PDF、双栏 PDF、HTML、模型回放
└── tests/node/** tests/renderer/**

修改
├── .specs/prototype/...html           # 第 0 步补原型
├── src/main/index.ts / src/preload/index.ts / src/shared/ipc.ts
├── src/renderer/shell/{LeftPane,CenterPane,RightPane}.tsx
└── src/renderer/i18n/locales/{en,zh}.json
```

## 分步检查单

### 0. 补原型（完成后暂停，等待确认）
- [x] 拖放文件到左栏时的落点高亮；摄入进行中与失败的状态（树节点和 toast）。
- [x] 对话流式输出中断或模型报错的状态，以及重试入口。
- [x] 熔断触发时的全局提示和恢复入口（带「恢复后台任务」按钮的 toast，配合 1A 的左栏熔断卡片）。
- [x] 没有会话时中间区的空状态（引导从队列开始探索）。
- [x] 中英文、深浅主题各覆盖一遍。

### 1. 摄入
- [ ] 分流：`.html/.htm` → HTML；常见代码扩展名 → 代码；`.pdf` → PDF；`.md/.txt` → 直接缓存；其他类型提示不支持。
- [ ] HTML：提取正文，转成 Markdown 存入 `raw/`（剪藏）和缓存。
- [ ] PDF：提取文本层，按标题层级或字号切分章节，写入 `raw_cache/<sha>/{meta.json,text.md,sections.json}`。
- [ ] 复杂 PDF 判定：文本层缺失（每页字符数低于阈值），或阅读顺序乱序率超过阈值（阈值写进文档并配已知答案测试）→ 按页渲染图片 → 分批交给 `pdf_vision` → 结果写入缓存。
- [ ] 章节摘要：用快模型生成，供 `raw_router` 检索。
- [ ] 同一文件按内容哈希去重；重复摄入直接复用缓存。
- [ ] 测试：三种 PDF fixture 分别得到期望的分流结果和章节；HTML fixture 得到期望的 Markdown；判定阈值有边界用例。

### 2. Kickoff
- [ ] 骨架抽取的输出 Schema：概念列表（标题、父子关系、关联语料）+ 3–5 个切入问题。
- [ ] 合并规则：标题归一化后生成 slug；同 slug 视为已有概念，只补充 `related_raw`，不覆盖状态和正文；新概念的状态为 `blind_spot`。
- [ ] 一次 Kickoff 的所有写入只打一个快照；完成后刷新 `INDEX.md`，切入问题入队（`source: kickoff`）。
- [ ] 测试：新建、合并、冲突（同名不同父）三类情况，结果与期望一致。

### 3. 问题队列状态机
- [ ] 转移表：`open → exploring`（发起探索）、`exploring/open → suspected_resolved`（后台命中）、`suspected_resolved → resolved`（用户确认）、`suspected_resolved → exploring`（用户驳回）；其余转移一律拒绝。
- [ ] 置顶、归档与状态互不影响；归档的问题不参与 mastered 判定。
- [ ] 三种入队：`/q {问题}` 被拦截，不发给模型；对话内划词按 `⌘J`；勾选回复底部的盲区气泡。
- [ ] 测试：完整转移表（每对状态 × 每个事件），三种入队方式写入的字段正确。

### 4. 会话与上下文
- [ ] 从队列点击或按 `⌘Enter` → 新建隔离会话 `sess_<id>.md`，记录 `concept_id`、`question_id`、`parent_session_id`。
- [ ] 组装顺序固定：INDEX.md → 父级摘要 → `raw_router` 选出的 1–2 个片段；记录 `context.assembled`（各段长度、来源、总字符估算）。
- [ ] 父级摘要：父会话尚未关闭时即时生成临时摘要注入，已启动的子会话前缀不再变动；父会话关闭或切换时生成最终摘要，回填到所有仍为 `open` 的子问题。
- [ ] 主对话流式输出到界面；回复尾部的盲区气泡按约定格式解析，解析失败时不显示气泡，不影响正文。
- [ ] 测试：组装顺序与内容、临时 / 最终摘要的回填范围、前缀稳定性（同一会话多轮 System 前缀完全相同）。

### 5. 疑似核销与 mastered 跃迁
- [ ] 每轮对话结束后，后台 `queue_resolver` 扫描所有 `open/exploring` 问题，输出 `{id, confidence, draft_answer}`；置信度达到阈值（写入 `config.yaml`，默认 0.75）→ `suspected_resolved` + `suspected_evidence`。
- [ ] 用户确认 → `resolved` → 生成编译请求。
- [ ] mastered 规则：某概念下所有未归档的问题都已 `resolved`，且至少有 1 条结论 → `exploring` 跃迁为 `mastered`，经编译队列写回并刷新 INDEX。
- [ ] 测试：阈值边界、驳回后的状态、mastered 的正例与反例（含归档问题、无结论）。

### 6. 编译队列
- [ ] 每个项目一个串行 FIFO；同一会话在 `compile_debounce_ms` 内的请求合并为一批；「立即编译」跳过等待。
- [ ] 执行时从磁盘读取最新概念文件作为输入（保留外部手写修改）→ 模型全文重写 → 校验 → 经 `writer` 打快照并提交 → 刷新 INDEX → 记录 `compiler.commit`（合并的轮次、变更文件、snapshot_id）。
- [ ] 校验失败或调用失败：不写盘，记录错误，界面提示，可重试。
- [ ] 测试（伪定时器 + 伪 Provider）：防抖合并、立即编译、串行顺序、外部修改被保留、失败不写盘。

### 7. 界面（按原型与第 0 步补充）
- [ ] 中间区：ChatView（消息、隔离上下文标签、`/q` 拦截提示、盲区气泡、划词入队浮条）。
- [ ] 右栏队列：按概念分组、状态徽标、置顶 / 归档 / 筛选、疑似核销证据卡与「确认核销」、发起探索。
- [ ] 顶栏编译状态与「立即编译」；toast；左栏「摄入」按钮与拖放。
- [ ] 新文案中英 key 同步；深浅主题与窄屏检查。
- [ ] 测试：三种入队方式、确认核销后的状态与徽标、编译状态切换。

### 8. 收尾
- [ ] `pnpm check`、`pnpm build` 通过；用真实 Electron（配置真实 Provider）走一遍「完成标志」流程，并核对日志追溯。
- [ ] 关键结论同步到 roadmap，勾选「v0.1 阶段 1B」；删除本计划文件。
