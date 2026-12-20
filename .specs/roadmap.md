# Sinter 项目路线图

> 2026-12-13 · v0.1 已验收。v0.1.1（A）进行中，性能目标未达标；v0.1.2（B）与 v0.1.3（C）离线验收完成，真实 Office 文件、真实视觉转录、真实异构模型与真实网站抓取未验证。本文记录架构、产品边界和验收标准，文件级任务见 [v0.1.x 开发计划](plans/0.1.x-document-ingest-and-research.md)。文中提到的 `Sinter-Acceptance/…` 验收记录保存在作者本机，未随仓库发布。

## Goal

构建面向 macOS 的本地 AI 学习工作台。用户可以从资料中提出问题，在隔离会话中探索，将确认的答案沉淀为概念。需要做判断时，再把结论升格为论断、查证原文、检验失效条件并导出研究简报。日常学习无需创建论断。

## Scope

| 版本 | 用户能做什么 | 边界 |
|---|---|---|
| v0.1 · 已验收 | 导入材料、独立探索、核销问题、编译概念、回退快照、导出诊断 | 当次真实验收覆盖文本型 PDF，复杂页读图与 Office 尚未验收 |
| A · v0.1.1 | 从 PDF 回答定位到原文，按页处理复杂内容，缩短首次学习与对话等待 | 首先验证 Codex 图片与响应速度。运行时替换取决于实测 |
| B · v0.1.2 · 离线已验收 | 从 DOCX、XLSX、PPTX 查找段落、表格、图表和备注 | 优先保留原生数据。无法还原的视觉内容逐页提示；PPTX 有本机 LibreOffice 时渲染风险页并读图 |
| C · v0.1.3 · 离线已验收 | 核验信源、创建论断、查看双灯、处理质询、导出 Research Brief | Deep Research 默认只列原链，用户勾选后批量抓取公开页。论断由人裁决 |
| v0.2 | 用户发起 L1.5 只读共驾，管理休眠标签、合并重复问题、比较快照 | 在独立标签组运行，登录与验证码交由用户处理 |

v0.1.x 不引入 Python Sidecar、浏览器插件、独立文档解析服务或额外分屏引擎。不自动切换收费服务。所有研究功能均沿用本地项目隔离与模型调用预算。

## 技术栈

- 桌面应用：Electron（macOS 优先）
- 前端：React、TypeScript、Vite
- 主进程：Node.js、TypeScript
- 数据：本地文件夹、Markdown、YAML、JSON 和 JSONL
- 工具链：pnpm（`pnpm-lock.yaml` 入库）、Node 26 LTS（`.nvmrc`）、electron-vite、TypeScript 6（strict）、Tailwind CSS v4、Vitest + Testing Library、ESLint + typescript-eslint、GitHub Actions（macOS）
- 界面库：i18next / react-i18next、react-resizable-panels（三栏布局）、lucide-react、@fontsource（Inter、JetBrains Mono 本地打包）
- 图谱、存储与解析使用 React Flow、chokidar、Zod、YAML、@llamaindex/liteparse、Readability 和 Turndown。
- Office 解析：mammoth（DOCX）、jszip + fast-xml-parser（XLSX、PPTX 的 OOXML）、numfmt（XLSX 显示值）。不用 exceljs（2024-12 起无更新，解包 21.8 MB）。复杂幻灯片可用本机 LibreOffice 辅助渲染，安装包不内置办公套件。四个依赖含传递依赖共 7.75 MiB，均为宽松许可。

## 工程约定

- **本地检查**：`pnpm check` 依次运行 lint、typecheck、test；`pnpm build` 构建产物到 `out/`。`pnpm test:e2e` 运行离线 Electron 回归。CI 在 push 和 PR 上覆盖上述检查。
- **目录**：`src/main`（主进程）、`src/preload`（`contextBridge`，只暴露 `window.sinter`）、`src/shared`（三端共用的 IPC 契约 `ipc.ts`）、`src/renderer`（React）。测试按运行环境分为 `tests/node` 与 `tests/renderer`。
- **IPC**：所有通道集中在 `src/shared/ipc.ts`。主进程 handler 由 `createIpcHandlers` 构造，可以脱离 Electron 单测；渲染进程传来的参数一律先校验。
- **Design tokens**：`src/renderer/styles/tokens.css` 是颜色、阴影、动效、字体的唯一取值来源，从原型原样复制。`global.css` 的 `@theme` 把 tokens 映射为 Tailwind 工具类（`text-fg`、`bg-sidebar`、`border-line-subtle`、`bg-accent/20` 等）。测试会阻止渲染层出现裸色值。
- **主题**：深浅两色主题共用同一组 token 名。未手动选择时跟随 macOS 外观并实时响应；点击切换后保存为显式选择（`localStorage: sinter.theme`），同时通过 IPC 同步 `nativeTheme` 和窗口底色。窗口底色常量 `WINDOW_BACKGROUND` 由测试保证与 `--bg-app` 一致。
- **对比度**：正文、二级文字、强调文字和状态色在两种主题、所有表面上都 ≥ 4.5:1，由测试校验。三级文字 `--c-fg-3` 在深浅两套主题的所有表面上也都达到 4.5:1（v0.1.6 把深色的 `94 98 110` 提亮到 `130 135 150`），仍只用于时间戳、ID、快捷键提示等非正文信息。
- **双语**：默认英文，可切换中文并持久化（`localStorage: sinter.lang`），同时更新 `<html lang>`。文案在 `src/renderer/i18n/locales/{en,zh}.json`，测试保证两份 key 完全一致且没有空值。
- **布局**：左 / 右栏可拖拽、可折叠，宽度与折叠状态持久化。窗口宽度 < 1024px 时两侧栏自动折叠，顶栏出现展开按钮。`⌘1 / ⌘2 / ⌘3` 把焦点切到左 / 中 / 右栏。
- **依赖安装**：pnpm 11 默认拦截发布未满 1 天的版本，选版本时取已过等待期的版本，不加豁免。Electron 45 在首次运行时才下载二进制（无安装脚本）；本机走代理时需设置 `ELECTRON_GET_USE_PROXY=1`。
- **业务规则文档**：`docs/logic/*.md`，每条规则编号 `R-<域>-<序号>`，测试名以 `[R-xx-nn]` 开头；`tests/node/traceability.test.ts` 保证文档与测试的编号双向一致。
- **1C 分屏选型**：复用 react-resizable-panels v4 的 Workspace 与 Tabset。离线浏览器已验证四类标签、拖动拆分、布局序列化和重新加载，保留一个分屏引擎。

## v0.1 实现基线

- **模块位置**：`src/main/fs`（Frontmatter、概念树、INDEX 投影、内部写入表、唯一写盘入口 `Writer`、chokidar 监听）、`src/main/history`（快照）、`src/main/observability`（日志、脱敏、trace）、`src/main/providers`（CLI / HTTP 适配器、路由、login shell 环境）、`src/main/workspace`（配置、锁、骨架、`Workspace`、`WorkspaceManager`）、`src/main/services.ts`（IPC 背后的应用服务）。渲染层状态用 zustand（`src/renderer/store`）。
- **写盘与刷新**：所有写盘经 `Writer.commit`（快照 → 登记哈希 → 原子写 → 通知刷新）。监听器只负责外部编辑；内部写入由 `Writer` 主动触发刷新，不依赖监听器。原子写入的临时文件路径登记为内部临时路径，监听器忽略它的事件（R-FS-09）。`INDEX.md` 不进快照，但用户自己写的 `INDEX.md` 首次被覆盖前会进快照（R-FS-11）。
- **双语与结构化错误**：无效文件、Provider 异常、熔断原因由主进程以结构化对象（`FileProblem` / `HealthProblem` / `CircuitCause`）传给界面翻译；`INDEX.md` 与日志保留英文原文。
- **Office 摄入**：`src/main/ingest/{docx,xlsx,pptx,ooxml,office-render}.ts`。`ooxml.ts` 做包结构与解压大小检查；`office-render.ts` 查找并隔离运行 `soffice`（90 秒超时，临时目录必清）。缓存元数据 `render_problem` 记录 PPTX 视觉降级的原因与页码，文件列表与来源页据此提示。规则见 `docs/logic/ingest.md` 的 R-ING-15 ~ R-ING-22。
- **Provider**：`gateway` 与 `api_key` 共用一个 HTTP 适配器（`http.ts`）；CLI 与 API Key 都使用 login shell 完整环境（R-PROV-10）。CLI 协议有离线回放测试，Codex 文本调用已通过 v0.1 真实验收。API Key 的 `safeStorage` 持久化推迟到出现密钥输入界面时。
- **熔断**：失败计数包含前台与后台调用，但熔断只拦截后台任务；Token 预算只统计后台调用。
- **测试隔离**：环境变量 `SINTER_USER_DATA_DIR` 把 userData 指向临时目录，真实应用验证与后续 e2e 不会改动用户的最近工作区列表。

## 里程碑

- [x] 初始化工程骨架、依赖锁文件、本地检查与 CI。
- [x] 确认覆盖中英文及界面状态的 UI 原型和 design tokens（深浅两色主题）。
- [x] v0.1 阶段 1A：文件系统契约、快照、日志和模型路由。
- [x] v0.1 阶段 1B：文档摄入、状态机、上下文与编译队列。关闭工作区时会处理仍在防抖期内的编译请求。
- [x] v0.1 阶段 1C：桌面交互、内置浏览器、体验打点与诊断包。
- [x] 按 §7.2 验证 v0.1 端到端学习闭环。
  - 2026-12-12 本地回归通过。pnpm check 覆盖 lint、类型检查和 218 项测试，pnpm test:e2e 的离线 Electron 用例与 pnpm build 通过。
  - 真实验收用 Playwright 驱动生产构建的 Electron。在独立空项目中，经本机 HTTP 页面下载 [Bitcoin 白皮书](https://bitcoin.org/bitcoin.pdf) 原件（9 页，SHA-256 前缀 b1674191a88ec5cd）。仅验收项目配置 Orca Codex CLI 0.177.3 与 gpt-6.2-astra。11 次调用均成功，无重试。
  - 摄入生成 7 个概念和 5 个问题。围绕 c_02 进行两轮隔离对话，起始问题、/q、气泡、划词共 4 项经疑似核销和人工确认，3 次编译提交覆盖全部 4 个问题，trace_id 与快照对应。概念自动从 blind_spot 经 exploring 变为 mastered，INDEX 为 1/7。退出时会话摘要落盘。
  - 编辑后回退与原文件逐字节一致。3 次体验打点均关联真实模型调用，导出 Markdown 与预览一致。首次打点时尚无快照，报告明确提示缺失。
  - 已知限制：字号启发式将一行公式误识别为章节标题。此次验证覆盖文本层 PDF，未覆盖复杂 PDF 的视觉识别（当时的 Sinter CLI 适配器拒绝图片输入）、外部站点登录或关闭入库后的系统实际另存。
- [ ] A · v0.1.1 完成 PDF 页级解析、引用回查、Codex 图片与性能对照，按 §7.3 验收。
  - 2026-12-13 第一批：白皮书的标题、Abstract、§1–§12 与 References 顺序正确，公式误判为零。仅第 2、5 页需要视觉处理。App Server 的文本响应较慢，图像计时对照样本不足且转录被模型拒绝，保留 exec。
  - 同日复测：生产 exec 对自制图页通过页序、公式与表格值核对。真实双栏论文与纯图像扫描通过本地分流，组合文件通过模拟视觉转录和引用回查。配置 PDF.js 本地解码资源后，NASA 两个扫描原页的视觉转录通过页标记、6 组图示标签、48 个数字和 2 个公式核对。JPL 的印刷页码未转录。
  - 隐藏 OCR 分流已验收。JPL 原件第 78 页自动判为视觉，单页从常规摄入口生成的 PNG 与此前送测图逐字节一致。回放已核验响应后，表格缓存和引用均保留正确数值。BERT 16 页仍全部本地提取。
  - A3 用 BERT PDF 运行当前版本三轮及 v0.1 对照一轮。导入到问题可选中位数为 34.33 秒（n=2），对照单次为 58.19 秒。空项目本地选题中位数为 81.1 毫秒（n=2）且无模型调用。首段可见、疑似核销和同类后台输入均未达到本阶段目标。第三轮的回答与核销界面计时缺测，报告按已有记录定稿。
  - 2026-12-13 A3 学习链路批次：同一问题并发开始只建一个会话、只路由一次（真实并发回归轮验证）；正文 ≤ 12,000 字符的文档用一次 `wiki_compiler` 调用产出摘要、概念和切入问题，长文档保持两段调用；恰好一个候选命中问题词且片段 ≤ 4,000 字符时本地选取。BERT 同口径复测 4 轮、28 次调用：导入 29.46 秒（目标 ≤20 秒，未达标）、首段可见 10.38 秒、疑似核销 8.56 秒、后台同类输入 −4%～−6%，均未达标。短文档 ≤20 秒只做了离线验证。记录见 `Sinter-Acceptance/2026-12-13-a3-latency/report.md`。
- [x] B · v0.1.2 完成三种 Office 格式摄入和视觉缺失提示，按 §7.3 验收（离线）。
  - 2026-12-13 `pnpm check` 覆盖 lint、类型检查和 326 项测试，pnpm build 与离线 Electron e2e 通过。记录见 `Sinter-Acceptance/2026-12-13-b-office/report.md`。
  - DOCX：H1–H6 章节、脚注、表格行，无页码引用。XLSX：每个工作表一个章节，显示值、原值、公式、错误、空值与零分开，≤50 行整表一个范围、更大的表按 ≤20 行分块，锚点如 `sheet1_A41-C60`。PPTX：按演示顺序读取标题、文本、组合形状、原生表格、图表缓存与备注，每个对象一个片段，`page` 为幻灯片号。三者共用 OOXML 包检查（非 ZIP、缺主部件、越界路径、200 MiB 解压上限）。
  - PPTX 的 SmartArt、连线、图片所在页：有本机 LibreOffice 时隔离转换为 PDF、按「第 k 页对应第 k 张可见幻灯片」映射并走 `pdf_vision`，转录作为 `Visual:` 对象并入；未找到、超时、页数不符或失败时保留原生文本，文件列表与来源页提示受影响页并可补导 PDF。本机 LibreOffice 26.8.3.1 实测 4 张幻灯片（1 张隐藏）渲染为 3 页，1.9 秒。
  - 浏览器链接摄入按字节命名，Office 文件不再存成 HTML。同名 `study` 的三种格式已知答案夹具逐项比对通过。
  - 已知限制：夹具由代码生成，另用 exceljs、pptxgenjs 抽查，未用 Word、Excel、PowerPoint 保存的真实文件；真实视觉转录与真实 SmartArt、连线的渲染完整度未验证；DOCX 脚注位于文末章节；XLSX 大表没有样本摘要；摄入没有取消入口；不支持 `.xls`、`.ppt`。
- [x] C · v0.1.3 完成信源、原链、论断、双灯和简报，按 §7.3 验收（离线）。
  - 2026-12-13 `pnpm check` 覆盖 lint、类型检查和 452 项测试，pnpm build 与离线 Electron e2e 通过。记录见 `Sinter-Acceptance/2026-12-13-c-research/report.md`。
  - 信源与原链：全局名录 `~/.workbench/sources.yaml` 热加载，出错保留最近有效值；单篇判定按「人工 ▸ 名录 ▸ 模型推断」，存项目内并按内容哈希保留；链接本地提取、默认全未选、零预取；批量抓取不带登录状态、逐跳检查私网、跨站跳转只列候选、可取消可重试。
  - 论断：`claims/*.md` 与概念同轨监听、快照、回退；`status` 只有人的命令能改；AI 起草只给措辞建议，证据只取文本里回查有效的锚点；队列新增 `claim_challenge`。
  - 双灯与冲击：证据灯覆盖率 / 准确率与灯值由本地规则得出，版本键不含自身 Frontmatter 故不自循环；抗压检查手动运行，要求已声明且不同于编译模型的 `family`；质询可转问题、归档或忽略，处置完由人标记完成；新资料命中人工确认的失效条件只提示。
  - 简报：只由项目已有内容拼成，缺失来源标未核实，预览与导出同一哈希，与诊断包分开导出。
  - 已知限制：无真实模型、网站或异构模型实测；概念灯不在脑图上；`unverified_fact` 与模型推断层级未做；全量测试时文件监听用例偶发超时。
- [x] 代码审查整改（2026-12-13，离线部分）：`pnpm check`、build、离线 e2e 通过。
  - 安全：IPv6 内网判断先展开为 8 组（含 IPv4 映射、NAT64、6to4），实际连接由套接字自己的解析再次拒绝私网结果（`undici` Agent），防 DNS rebinding；浏览器文档读取按流限 5 MiB 与 30 秒；主窗口拦截 `will-navigate`；日志脱敏补 Gemini 密钥、JWT、网址账号密码并防循环引用；`log_full_prompts` 默认关闭。
  - 可靠性：`reply()` 任何失败都释放 `busy`；关闭工作区时中止前台回复、清空摄入队列、取消摄入与审计的模型调用（编译批次仍提交）；监听按相对路径判隐藏目录，仅对有内部写入登记的文件按流算哈希；CLI 取消补 `SIGKILL` 兜底，超长系统提示词走 `--system-prompt-file`（该参数 `--help` 未列出，属未文档化选项）；原生视图同步每帧至多一次。
  - 缓存与 Token：Anthropic 请求带 `cache_control`（系统提示词 + 上一轮）；审计版本键拆出只含模型所见内容的 `llm_key`，来源评级变化只本地重算灯值；三个后台任务稳定内容在前；CLI 对话记录首轮也带标签；编译防抖 90 秒、审计防抖 60 秒；熔断预算按缓存读取 × 0.1 折算。
  - 兼容：默认配置不再指向作者本地网关（后台任务走 `claude_cli`，`pdf_vision` 走 `direct_api`）；`login shell` 环境在「重新检查」时刷新，csh/tcsh 改用 `-ic`；OpenAI 兼容网关对 `stream_options`/`json_schema` 返回 400 时降级重试；SDK 客户端复用；HTML 回退去掉脚本和样式；抓取使用常见浏览器形态的 UA，403 不再一律当登录墙，批次取消互不影响。
  - 原链抓取（后续调整）：抓到的文件只存入 `raw/`，不自动摄入（不烧摘要与冷启动额度），由人在文件列表手动摄入；单次抓取最多 20 项（界面禁用其余勾选框，服务端拒绝超限请求）。未做：抓取文件分子目录、入库前预览。
  - UX-05 杂项已清：右栏改受控 prop、不再靠 `key` 重建；下载落盘重试上限 5 次、文件名改正则提取；浏览器挂载无窗口时报错而非 `!` 断言；LibreOffice 用 `pathToFileURL`；锁文件只由持有者释放、接管后回读防双写。未做：TOK-06（单轮网页附件不入历史，属取舍）；LibreOffice 的 `PATH` 不透传登录 shell（用绝对路径启动，已够用）。
  - 待用户实测：真实模型下的 `cacheHit` 提升、网关兼容、真实 Office 文件、公开网页 403 与重定向，清单见 `~/Downloads/sinter_real_env_verification.md`。
- [x] D · v0.1.4 核心体验打磨（离线部分）：`pnpm check`、build、离线 e2e 通过；真实环境验收待用户执行。
  - 来源：`Downloads/sinter_hardening_cache_and_ux_plan.md`；Phase 1、2 及 Phase 4 的离线项随「代码审查整改」完成，Provider 就地配置以设置对话框实现。
  - 资料与摄入（R-ING-25/26）：点击 raw/ 文件在来源标签页打开，逐片段「上一/下一」与章节下拉；摄入可按文件取消（排队直接移出，进行中只中止该文件，LibreOffice 进程组被终止，不算失败、不写半成品缓存）；LibreOffice 用登录 shell 的 `PATH`。
  - 对话（R-CTX-10）：多行输入（Enter 发送、Shift+Enter 换行）；完整 Markdown（GFM）与 KaTeX 公式，引用仍可点击，不渲染原始 HTML，仅 https 链接可点；上滚暂停吸底并有「回到最新」；发送失败恢复文本；复制按钮；划词浮窗随滚动消失并限制在窗口内。新增依赖 `react-markdown`、`remark-gfm`、`remark-math`、`rehype-katex`、`katex`；包体增量：KaTeX 字体约 1.1 MB，渲染进程主 JS 约 2.97 MB。
  - 队列（R-Q-09）：手动新建问题（`manual`），探索进行中显示「打开中…」并防连点。
  - 概念（R-DESK-06）：默认阅读视图，可切编辑；关联资料改为 raw/ 复选框与标签；版本冲突可逐行对比、用我的版本覆盖（对磁盘当前哈希保存）或载入磁盘版本。
  - 其他：Provider 面板「重新检测」「打开设置」；顶栏简报图标；锁文件接管用原子替换。
  - 已知限制：e2e 中拖拽拆分与「全部疑似核销」等步骤依赖真实时序，约 1/8 的运行会偶发失败，重跑通过；全量测试里文件监听用例在机器繁忙时偶发超时（已把默认超时调到 15 秒）。
  - 待用户实测：长对话里的公式与表格渲染、取消一个正在读图的 PDF，另见 `~/Downloads/sinter_real_env_verification.md`。
- [x] E · v0.1.5 交互闭环与体验打磨（离线部分）：`pnpm check`、build、离线 e2e 通过；真实环境验收待用户执行。
  - 来源：`Downloads/0_1_5_ux_polish_plan.md`，基线 `b468924`；按你的指示免原型确认，设计依据见 `.specs/prototype/0.1.5-polish.html`。
  - WP1 论断页（R-DESK-07）：论断的未保存文字进入统一草稿表，关闭标签、切换项目、退出都会先确认，「保存」逐个写盘、任一失败则保留；论断页对齐概念页（阅读/编辑、引用可点、关联概念与关联资料改为勾选）；冲突可对比、用我的版本覆盖或载入磁盘版本。
  - WP2 设置：Provider 可选云端 API / 网关（不需要密钥）/ 命令行工具（只填命令，保存前检查 PATH）；项目自己的 Provider 也能编辑；移除需行内二次确认并说明会删钥匙串里的 Key；路由表有「家族」列与任务可读名、用途说明；Test/Save 有忙碌态；模型与家族 Enter、失焦保存，Esc 或关闭前先保存正在输入的值。
  - WP3：代码块（含流式中未闭合的）里的引用原样保留，代码块有复制按钮；http(s) 链接默认在内置浏览器打开，Alt/⌘ 点击走系统浏览器；缓存弹层最高 70% 窗口高度并随后台编译/摄入刷新；进行中的资料行分两行，未摄入提示带「立即摄入」。
  - WP4 图谱（R-GRAPH-03）：缩放/适应/缩略图控件与「整理布局」（只改坐标）；节点两行卡片；新建概念框写明去向并可一键清除父级；改父级拖到目标上时高亮并提示，松手后弹出带「撤销」的提示。
  - WP5：外链「选前 N 条 / 清空」，抓取后已抓取项自动取消勾选、失败项保留；历史面板时间本地化、只显示变更 hunk（前后各 3 行）并带 +/− 统计、大改动默认折叠、恢复确认态可取消（R-SNAP-06）。
  - 已知限制：图谱的拖拽与整理布局只在组件层用模拟的 React Flow 测过，真实画布手感待实测；`cli` 类型 Provider 不支持参数；e2e 在本轮改动前后各用 8～10 次运行对比过：回答里的 Markdown 组件若每次渲染重建会丢失文本选择、缓存弹层在收起时监听后台事件会拖慢时序敏感的 e2e，两者都已修复，当前连续 10 次通过。
- [x] F · v0.1.6 体验闭环、键盘导航与 Linear 化 UI（WP1 内联驳回/设置入口/可点锚点；WP2 统一 Modal、按钮、输入与 design tokens；WP3 ⌘K 全项目搜索、⌘W 应用菜单、左栏筛选/折叠/键盘导航、悬停显露、队列手动问题编辑；WP4 资料面板摘要、阅读器翻页、浏览器前进后退态、简报批量选择、账本行内编辑、可搜索日志）。已知限制：⌘W 仅经应用菜单；队列编辑仅限手动且未回答的问题。
  - 来源：`Downloads/0_1_6_ux_and_linear_ui_plan.md`，基线 `2846b74`，已对照代码核实；补充了 `⌘W` 需改应用菜单、暗色三级字提亮要同步原型与对比度测试、手动问题删除的限定条件。
  - 待做：抗压检查内联反驳（去掉 `window.prompt()`）、证据锚点可点、论断提炼弹窗补全、多行气泡与上下文胶囊、仅生成中的会话关闭才确认、`INDEX.md` 富文本（WP1）；去发光、加宽分隔线热区、统一按钮/输入框/弹窗、提亮三级字、动效去回弹（WP2）；`⌘K` 跨实体跳转、`⌘W`/`⌘B`、左栏过滤与高亮、`ProviderPanel` 收拢、悬停渐进显露、Toast 关闭与悬停暂停（WP3）；阅读器翻片、浏览器前进后退态与外开、简报全选与复制、台账受控保存、日志搜索与折叠（WP4）。
- [x] G · v0.1.7 核心功能闭环、实体 CRUD 与检索导航（WP1 左栏键盘跳过折叠行、`⌘1` 后 ↓ 直达首行、`⌘K` 滚动跟随/最近打开/新建概念·问题·导入命令、左栏新建概念对话框；WP2 手动问题可选归属概念并可改绑，之后与其他问题一样触发编译与掌握度；WP3 删除资料/论断/会话、会话重命名、新建空白论断、失效资料引用标灰；WP4 会话中途增删资料片段与预算、编译队列明细弹层及「跳过此批」、论断核查摘要；WP5 `⌘K` 正文检索、概念页「关联项」与可点关联标签、没配模型时的三步引导）。规则见 R-Q-11、R-CTX-11、R-COMP-08、R-DESK-13～19。
  - 来源：`Downloads/0_1_7_core_completeness_and_ux_plan.md`，基线 `13bde1b`，已对照代码核实并按下列决定调整：删除资料后保留 `related_raw` 引用并标灰；会话手动附加另计最多 5 段、与自动路由共用 20,000 字符预算；只为新增界面出一份原型（`.specs/prototype/0.1.7-core-completeness.html`）。
  - 与来源文档的差异：快照（R-FS-08）只覆盖概念与论断文件，所以**论断删除可从「历史」恢复，资料和会话删除不能**（资料可能是大文件，会话不在快照范围内），确认框里写明；「跳过此批」丢弃失败的编译批次，对应结论不会写进概念。
  - 已知限制：「最近打开」只存在本机 `localStorage`；全文检索不建索引，只按修改时间缓存文件文本，超大工作区的首次搜索会慢；会话的自动路由片段不能单独移除，只能「重新路由」；删除会话要等进行中的回答与后台摘要结束。
- [x] H · v0.1.8 稳定性根因修复与交互细节打磨（WP1 按 Provider 隔离熔断（只计后台失败，恢复按 Provider）、重摄入去重与取消期「正在停止」、搜索缓存上限与清理、未打开会话不丢更新；WP2 资料删除进系统废纸篓（失败则什么都不删）、回退后问题归属一致、阅读态也能 `⌘S` 保存；WP3 打开工作区失败的中英文提示、内置浏览器转发 `⌘B`/`⌘\`/`⌘,`、标签标题跟随实体；WP4 `⌘K` 不闪烁与单字中文与命中高亮、SourcePicker 预览与多选、Backlinks 探索防连点；WP5 三步引导随真实状态、新建概念框内报因、编译弹层去重并跳过前确认、删除确认忙碌态）。规则见 R-PROV-04/06、R-ING-25、R-DESK-02/06/07/15/17–22、R-CTX-11、R-COMP-08、R-SNAP-07。
  - 来源：`Downloads/0_1_8_stability_and_ux_polish_plan.md`，基线 `ad1ee9b`，已对照代码核实并纠正：回退前的草稿拦截早已存在；废纸篓对象是 `raw/` 原文件（派生缓存仍直接清理）；`⌘W` 在应用菜单里本就可用；打开工作区失败并非静默而是只有英文的系统框；派生缓存路径是 `audits/`、`impacts/`（审计自带内容指纹，回退后自动判为过期）。
  - 已定：熔断按 Provider 隔离、只计后台失败、Token 预算仍全局；只为 SourcePicker 多选预览与命中高亮出一份原型（`.specs/prototype/0.1.8-source-picker-and-highlight.html`）。
  - 已知限制：命中高亮依赖 Chromium 的自定义高亮（Electron 内可用），不支持时只定位不标色；SourcePicker 不显示字符用量（片段大小要读取后才知道），超出预算由后端拒绝并提示；回退后若某个概念被移除，打开着的它的标签显示加载失败，需手动关闭；废纸篓不可用的卷上删除资料会整体拒绝。
- [x] I · v0.1.9 底层可靠性、跨平台与交互边界修复（WP1 切换工作区失败保留当前工作区、编译器关闭时中止与已删概念的死批次、手动核查插队、会话文件按会话串行写与改绑即时推送、失效自动片段不挡手动增删；WP2 HTTP 400 只对点名的字段降级、`api_key` 真实探活、CLI 首字 90 秒 / 总长 10 分钟超时、路由逐份读盘并均衡候选；WP3 Windows 的 `soffice` 查找与全应用 `isMod`、抓取释放错误响应并放宽到 15 MiB、中文简报无英文枚举、简报空选与回执保护；WP4 论断删除清草稿与保存防重入、命中高亮只落目标标签、浏览器摄入失败即时解锁、来源页礼貌聚焦、历史弹窗加载与恢复态；WP5 图谱失败拖拽不报成功且折叠不漏、左栏重命名防劫持与双提交、新建问题上下文重置、气泡防连点、提炼弹窗报错与本地化；WP6 抗压决定与影响面操作锁并保留反驳、设置写操作锁与先 flush、台账失败保留输入、外链单条重试保留其他勾选）。规则见 R-FS-12、R-COMP-09、R-AUD-09、R-CTX-11/12、R-PROV-04/07/12/17/19、R-SNAP-06、R-DESK-02/07/13/15/17/21、R-ING-21/26、R-SRC-01/05、R-BRIEF-02、R-BRW-04、R-GRAPH-03、R-Q-11、R-CLM-05。
  - 来源：`Downloads/0_1_9_reliability_and_edge_cases_plan.md`，基线 `51122b2`，已对照代码核实；计划所列各项都有对应修改与测试。
  - 与来源文档的差异：关闭工作区时编译队列先有 20 秒排空（保护已写的结论），之后才中止在途调用；`isMod` 在 Mac 上只认 `⌘`、其他系统只认 `Ctrl`（不是「两者皆可」，以保持 macOS 行为不变）；路由的本地单条命中仍按「标题 + 摘要 + 片段原文」判断（R-CTX-03 不变），省读盘的办法是逐份读取、读完即丢、第二个命中出现就停，而不是先按标题摘要过滤；抓取与浏览器文档摄入的上限一起提到 15 MiB。
  - 已知限制：Windows 只做了代码与单测，没有 Windows CI；`api_key` 的健康检查现在会发一次网络请求（8 秒超时），离线时显示为不可用；e2e 在时序紧张时偶发一次失败（本轮 15 次里 1 次，重跑通过），与既往的时序型不稳定一致。
- [x] J · v0.1.10 底层数据安全、全链路体验与跨平台收口（WP1 `providers.yaml` 仅缺失时初始化且读错时不覆写、项目级 Provider 的路由 / 测试 / 删前引用检查、Windows 路径归一、概念与日志读盘容错、含空格引文共用一条正则；WP2 外链按报告隔离、同名并发重试、下载带 `origin_url` 并清 `.part`、影响面纳入新概念且只推进成功水位、确认原子化、抗压转问题先改论断且失败可见、新建论断并发重试；WP3 弹窗栈与焦点陷阱、`⌘⇧Z` 放行重做、全仓 `modLabel()`、折叠记忆、设置路由防丢焦点；WP4–WP7 对话、浏览器、阅读器、台账、论断、编辑器、队列、图谱的加载 / 错误 / 防重 / 草稿保护）。规则见 R-FS-06/08、R-OBS-06、R-ING-14/21/24/26、R-PROV-06/17、R-SRC-01/02/04/05、R-BRW-02/04、R-AUD-02/06/07、R-CLM-04/05、R-CTX-10/11、R-DESK-01/06–12/18/19/21、R-COMP-08、R-SNAP-06、R-BRIEF-02、R-Q-01/09/10、R-GRAPH-03。
- [x] K · v0.1.11 产品体验、视觉质感与核心工作流重塑（WP1 `Switch`/`FilterPill`/`Combobox`/`TagInput` 原语、分屏实线与活动分屏线、`h-9` 头部、悬停操作浮层；WP2 去掉左下常驻 Provider 面板改异常条、学习者状态栏、右栏「活动动态」、搜索框形态顶栏、`CompilerPill` 全态可点、中文去黑话、标签图标/中键/右键菜单、红色错误 Toast 与「打开设置」；WP3 地址栏补全与默认搜索引擎、下载开关、图标工具栏与停止/进度条/失败卡片、摄入后「打开查看」、外链打开/复制/摄入/筛选；WP4 原文阅读器顶栏与核验徽章、章节导航与目录、「生成概念」「引入对话」、划词条、选源器摘录与跨资料搜索、判定面板与名录；WP5 对话重新生成/编辑重发（`session.rewind`）、原地停止、`/` 联想、附件条、父摘要弹窗、横向划词条、引用胶囊与代码高亮、空页直接提问；WP6 Markdown 编辑器（格式栏/预览/`[^` 联想/自动保存）、面包屑与状态胶囊与删除、审计摘要条折叠、多选框、忽略可撤销；WP7 队列检索与筛选与 ⋯ 菜单、脑图搜索/图层/fitView/重叠判定/就近排布/`+N`/改父级、简报与历史左右分栏、命令面板图标与诊断分组、设置双标签/模板/已保存/任务定位）。来源：`~/Downloads/0_1_11_product_ux_and_visual_redesign_plan.md`；原型 `.specs/prototype/0.1.11-redesign.html`。与来源文档的差异：默认搜索引擎固定 Google（不按语言切换，遵循默认英文）；「编辑并从此轮重发」丢弃该轮之后的消息，不做分支；主题与语言按钮保留在顶栏（语言标签改 `中 / EN`），未收进设置；无效概念文件点击只给出原因，不能原地修复；来源要求的「关闭当前工作区」「在文件管理器打开路径」需要新增主进程 IPC，未做；模型建议只有已用过的和少量常用模型，没有从服务商动态拉取；从 Raw 生成概念只预填标题与关联资料，不由 AI 起草；右栏分段与顶栏的窄屏折行没有逐像素的截图对比。已知限制：Windows 仍无 CI；`rehype-highlight` 新增依赖。
- [x] L · v0.1.12 重设计缺陷修复与交互精修（WP1 `Combobox` 键盘与上翻与禁用、`TagInput` 批量粘贴与判重高亮、`Switch` 禁用、`Modal` 固定标题与 `aria-modal`、Toast 层级、划选条按真实大小钳位、悬停浮层实色、标签栏滚轮、补全 `.hljs-*`；WP2 停止加载立即恢复、失败重试与外部打开用请求过的地址、`host:port` 与文件名/中文的地址判断、搜索引擎切换与窄屏 `⋯`、外链筛选与空态；WP3 设置按提供商给模型建议并拆出「通用」标签、类型切换清测试、`focusTask` 动态切页、工具栏保撤销栈与选区、`[^` Esc 不复现与按名称/章节/页码搜索、预览同步滚动、标题空校验、简报全选只作用于可见项、历史多行词级差异、`⌘K` 不开旧命中；WP4 检测中不亮告警、论断胶囊自清、标签菜单键盘与批量 `guard`、状态栏路径省略、胶囊热区、活动动态加载/错误/日期/筛选/跳转、工作区菜单与入口；WP5 编辑重发确认、重新生成防连点、视图级 `Esc` 停止、斜杠列表 `Esc`、引用悬停翻转与加载态、首页直提防 IME、没有对话时带着资料开新对话、选源懒加载与范围、备注预览与名录稳定行；WP6 论断改回原值清脏与删除收进 `⋯`、证据/抗压自动展开与撤销加锁、草稿证据截断提示、队列双击避让文字与菜单上翻与气泡桥接、脑图 Enter 循环搜索与论断联动淡化与父级保序）。来源：`~/Downloads/0_1_12_redesign_polish_and_regressions_plan.md`。与来源文档的差异：保留 `claude-fable-5-2` 等真实型号，改为只对使用 Anthropic 协议或 Claude 命令行的提供商建议它们；菜单没有统一抽成通用浮层组件，只在各自位置做了边界翻转与外部点击/Esc；`CompilerPill`/`CitationChip` 的浮层用测量后微调而非 Portal；选源搜索范围默认「当前文件」；「重新生成」没有加确认；标签栏溢出渐隐依赖库自带的 `data-overflow-*` 属性，未另加监听。已知限制：Windows 仍无 CI。
- [x] M · v0.1.13 状态一致性与交互精修。六个工作包覆盖桌面窗口与菜单、工作区隔离、基础组件、浏览器和来源、对话、编辑器与审计、图谱和设置。保存成功后回读核对提交内容再更新后续草稿版本。切换不兼容供应商时等有效模型填入再写路由。设计见 [双语原型](prototype/0.1.13-hardening.html)。本地 pnpm check 通过 100 个测试文件、884 项测试，生产构建与 Electron 离线端到端通过。Windows 和 Linux 快捷键由平台参数测试覆盖，未做这两个平台的真机验收。
  - 来源：`Downloads/0_1_10_data_safety_and_ux_hardening_plan.md`，基线 `4be76c4`；主进程条目逐条核实属实，渲染端先复现再改。来源表格写 70 项，正文条目更少，按正文逐条实现。
  - 与来源文档的差异：首次启动按系统语言选界面语言未做（`AGENTS.md` 规定默认英文）；`⌘⇧Z` 保留为「历史」，只在输入区内放行原生重做；概念文件被外部删除时只提供「复制文字 / 放弃」，不提供原地重建；主题按钮切到与系统一致时回到「跟随系统」；下载来源地址存在待处理文件旁的 `.origin` 小文件里；置顶的问题始终排最上，即使它是某个问题的后续。
  - 已知限制：Windows 仍只有代码与单测，没有 Windows CI；浏览器空白页时原生视图让位以显示提示；多数新增界面状态沿用现有样式，没有单独出新原型。
- [x] N · v0.1.14 性能回归止血、桌面交互与组件精修（WP1 桌面主进程与外壳性能、WP2 通用基础组件与通知与活动日志、WP3 浏览器与来源台账与外链、WP4 对话确认态与会话隔离与选源、WP5 草稿拦截与编辑器与主张审计与队列、WP6 图谱与弹窗与设置页；共 50 项）。来源：`~/Downloads/0_1_14_ergonomics_and_regression_polish_plan.md`，基线 `6c92d06`；计划见 `.specs/plans/0.1.14-ergonomics-and-regression-polish.md`。 完成：`pnpm check`（102 文件 916 用例）、`pnpm build`、`pnpm test:e2e` 通过。偏离/限制：菜单 ⌘B/⇧⌘B 仅作提示（`registerAccelerator:false`）；“关闭标签”置灰依赖新增 IPC `desktop:can-close-tab`；空模型提示在失焦与回车时出现而非关闭对话框时；未做 Windows/Linux 真机验证；`ledger.test.ts` 的“外部编辑拾取”用例在并行高负载下偶发超时，单跑通过。
- [x] O · v0.1.15 拖放防卡死、编辑器性能与弹层交互精修（WP1 全局拖放与外壳交互与跨平台路径、WP2 基础原语与弹窗 `Esc` 隔离与动效降级、WP3 Markdown 编辑器与草稿删除守卫、WP4 浏览器与来源台账外链、WP5 对话确认态与首页直提与选源、WP6 主张审计与队列图谱简报历史设置；共 50 项）。来源：`~/Downloads/0_1_15_drag_editor_and_modal_polish_plan.md`，基线 `96cf3be`；计划见 `.specs/plans/0.1.15-drag-editor-and-modal-polish.md`。 完成：`pnpm check`（106 文件 945 用例）、`pnpm build`、`pnpm test:e2e` 通过。偏离/限制：缓存详情用按窗口定位的 `fixed` 浮层而非 Portal；菜单在弹窗打开时由渲染端忽略命令并聚焦弹窗，未新增 IPC；论断草稿保留“创建时带上输入框里未添加的条件”并加提示，而非丢弃；设置关窗守卫只拦第一次，再关一次放弃该行；`did-fail-load` 的 `failedUrl` 与 `guest.pdf` 重置在主进程（Electron），无自动化用例，仅渲染端用例覆盖；未做 Windows/Linux 真机验证。
- [x] P · v0.1.16 生命周期可靠性、状态一致与交互收口（WP1 工作区生命周期与导入容错、WP2 对话引擎状态清理与流式性能与选源、WP3 编辑器竞态守卫与引用补全与主张审计原子性、WP4 外壳浮层定位与原语键鼠隔离与活动日志、WP5 内置浏览器导航容错与来源阅读并发保护、WP6 队列图谱历史简报设置弹窗收口；共 50 项）。来源：`~/Downloads/0_1_16_lifecycle_reliability_and_ux_polish_plan.md`，基线 `444ea01`；计划见 `.specs/plans/0.1.16-lifecycle-reliability-and-ux-polish.md`。 完成：`pnpm check`（110 文件，975 用例含 5 跳过）、`pnpm build`、`pnpm test:e2e` 通过。偏离/限制：启动失败原因经新增 IPC 通道 `workspace:startupFailure` 暴露；浏览器“读取页面”附件在原有字符串通道里用 JSON 编码并保留旧格式解析；流式回答性能用 `useDeferredValue` 加分块记忆化；“未保存草稿”只提示，不提供一键保存；快照可还原范围统一在 `shared/schema.ts`；切换工作区不再广播空值，改为在渲染端检测根目录变化时先清空学习状态（e2e 暴露的残留标签问题）；计划列出的服务层 `clearSearchCache` 与 `deleteSession` 会话隔离未单独写用例（前者由 `search.test.ts` 覆盖缓存清理，后者仅有代码实现）；`ledger.test.ts` 的“外部编辑”用例在并行负载下偶发超时，单独运行通过；主进程 Electron 的右键菜单与原生视图重叠隐藏无自动化用例；未做 Windows/Linux 真机验证。
- [x] Q · v0.1.17 稳定性加固、流式性能与状态隔离（WP1 主进程生命周期与工作区归属与文件/日志容错、WP2 审计冲击扫描与简报/历史数据保护、WP3 Provider 并发/取消安全与对话引擎/流式性能、WP4 内置浏览器覆盖检测与来源阅读/台账/外链、WP5 编辑器性能/草稿安全与外壳 Store/原语/日志、WP6 审计面板/队列/图谱/设置/弹窗精修；共 50 项）。来源：`~/Downloads/0_1_17_stability_perf_and_state_isolation_plan.md`，基线 `01bcf8b`；计划见 `.specs/plans/0.1.17-stability-perf-and-state-isolation.md`。 完成：`pnpm check`（111 文件，995 用例含 5 跳过）、`pnpm build`、`pnpm test:e2e` 通过。偏离/限制：`listTimeline` 只透出非 `ENOENT` 错误，没有向界面报告被跳过的损坏行数；`recent` 写入失败只记日志，但保持「先写后广播」的顺序（计划写的是先广播，实测会让窗口刷新最近列表时读到写了一半的文件，e2e 偶发失败）；`ChatView` 的会话隔离沿用已有的 `key={session.id}` 重建，没有再把附件放进 store；`SourcePicker` 的失效缓存用「资料库文件清单」做键，读不出的摘录记为空而不做退避重试；CLI 临时目录清理、`deleteSession` 删除态与超时、`pipeline.dispose()` 中止、`Actions` 的 `live` 守卫、`SettingsDialog` 先填「族」后补模型不丢失（该用例依赖设置页的异步重置，在并行负载下不稳定，已移除）没有单独用例（仅代码实现）；`ledger.test.ts` 的「外部编辑」用例在并行负载下偶发超时，单独运行通过；未做 Windows/Linux 真机验证。
- [x] R · v0.1.18 数据安全、无障碍规范与全链路交互精修（WP1 主进程数据安全/密钥库/原子写、WP2 审计冲击与简报可靠性、WP3 搜索/日志性能与本地化、WP4 对话引擎/流式 Markdown/选源、WP5 内置浏览器与来源阅读/台账/外链、WP6 编辑器与审计面板、WP7 外壳样式/标签栏/日志无障碍、WP8 队列/图谱/弹窗/设置键盘收口；共 100 项）。来源：`~/Downloads/0_1_18_data_safety_a11y_and_deep_ux_polish_plan.md`，基线 `4af3e33`。根因归并为 6 类（读取失败混同不存在、多步写入无事务边界、异步终态未收口、同一规则多处重写、闭包态覆盖来源态、边界规格缺失），先落共享原语（`readOptional`、`useTimer`、`useMenuKeyboard`、`InlineConfirm`）再全量迁移；决策：`KeyStore` 损坏拒写报错、`Writer.commit` 失败用快照回滚。计划见 `.specs/plans/0.1.18-data-safety-a11y-and-deep-ux-polish.md`。 完成：`pnpm check`（116 文件，1031 用例含 5 跳过；`ledger.test.ts` 偶发超时为已知并行负载下的不稳定，单独运行通过）、`pnpm build`、`pnpm test:e2e` 通过。偏离/限制：`Writer.commit` 多文件失败时按内存中的提交前内容回滚，而非计划写的“本次快照”；导入大小（200 MB）用 `stat` 预检，没有改成流式读（Writer 需要整份内容）；没有单独的 `InlineConfirm` 组件与 `comboboxProps` 助手，改为共享 `ui/menu.ts` 的 `menuProps`/`moveInMenu`/`onEscape` 加各处直接写 ARIA；部分修复缺少专门的回归用例（浏览器地址栏提交、外链布局、资料判断面板 Esc、论断刷新失败条、`replyTurn` 发布、CLI `scheduleKill`、`l1` 销毁守卫）；“100 项”未逐项核对，个别项（如 `busy` 悬挂）此前已部分修复。
- [x] S · v0.1.19 存储完整性、审计准确性与交互性能精修（WP1 主进程存储完整性/锁/配置保护、WP2 解析性能/CLI 取消/日志快照健壮性、WP3 主张审计准确性/冲击召回/简报完整性、WP4 富文本围栏与跨库隔离/对话/浏览器/来源交互、WP5 外壳原语/菜单键盘/日志故障面板、WP6 编辑器补全/图谱拖拽性能/历史与设置弹窗；共 50 项）。来源：`~/Downloads/0_1_19_storage_integrity_audit_accuracy_and_ux_plan.md`，基线 `48cd3c8`；计划见 `.specs/plans/0.1.19-storage-integrity-audit-accuracy-and-ux.md`。 完成：`pnpm check`（116 文件，1051 用例含 5 跳过）、`pnpm build`、`pnpm test:e2e` 通过。偏离/限制：`nextFence` 没有收紧到 0–3 空格，因为列表内缩进的围栏代码块是合法的 CommonMark，0.1.18 已明确支持；`readJudgements` 损坏时没有向 `SourceInfo` 增加 `judgementsProblem`（写入侧已拒绝覆写，读取侧仍当作空）；证据审计对超长片段只加截断标记，没有“优先截取相关窗口”；`rawFile` 只在 IPC 层校验，服务层没有二次确认；链接结果水合用新增的 `sources:linkResults`（没有改 `links()` 的返回类型）；顺带删除了没有调用方的旧 `SourcesService.linkResults()`/`lastFile`；`Writer` 失败时的 `onCommitted` 不再包含未写入的文件。缺少专门回归用例：`resolveCitations` 缓存、PDF 像素上限、Windows `taskkill`、`buildChunks`、CLI 行缓冲上限、审计退避重试的时间推进、`BrowserTab` 的 `failedUrl`/遮挡、`CenterPane` 菜单、`LogsView` 预计算、`ProviderPanel` 自动展开、`MarkdownEditor` 含空格补全、`ClaimDraftDialog` 勾选、`GraphView` 拖拽节流与撤销、`HistoryModal` 竞态与懒算。“50 项”未逐项核对。
- [x] T · v0.1.20 并发一致性、文档解析稳健性与交互闭环精修（WP1 主进程生命周期/写入一致性/隐私脱敏、WP2 文档解析稳健性与 IPC 边界、WP3 学习引擎/队列持久化/编译器生命周期、WP4 证据审计退避/影响扫描/抗压质询/简报、WP5 内嵌浏览器隔离/来源抓取判定/账本与外链视图、WP6 图谱撤销/队列与设置并发防护/搜索错误态/无障碍；共 50 项）。来源：`~/Downloads/0_1_20_concurrency_ingest_and_ux_polish_plan.md`，基线 `85df073`；计划已完成并移除。 完成：`pnpm check`（119 文件，1065 用例含 5 跳过）、`pnpm build`、`pnpm test:e2e` 通过。偏离/限制：WP1 第 1 项（`App.tsx` dirty 判断）是误报，`>` 优先级高于 `!==`，原写法正确，只补了文档；`deferExit` 没有加超时（提示可能合理地等待），只在渲染进程崩溃时清除挂起；`parseSession` 的围栏启发式不隐藏未闭合围栏之后的消息头；`readJudgements` 损坏现在通过 `SourceInfo.judgementsProblem` 提示（取代 0.1.19 的限制）；设置对话框新增 `ask` 请求计数来判断重复跳转。缺少专门回归用例：DOCX 嵌套表（`turndownForDocx` 未导出）、PPTX 行数上限、`Workspace.close` 竞态、`recheckSeq`、`useWorkspace.init` 守卫、编译器 `dispose` 守卫、`context` 缓存损坏跳过、冲击扫描按论断重试、内置浏览器的 `.origin` 先写与 `auto` 过滤及右键错误分类、附件截断标注、设置连接测试过期结果。“50 项”未逐项核对。
- [x] U · v0.1.21 并发安全、审计可靠性与前端状态隔离（WP1 写入/锁/IPC/脱敏、WP2 摄取并发/流式解析/历史分页、WP3 学习引擎并发与会话隔离、WP4 内嵌浏览器安全/来源账本一致性、WP5 审计/冲击/质询/简报、WP6 编辑器/面板/图谱/组件；共 50 项）。来源：`~/Downloads/0_1_21_concurrency_safety_and_audit_reliability_plan.md`，基线 `4637767`；计划已完成并移除。 完成：`pnpm check`（1083 用例含 5 跳过）、`pnpm build`、`pnpm test:e2e` 通过；`ledger.test.ts`「picks up edits made outside the app」在整套并行运行时偶发超时（基线 `4637767` 同样出现），单独运行通过。偏离/限制：WP3-9（`ChatView` 附件跨会话）是误报，`CenterPane` 已用 `key={session.id}`；WP4-8（`LedgerView` 行 ID）0.1.20 已完成，本轮未再改；异机锁不做界面内「确认接管」，改为拒绝打开并提示删除 `.workbench/lock`；WP1-8 只加了切换互斥，没有把「选目录」与 `guard()` 的顺序对调（选目录与打开在主进程同一个 IPC 里）；WP1-6 的 `mask()` 已有深度上限，未再加 `WeakSet`；WP2-6 以 `limit` 参数实现（历史弹窗取最近 500 条），没有做游标翻页；证据审计引文截断只在送给模型的文本里标注，界面没有新增标记；Codex 非前缀修订无法收回已输出的字，只输出共同开头之后的部分。缺少专门回归用例：`Workspace.close` 期间的外部 `refresh()`、`sourcePicks` 校验、`importFiles` 并发同名、LibreOffice 清理、`kickoff` 的 `expected` 重试、`deleteRaw` 判断链、浏览器 PDF 公网校验与历史下标、下载去重锁、`impact` 段落编号与论断 `ENOENT`、`evidence` 完整原文键、质询回滚读取失败、`AuditService` 失败 TTL、`feedback` 的 `pin.trace`、工作区切换互斥、`DraftPrompt` 保存校验、`GraphView` 搜索增量与高亮圈、`MarkdownEditor` 镜像复用。“50 项”未逐项核对。
- [x] V · v0.1.22 锁机制、摄取并发、审计稳健性与前端交互加固（WP1 文件系统/工作区锁/搜索/主进程壳层、WP2 摄取/引用/Provider 路由与流式解析、WP3 学习引擎并发与会话解析、WP4 浏览器/来源抓取/富文本、WP5 审计/质询/简报/历史快照、WP6 编辑器/面板/图谱/弹窗/设置；共 50 项）。来源：`~/Downloads/0_1_22_lock_ingest_audit_and_ui_hardening_plan.md`，基线 `88f9638`；计划已完成并移除。 完成：`pnpm check`（1101 用例含 5 跳过）、`pnpm build`、`pnpm test:e2e` 通过；`ledger.test.ts`「picks up edits made outside the app」在整套并行运行时偶发超时（基线同样出现），单独运行通过。 偏离/限制：WP2-8（Codex 按 `item.id` 偏移替换）0.1.21 已实现同样的尾部替换，本轮未再改；WP4-1 不校验当前页自身的地址（那是用户正在浏览的页面，e2e 的本地页面也据此通过），只对重定向逐跳校验；WP6-1 的证据面板依赖改为当前论断/概念行、来源列表、根目录与草稿状态，概念正文被外部改动而行不变时，面板在下一次草稿变化或重新打开时才刷新；WP6-8 简报预览依赖只补了来源列表，没有加入来源评级与审计时间戳；WP5-7 的过期判定通过 `AuditService.status().current` 实现，过期时只加一句提示而不省略风险详情；WP1-6 概念文件没有启用搜索缓存（仍每次读取，只补了标题与 slug 匹配）；旧版会话的 `context.json` 没有保存的前后两段，仍按标题搜索来源摘录的位置。 缺少专门回归用例：`watcher` 的 `change` `ENOENT`、`kickoff`/`applyStatus`/`deleteRaw` 的冲突重试、浏览器当前页重定向与最终地址、下载成功通知、`LinkFetcher` 跳过进行中地址、审计退避定时器与 `ENOENT` 容错、抗压与冲击确认读不到论断、`ClaimEditor` 改状态暂停保存、`GraphView`/`HistoryModal` 跨工作区守卫、`EvidencePanel` 依赖粒度、`CenterPane` 布局防抖、PDF `TJ` 与字体名、健康检查超时归类。“50 项”未逐项核对。
- [x] W · v0.1.23 数据完整性、缓存版本一致性与工程不变量（WP1 草稿防丢/缓存最新版本/主进程并发、WP2 学习引擎/编译/图谱命名/预算、WP3 审计/影响扫描/简报/论断编辑器、WP4 浏览器/来源抓取/富文本/跨实体状态、WP5 图谱/弹窗守卫/`AGENTS.md` 不变量；共 38 项）。来源：`~/Downloads/0_1_23_data_integrity_cache_freshness_and_invariants_plan.md`，基线 `0c5b50d`；计划已完成并移除。 完成：`pnpm check`（1112 用例含 5 跳过，最后一次仅 `ledger.test.ts` 已知偶发超时，基线同样出现）、`pnpm build` 通过；`pnpm test:e2e` 通过（有一次运行失败、原因未查明，之后连续 4 次通过）。另有一次 Phase A 提交前的 `pnpm check` 中 `source-redesign.test.tsx` 偶发失败，单独与整个渲染进程套件重复运行均通过。 偏离/限制：WP2-9（会话围栏按行精确配对）未改：未闭合围栏与后续消息自己的围栏无法在不改格式的前提下区分，应用写出的会话已由 `closeFences` 补闭合，只有手工改坏的文件受影响；WP4-6（`ChatView` 附件）与 WP4-7 中 `LinksView`（`key={file}`）在 `CenterPane` 里已经按会话/文件加了 `key`，本轮没有再改（`ChatView` 是第二次确认为误报）；WP1-9 在 `snippet()` 返回里新增 `from` 并保留 `at`；WP1-1 的 `DraftPrompt` 没有删掉 `guard()` 里 `done(true)` 的 `discard`（「放弃」按钮依赖它），改为保存后只在没有剩余草稿时才回答「是」；WP1-5 在 `GlobalProviders` 上新增 `update()`（读—改—写在同一队列），`saveProvider`/`removeProvider`/`setRoute` 改用它；WP3-1 的审计结束校验本来每次都重新取评级，未再改；WP2-9 之外 `readContext` 只有写入方（调整来源）严格，读取方仍对损坏文件退回空上下文；`AGENTS.md` 里原有的一条「同类横扫原则」并入新章节「代码不变量与同类横扫规范」。 缺少专门回归用例：`DraftPrompt` 之外的 `writeSummary` 与 `rewind`/`deleteSession` 竞态、`rewind` 附件、`renameSession` 守卫、`changeSources` 重读缓存、`readContext` 严格读、`impact` 重试与临时读错误、`AuditService` 结束重读评级、`brief()` 绑定实例、`BrowserTab` 之外的根路径文档名与最终 `origin_url`、`RichText` 公式块围栏、`SourceView` 清大纲、`LedgerView` 连续删改、`GraphView.move()/step()` 最新快照、`ClaimEditor.setStatus` 与保存的互斥、`ClaimDraftDialog` 失败分支。“38 项”未逐项核对。
- [x] X · v0.1.24 Codex 模型切换/自动发现与 PDF 解析迁移至 LiteParse（设置页切换 CLI 方言清空 `model`；主进程读取本机 Codex `models_cache.json` 与 Claude Code 模型目录作为候选并移除硬编码 `CLAUDE_MODELS`；`pdfjs-dist` 单路替换为 `@llamaindex/liteparse@2.26.0`）。计划已完成并移除。 完成：`pnpm check`（1117 用例，`ledger.test.ts` 已知偶发失败一次，重跑通过）、`pnpm build` 通过；`pnpm test:e2e` 首次一次失败（原因未查明，与 0.1.23 同类），之后连续 3 次通过；另用本机 298 页中文 PDF 实测，大纲、标题与分栏可用。 偏离/限制：Claude 的 `published-*.json` 实际结构是 `document.surfaces.cc.model_selector_config[0].models`（计划写的 `model_selector_state` 里没有 `section`），按实际结构读取；命令行服务商的 `models` 与 `dialect` 放在 `ProviderEntry` 上，方言规则移到 `src/shared/cli-dialect.ts` 供前后端共用；Anthropic 协议的 API 服务商不再有硬编码候选，只显示已在用的模型；LiteParse 的文字片段已按阅读顺序排好，乱序率对真实 PDF 恒接近 0，相应测试改为直接构造乱序片段；隐藏 OCR 层改用 LiteParse 的 `invisible-text-layer`（须整页栅格，测试用的传真图因此改为整页），内嵌图与矢量计数改为 LiteParse 的图片数（加整页栅格）与形状+线段数，阈值仍为 20；`@napi-rs/canvas` 仅留作像素测试的 devDependency；`electron-vite` 默认外置依赖，原生包未做额外配置，也未验证打包后的安装体积与跨平台加载（仅验证本机 darwin-arm64 的构建与 e2e）。
- [x] Y · v0.1.25 动态领域框架图（概念文件新增 `role`/`prereqs`/`coverage`/`locked`；框架协调器在每次摄入后合入结构化更新，一次提交一条可回退快照；结合已摄入资料、模型先验与静默联网检索补齐缺口，遇验证页/断网/超时降级；手改结构自动锁定；冷启动只入队最多 2 个入口问题；脑图显示角色、覆盖度、前置依赖虚线、推荐入口、锁定并可刷新框架）。计划已完成并移除；原型 `.specs/prototype/dynamic-framework.html` 已确认。 完成：`pnpm check`（1137 用例含 5 跳过）、`pnpm build` 通过；`pnpm test:e2e` 连续 3 次通过（改动 e2e 假模型输出为新的框架格式前曾稳定失败）。 偏离/限制：联网检索词不另调模型，取文档标题加顶层最多两个节点标题；检索在读完即关的隐藏页面里进行，没有做用户可切过去查看的独立标签；检索固定用 DuckDuckGo HTML 页，不跟随浏览器里选的搜索引擎；Electron 隐藏页面读取只通过类型检查与构建，没有真实联网验证，结果解析只用构造的 Markdown 测试；`kickoff.ts` 并入 `framework.ts`，两个概念互为父节点时先放下的保留（原为全部放顶层）；「刷新框架」只针对最新来源（带整张框架），不是全部来源；入口推荐在界面上以「有未完成的 kickoff 问题」判定；`ConceptRow` 只在文件里写了 `coverage` 时才带覆盖度，没有字段的旧概念不显示缺口。
- [x] Z · v0.1.26 持久化模型目录、动态流程图式模型设置页与 Prompt Cache 协同（HTTP/网关 `/models` 落盘到 `~/.workbench/model-catalog.json`，保存、测试、手动刷新时更新，离线可选；可搜索 `ModelCombobox` 取代全部 `<datalist>`；设置页合并为「AI 流水线」+「通用」，8 个任务按入库→探索→验证画成流程图，节点常驻显示服务商·模型与缓存命中/省流，顶部全局/项目切换、「成本分层」「极简统一」预设、同家族告警线、共享缓存池与 CLI 延迟提示；后台任务的稳定列表放进 `stableContext`，`chat_primary` 系统提示分两层缓存断点，OpenAI 兼容网关发送 `prompt_cache_key` 并在 400 后按服务商降级；状态栏右侧常驻缓存命中率与省流，含全工作区 `summary`）。验收：`pnpm check` 1156 通过（5 跳过）、`pnpm build`、`pnpm test:e2e` 通过。原型 `.specs/prototype/0.1.26-model-flow-and-cache.html` 已确认，计划已完成并移除。偏离计划处：①原型里写死的模型名不照搬，预设只重排用户已有路由，「成本分层」只把 `raw_router`/`queue_resolver`/`session_summarizer` 收到同一路由，不自动改抗压家族；②同家族告警只比较声明的 `family`，不从模型名推断（与 R-AUD-05/06 一致）；③模型接口只返回 id，`Cache`/`Vision` 能力标签没有数据来源，未显示；④节点配置在流程图下方展开，不是浮层；运行中高亮由 `session:changed`/`compiler:changed`/`ingest:changed` 事件触发 2.5 秒，不是任务级实时状态；⑤「共享缓存池」用虚线外框与标签标出，没有画把节点圈在一起的包围框；⑥`impact.ts` 的 PASSAGES 是每条主张各自挑出的前 5 段，只有选段重复时才命中缓存；⑦每任务不单独存 `savedTokens`，由共用的 `savedTokens()` 计算；活动页里原来的缓存指示移除，只留状态栏一处。限制：Anthropic 缓存命中只在稳定前缀 ≥3000 字符时打断点，未在真实服务上验证命中率。
- [x] AA · v0.1.27 Claude CLI 原生传图与全面加固（`claude -p --input-format stream-json` 发送 base64 图片块，解除视觉任务对 Claude CLI 的拦截；封堵隐藏搜索视图重定向 SSRF 并隔离登录态；修复 v0.1.26 流程图偏移/裁剪、设置页并发与残留态、状态栏切库残留、模型目录与 400 降级竞态；加固 v0.1.24–25 框架并发、安静检索误判、PDF 视觉漏页/取消与脑图跨库状态，共 33 项）。计划：[.specs/plans/0.1.27-claude-vision-security-and-flow-hardening.md](plans/0.1.27-claude-vision-security-and-flow-hardening.md)，待确认后实施。 完成：`pnpm check` 1189 通过 / 5 跳过，`pnpm build` 与 `pnpm test:e2e` 通过。局限：隐藏检索视图的重定向守卫（`readHidden`）依赖 Electron，没有单元测试，仅测了错误映射与解析；Claude 传图的 stream-json 以假 CLI 验证，未对真实 CLI 联调。`ledger.test` 的外部修改用例在并行全量运行下偶发失败，单独运行通过（既有）。
- [x] AB · v0.1.28 仿 OpenAI 本地 CLI 自动发现、设置页极简重塑、主界面快捷切模型与 v0.1.27 回归清零（`settings:detectClis` 探测安装/登录态/版本/默认模型/模型清单并首启按实测绑定；合并式分组模型选择器与可折叠 8 节点流程图；状态栏模型胶囊；隐藏检索主框架、子资源与 Session 加固；Claude 传图、Provider 目录竞态、脑图/框架/PDF 边界共 22 项缺陷）。 完成：`pnpm check` 1222 项（含 5 跳过）、`pnpm build`、`pnpm test:e2e` 通过。偏离与局限：① 节点浮层仍用「服务商 + 可输入的模型框」，没有换成分组选择器，以保留手输未列出的模型名；分组选择器用在主力模型与状态栏胶囊。② `cliDialect()` 对未知命令名仍默认当作 claude，未改。③ 隐藏检索视图的主框架/子资源拦截与会话复用依赖 Electron，没有单元测试；Claude 传图只用假 CLI 验证。④ 全量 `pnpm check` 中偶发一个并行下失败的用例（既有的 ledger 用例），重跑通过。⑤ 「两个 CLI 都没装」时 `providers.yaml` 不路由任何任务，设置页里引导配置。
- [ ] v0.2 实现 L1.5 共驾、标签休眠、问题去重与聚类、快照可视化 Diff，范围见 §7.4。

## 1. 系统总览与 Electron 进程拓扑

下文按 A、B、C 标出计划中的扩展。§7.2 保留 v0.1 验收口径。新增能力通过对应阶段验收后，才勾选里程碑并更新实现基线。

| 进程 | 已有职责 | 计划扩展 |
|---|---|---|
| Main · 工作区和文件 | WorkspaceManager 管理单实例锁与项目切换。Writer 串行提交，监听器处理外部编辑，INDEX 与图谱按文件投影 | C 将论断纳入同轨快照，独立热加载全局信源名录 |
| Main · 摄入和学习 | 文档解析、Kickoff、隔离上下文、问题状态、编译队列 | A 统一片段和定位，B 添加 Office 解析，C 增加原链、证据审计和简报 |
| Main · 模型和观测 | ProviderRouter 管理路由、并发和熔断，日志按项目落盘 | A 分解响应时间并验证图片，C 增加两种审计任务 |
| Renderer · React | Workspace/Tabset 分屏、Markdown 编辑器、对话、队列、React Flow、命令面板 | A/B 只读原文对照，C 增加信源卡片、论断编辑、双灯和简报预览 |
| WebContentsView | 共享登录分区，标签、历史、下载归属按项目分隔 | C 公开页抓取独立于登录态。v0.2 增加用户发起的共驾标签组 |

### 关键底层工程约束

* **原生视图层级与分屏同步**：`WebContentsView` 为原生图层，层级高于 React DOM。前端统一分屏容器（Workspace）通过 `ResizeObserver` 将浏览器占位 Tab 的矩形坐标 `{ x, y, width, height, visible }` 经 IPC 同步给 `BrowserOrchestrator`。当全局浮层（如 `Cmd+K` 命令面板或 `Cmd+Shift+F` 体验打点弹窗）打开时，主进程临时隐藏或截图冻结可见的 `WebContentsView`，避免原生视图遮挡交互浮层。
* **防止重复写入**。内部提交登记路径和内容哈希，监听器忽略对应事件。外部编辑触发项目刷新。C 增加对 `claims/*.md` 的监听，全局信源名录使用独立监听器，不能把项目内单篇覆写同步到全局。

---

## 2. 本地文件系统协议与 SSOT 契约

项目各自保存知识、会话、缓存、日志与配置。C 增加跨项目共享的个人信源名录，仅存来源身份、授权领域和默认层级。

### 2.1 目录规范

```text
~/.workbench/sources.yaml           # C · 全局名录，独立于项目

{workspace-root}/
├── .workbench/
│   ├── config.yaml                 # 模型路由、并发上限、熔断阈值、防抖窗口配置
│   ├── workspace_state.json        # 当前项目的浏览器标签组、分屏布局、下载入库开关状态
│   ├── queue.json                  # 侧边栏问题队列状态机
│   ├── graph.json                  # 纯视图层布局数据（仅存坐标与折叠态）
│   ├── raw_cache/                  # 解析缓存，A/B 增加章节树、定位、assets，C 增加信源与原链
│   ├── session_context/            # 已组装的隔离会话上下文
│   ├── history/                    # 零依赖自建快照时间轴（AI 编译与手动编辑同轨）
│   │   ├── timeline.jsonl          # 快照索引（snapshot_id, actor, reason, affected_files）
│   │   └── {snapshot_id}/          # 变更前受影响文件的完整备份副本
│   └── logs/
│       └── YYYY-MM-DD.jsonl        # 按天轮转的全链路结构化日志与人工体验打点
├── raw/                            # 只读原始语料区（PDF、剪藏网页 MD、代码片段，B 支持 Office，C 支持研究报告）
├── concepts/                       # 原子概念词条与掌握状态
│   └── {slug}.md
├── claims/                         # C · 论断、证据、失效条件和质询
│   └── {slug}.md
├── sessions/                       # 隔离探索会话记录（含最终父级摘要 Frontmatter）
│   └── sess_{id}.md
└── INDEX.md                        # 自动投影的全局领域大纲（同步供人类阅读与模型注入）
```

### 2.2 单一事实来源（SSOT）派生规则

| 文件 | 权威内容与派生关系 |
|---|---|
| `raw/` | 只读原始资料。A 起，解析结果按来源哈希和解析版本识别，重建派生索引不得丢失别名、人工覆写或已完成的 Kickoff。 |
| `concepts/*.md` | 掌握状态、父子关系、关联资料、机制和已核销问答。C 增加证据链灯。 |
| `claims/*.md`（C） | 论断措辞、关联概念和资料、人工裁决、双灯及冲击提示。失效条件仅在正文维护一份。 |
| `.workbench/graph.json` | 仅保存坐标、折叠与视口。节点、关系、状态和角标从 Markdown 派生，概念与论断各有独立 ID。 |
| `INDEX.md` | 自动生成。保留概念树与掌握统计，C 分列已掌握、探索与盲区、活跃论断。论断不计入掌握比例。 |

### 2.3 核心 Schema 定义

以下示例对应 v0.1 的数据与配置。A–C 的增量契约列在示例之后。

**概念词条（`concepts/{slug}.md`）**
```yaml
---
id: "c_01"
title: "核心架构演进"
parent_id: "root"                 # root 或父级 concept id
status: "exploring"               # blind_spot | exploring | mastered | needs_review
related_raw:
  - "raw/paper_2025.pdf"
updated_at: "2026-12-12T08:15:00Z"
---
```

**问题队列项（`.workbench/queue.json`）**
```json
{
  "id": "q_104",
  "question": "长序列下的显存瓶颈具体出现在哪个张量操作？",
  "source": "selection",
  "source_ref": {
    "type": "session",
    "id_or_url": "sess_c_01",
    "excerpt": "用户划词原文片段"
  },
  "parent_concept_id": "c_02",
  "parent_session_id": "sess_c_02",
  "parent_summary": "父会话关闭时生成的最终精炼摘要...",
  "parent_summary_finalized": true,
  "pinned": false,
  "archived": false,
  "status": "open",
  "suspected_evidence": {
    "session_id": "sess_q_101",
    "draft_answer": "后台快模型提取的覆盖解答摘要...",
    "confidence": 0.88,
    "detected_at": "2026-12-12T08:20:00Z"
  },
  "session_id": null,
  "created_at": "2026-12-12T08:00:00Z"
}
```

**项目配置与熔断策略（`.workbench/config.yaml`）**
```yaml
providers:  # 全局默认在 ~/.workbench/providers.yaml；项目的 config.yaml 可追加或覆盖
  claude_cli:
    type: "cli"
    command: "claude"
  codex_cli:
    type: "cli"
    command: "codex"
  direct_api:
    type: "api_key"
    protocol: "anthropic"
    api_key_env: "ANTHROPIC_API_KEY"
  # A local or hosted OpenAI-compatible gateway, if you run one:
  # my_gateway:
  #   type: "gateway"
  #   protocol: "openai_compatible"
  #   base_url: "http://127.0.0.1:8080/v1"

routing:
  chat_primary:       { provider: "claude_cli", model: "claude-opus-4-6" }
  queue_resolver:     { provider: "claude_cli", model: "claude-haiku-4-5" }
  wiki_compiler:      { provider: "claude_cli", model: "claude-sonnet-4-6" }
  session_summarizer: { provider: "claude_cli", model: "claude-haiku-4-5" }
  raw_router:         { provider: "claude_cli", model: "claude-haiku-4-5" }
  # Scanned PDFs only. The Claude CLI takes no images, so this needs ANTHROPIC_API_KEY (or route it to codex_cli / a gateway).
  pdf_vision:         { provider: "direct_api", model: "claude-sonnet-4-6" }
  # Optional auditors for claims (v0.1.3). Declare each model's family explicitly; the rigor check
  # refuses to run when its family is missing or equals wiki_compiler's.
  # evidence_auditor:    { provider: "codex_cli", model: "gpt-5-codex", family: "gpt" }
  # adversarial_auditor: { provider: "codex_cli", model: "gpt-5-codex", family: "gpt" }

execution:
  compile_debounce_ms: 90000      # 同一会话连续多轮追问的合并防抖窗口
  max_concurrency: 3              # 全局后台异步模型调用最大并发数
  max_retries: 2                  # 单任务最大重试次数
  circuit_breaker:
    consecutive_failures: 4       # 连续失败达阈值自动暂停后台任务并通知用户
    max_tokens_per_10min: 300000  # 10 分钟内后台静默 Token 预算熔断上限

observability:
  log_full_prompts: false
  retention_days: 7
  max_log_size_mb: 200
```

### 2.4 增量数据契约

- **A/B 证据定位**。缓存记录原件 SHA-256、解析版本、章节路径、内容块、文本区间、片段 ID、资源和提取方式。定位按格式采用页码、段落、工作表及 A1 范围、幻灯片及对象。引用随回答、会话和编译后的概念保存。可读锚点如 `[^raw/paper.pdf#p12_chunk3]` 同时绑定来源版本和片段指纹。按项目内已登记的来源解析，失配时提示复核。
- **C 论断**。`cl_` 前缀的 ID 与概念 ID 分开。Frontmatter 保存 `id`、`title`、`status`、`related_concepts`、`related_raw`、`evidence_light`、`rigor_light`、`impact_alert` 和 `updated_at`。正文按论断、证据、失效条件、待处理质询分区。审计明细关联被审版本，过期结果不得回写。
- **C 队列**。保留 `source_ref.type` 的 `session / browser / raw`，增加 `claim_challenge`，可追溯到具体论断与质询。新增 `impact` 与 `conflict_flag`，不改变原有核销条件。
- **C 模型配置**。在 §2.3 的六类任务外增加可选 `evidence_auditor` 和 `adversarial_auditor`。显式记录编译与质询模型家族，不根据 Provider 名称推断。缺配置仅影响对应审计，保留原学习流程。

## 3. 核心状态机与异步编排流水线

### 3.1 问题捕获与生命周期

* **三种入队入口**：对话或内置浏览器中划词按 `Cmd+J` 静默入队；输入框以 `/q {问题}` 拦截直入队列；每轮 AI 回复底部附带 2–3 个轻量盲区气泡，仅用户勾选后才进入 `.workbench/queue.json`。
* **队列组织**：右侧栏按 `parent_concept_id` 嵌套分组，支持置顶（`pinned`）与暂不学归档（`archived`）。
* **状态流转**：`open` → `exploring` → `suspected_resolved` → `resolved`。
  * 每轮主对话结束，后台 `queue_resolver` 异步扫描所有 `open` / `exploring` 状态问题；命中时置为 `suspected_resolved` 并写入 `suspected_evidence`，点亮右侧栏待确认徽标。
  * 用户点击确认核销后，状态正式转为 `resolved`，其结论经编译队列沉淀至对应 `concepts/{slug}.md` 的已核销段落。

### 3.2 独立上下文组装与父级摘要回填

首次探索问题时创建隔离会话。再次打开同一问题时恢复原会话。初始上下文按以下顺序组装。

1. **全局大纲**：当前最新投影的 `INDEX.md`。
2. **父级摘要**：绑定该问题来源父会话的**整段会话最终摘要**。
   * *边界兜底*：若父会话尚未关闭用户便立即点开子问题，引擎先对父会话当前已聊内容即时生成临时摘要注入新会话（不改变后续已启动子会话的 System Prefix，保护 Prompt Cache）；待父会话正式关闭或切换时，生成最终摘要并更新至所有仍处于 `open` 状态的派生子问题。
3. **语料片段**。v0.1 根据章节摘要由 `raw_router` 选取最多两段。A 先在全库检索，再筛出最多 200 个候选。候选为空时不调用模型，唯一相关且能完整覆盖时本地选取，有歧义再交模型。允许返回空。
4. **L1 页面材料**。浏览器划词入队保留来源和选段。对话中显式关联的网页正文只用于该轮，不写入后续轮次的固定前缀。

C 的对话和编译先用已掌握概念解释新机制，再按论点、证据、分析组织回答。依据不足时明确标记。新建议须由用户选择后才入队或升格。

### 3.3 概念状态自动反哺与冲突仲裁

* **自动状态跃迁**：每次有队列问题被人工确认 `resolved` 后，状态引擎检查其 `parent_concept_id` 下挂载的全部未归档子问题。当所有未归档问题均已核销且至少存在 1 条有效结论时，自动将该概念 Frontmatter 的 `status` 从 `exploring` 跃迁为 `mastered`，同步刷新 `INDEX.md` 与前端脑图。
* **单项目串行防抖编译队列**：
  * 每轮对话产生的知识更新请求进入该项目专属的**单线程串行 FIFO 队列**，禁止并发写同一份 Markdown。
  * 同一会话在 `compile_debounce_ms`（默认 20 秒）内的连续多轮问答自动合并为单次编译批次；前端提供**“立即编译”**按钮允许用户随时跳过等待。
* **全文重写与同轨快照回退**：
  * 编译器执行前必须先从磁盘读取最新版本的 `concepts/*.md` 作为融合输入（保留用户在外部编辑器中的手写修改），随后将变更前的受影响 `.md` 文件与 `graph.json` 打包存入 `.workbench/history/{snapshot_id}/` 并追加 `timeline.jsonl`。
  * 用户在 React Flow 脑图中的手动操作（拖拽改 `parent_id`、手动增删节点、手动改掌握状态）写入同一条 `.workbench/history/` 时间轴，按 `Cmd+Shift+Z` 可统一回退至任意历史节点。

C 将论断的人工编辑、质询和灯值更新纳入同一写入队列与快照。提交前复核文件版本，避免覆盖外部编辑。队列仍独立保存，回退后须检查质询引用是否失效。

### 3.4 语料摄入与冷启动预编译（Kickoff）

拖放、选择文件、外部新增文件、浏览器下载和手动摄入共用项目队列。已有项目打开时不自动重算历史资料。网页通过 Readability 与 Turndown 转为 Markdown，源码保留原文。摄入成功后生成或关联概念，新增概念始于 `blind_spot`，生成 3–5 个切入问题。

**A · PDF 与检索**

1. 逐页检查文字覆盖、阅读顺序、多栏、乱码、公式、表格与图形风险。可靠页本地提取，空白页跳过，扫描或高风险页才渲染 PNG 并调用 `pdf_vision`。每批最多 4 页，结果须逐页同序、完整且非空。保留原生文本、页图和转录来源。
2. 用正文位置核对书签和标题标签，再结合连续编号、版式、行距与字体识别标题，排除公式、列表与页眉。缺少可信标题时按页组织。章节树与检索片段分离，正文片段最多 4,000 字符。完整表格与公式保留在缓存，超预算时提供带表头和坐标的局部视图或原块定位。
3. 显式重摄入时才刷新过期索引。写入新资源并校验后，最后原子切换清单。失败保留上次可用结果。短文档验证能否一次生成摘要、概念与问题，长文档分步处理并覆盖尾部。复用已完成的 Kickoff。
4. 点击引用在只读视图定位原文，显示范围、提取方式与风险。不得按模型提供的任意路径读盘，原件缺失或内容改变时不给出假定位。

**B · Office**

| 格式 | 原生数据 | 定位与降级 |
|---|---|---|
| DOCX | H1–H6、段落、脚注、表格、内嵌图片 | 章节与段落或表格，未经渲染不推算页码 |
| XLSX | 区分原值、格式、公式、缓存结果、空值和错误 | 工作表与 A1 范围。≤50 行且预算内展示全表，否则用维度、列名、类型、前 20 行样本与完整分块 JSON |
| PPTX | 按演示顺序保留正文、备注、原生表格、图表系列和图片 | 幻灯片及对象。对形状、连线、叠加标注等风险页用隔离的本机 `soffice` 辅助渲染。核对页序后仅风险页送视觉，缺工具或内容不完整时逐页告警 |

Office 导入校验包内类型和资源边界，不执行宏、不跟随外部关系、不重算公式。辅助 PDF 不重复入库。图形解读不得覆盖原生数值。

### 3.5 信源、论断与研究简报（C）

**信源判定**分开记录证据层级、授权领域与单篇存疑原因。单篇人工覆写优先于全局名录，名录优先于模型推断。全局名录热加载出错时保留最近有效版本并提示。项目内的覆写只作用于该项目。

- 按 `primary / secondary / tertiary / synthetic_research / synthetic_dialogue` 分层。跨领域标记 `out_of_domain`，单篇可标存疑。AI 报告和对话可用于学习，聊天中的外部事实标为 `unverified_fact`。同源转引只算一份独立来源。原链访问见 §4.3。
- 划词、已核销问题、`/claim` 或对话建议均可起草论断。用户确认措辞和条件后建档，初始为 `hypothesis`。只有人能切换 `hypothesis / contested / supported_conditional / falsified`。任何灯值、疑似核销建议或警报均不能裁决论断。
- 文档顶栏和脑图同时显示状态与原因。后台任务按正文、引用和信源版本去重，灯值更新不能触发循环审计。缺少配置、熔断或版本失效时标出未完成的核验，不阻断一般学习。

| 信号 | 触发与权限 | 判定和操作 |
|---|---|---|
| 证据链灯 `evidence_light` | 概念及论断在编译、建档、编辑或关联信源变化后后台检查 | 待审或无可核验陈述为 pending。明确矛盾、伪造定位或关键夸大为红，缺证、存疑、仅同源转引或合成材料为黄。黄红可逐句对照原文 |
| 抗压灯 `rigor_light` | 仅论断，手动触发。证据黄红时先提示核查。与编译模型同族或家族未知时禁止运行 | 检查隐藏变量、替代解释、失败案例与临界条件。仅追加文末质询，用户可转问题、反驳归档或忽略。`untested / challenged / verified` 表示未运行、待处置、人工完成。主张或条件实质变化后重验 |
| 冲击提示 `impact_alert` | 新资料入库或关联概念重写 | 对照人工确认的失效条件。命中后提示新证据，由人处理，独立于双灯与掌握度 |

证据评价使用受 ALCE 启发的项目指标。覆盖率为获充分支持的陈述数除以待核验陈述数。引用准确率为确实支持陈述的引用对数除以全部陈述与引用对数。分母为零时该项不可计算。两项均为 100% 且无风险才可绿，论断关键事实还须有可核验的一手来源。若 4 条陈述中有 3 条获支持，5 对引用中有 4 对有效，分别为 75% 和 80%，不能亮绿灯。

**Research Brief** 由用户在 Cmd+K 选择概念与论断，预览后导出 Markdown。用结论型标题，依次呈现背景、利害关系、核心论点、证据、限制与失效条件，附可定位的出处、争议、待核验项和人工裁决。研究简报与测试诊断包分开导出。

## 4. 内置 Chromium 浏览器架构与原链访问

### 4.1 身份与上下文解耦设计

* **共享登录态（v0.1 锁定）**：所有工作区内的 `WebContentsView` 统一绑定单一持久化分区 `session.fromPartition('persist:workbench-browser')`。常用学术平台、GitHub 与技术站点只需在工作台内登录一次，全项目通用。
* **按项目严格隔离**：
  * **标签页与历史归属**：每个项目在 `.workbench/workspace_state.json` 中独立持久化各自的标签页 URL 列表、标题与当前激活项；切换项目时挂起旧项目视图并挂载新项目标签组。
  * **下载目录拦截（`will-download`）**：在共享 Session 上监听 `will-download` 事件，根据触发下载的 `webContents` 反查其所属活跃项目，动态检查该项目的**下载入库小开关**状态：
    * **开关开启（默认）**：静默重定向保存至当前项目的 `raw/` 目录，下载完成后自动触发冷启动预编译（Kickoff）并弹出非打扰 Toast。
    * **开关关闭**：弹出原生系统保存对话框，不污染项目语料库。
  * **右键静默摄入**：在 `WebContentsView` 上下文菜单注入**“静默摄入当前页 / 目标链接至 raw/”**，直接后台抓取正文或下载 PDF 至 `raw/` 并触发 Kickoff，不打断浏览。

### 4.2 L1 只读感知边界

浏览器预加载脚本仅提供只读数据读取能力，不向模型暴露点击、填表或导航等 L2 写入工具：

* **页面正文抽取**：主进程按需执行注入的 Readability 轻量提取器，返回 `{ url, title, markdown_content, extracted_at }`。
* **划词静默入队**：预加载脚本监听网页内选中态与 `Cmd+J` 快捷键，将选中文本与当前 URL 经 IPC 直接投递至当前项目的 `queue.json`。
* **在线 PDF 读取**：检测到当前标签页为 Chromium 内置 PDF 预览器时，直接读取其源 URL 缓存字节流送入 `DocumentIngestor`，避免无法从 PDF Viewer DOM 中提取正文的问题。

### 4.3 Deep Research 原链访问（C）

1. 导入时在本地抽取正文、脚注、参考文献和 PDF 链接，去重并保留每处出处。默认全未选，导入、展开和重启均不请求原链、标题或图标。该规则独立于用户配置的学习模型调用。
2. 仅在用户选中并发起批量抓取后访问所选公开 HTTP(S) 页面。任务不带浏览器登录态，逐跳检查目标，拒绝本地和私网地址。跨站跳转作为新候选，等待用户选择。禁止递归抓取。
3. 限制并发、大小与等待时间。单项可取消或重试，部分失败保留成功结果。网页复用 Readability，PDF 走 A。登录、验证码或访问受限时转用户手动打开。切项目后停止旧任务，不得跨项目写入。可访问只代表取得材料，仍须核对其是否支持论断。

### 4.4 只读共驾（v0.2）

仅在用户发起横向核查、同源追溯或前后引文追踪后启动。使用独立的 AI 标签组，不抢占阅读页。动作仅限打开标签、搜索、读取正文与链接、滚动阅读及跟随引文。禁止提交表单或写入。遇登录或验证暂停，用户完成并交还后才继续。结束后归档临时标签，返回可点击的出处。共驾保留 §4.3 的导入默认行为。

## 5. 统一模型路由与本地登录态继承（模式 C）

主进程抽象统一的 `ModelProvider` 接口，屏蔽底层协议差异，确保 `chat_primary` 与各后台微任务可按需分别路由至不同 Provider 与模型。

当前接口见 [ModelProvider](../src/main/providers/types.ts) 和 [TaskType](../src/shared/schema.ts)。下列为 v0.1 核心字段，C 的可选任务见 §2.4。

```typescript
export interface ModelRequest {
  traceId: string;
  taskType: 'chat_primary' | 'queue_resolver' | 'wiki_compiler' | 'session_summarizer' | 'raw_router' | 'pdf_vision';
  model: string;
  systemPrompt: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string | ContentBlock[] }>;
  jsonSchema?: Record<string, unknown>;
  stream?: boolean;
  signal?: AbortSignal;
}

export interface ModelUsageMetrics {
  ttftMs: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

export interface ModelProvider {
  readonly id: string;
  readonly type: 'cli' | 'gateway' | 'api_key';
  healthCheck(): Promise<{ ok: boolean; detail?: string }>;
  invoke(req: ModelRequest, onChunk?: (delta: string) => void): Promise<{
    text: string;
    usage: ModelUsageMetrics;
    rawResponseMeta?: Record<string, unknown>;
  }>;
}
```

### 三类适配器实现策略

| 适配器类型 | 接入对象 | 实现要点（macOS 优先） |
| :--- | :--- | :--- |
| **1. CLI 子进程适配器** | 本机 `claude` / `codex` CLI | 启动时探测 login shell PATH（解决 macOS GUI 应用丢失 Homebrew/nvm 环境变量问题），通过 `spawn` 调用无头流式 JSON 接口，直接继承官方本地 OAuth 刷新机制，不接管其他应用的进程。 |
| **2. 本地网关直连适配器** | 本机 Magpie 等 OpenAI/Anthropic 兼容端点 | 直发本地 HTTP/SSE 请求，低延迟、免进程冷启动，直接复用本地网关已托管的 `antigravity` / `claude` / `codex` 登录态，并完整解析响应头与 `usage` 字段中的 Prompt Cache 命中/写入统计。 |
| **3. 标准 API Key 适配器** | 官方或第三方标准接口 | 从配置指定的环境变量读取密钥，走标准 OpenAI / Anthropic SDK 协议。 |


### 5.1 Codex 运行时与图片（A）

- 以当前 `exec` 为基线，在隔离项目验证 `--image` 的路径、页序和所选模型读图能力。仅传受控 PNG，临时副本限当前用户读取，成功、失败或取消后清理。
- 对比当前 exec、精简 exec、独立 App Server 临时线程。App Server 由 Sinter 按需启动，使用 stdio 和既有鉴权，不接管 Orca，不开放端口，不扩大工具权限。只有响应收益、用量、质量、稳定性和隔离均通过实验门槛才替换。样本不足保留 exec 并注明未定，生产只保留一种实现。
- 进程复用与历史复用分别判定。后台每次独立，持久线程只比较等价多轮对话。项目、会话、模型或上下文不匹配时从本地重建。取消、断流和项目切换不得污染其他会话，执行结果未知时不自动重发。结构化任务只消费成功结束后的最终结果。

## 6. 面向人工测试的可观测性与日志契约

可观测性作为 **v0.1 核心基础设施**，确保每一次主观体验反馈都能精确锚定底层上下文组装、模型耗时与文件变更。

### 6.1 全链路 JSONL 事件结构

日志文件按项目独立存放在 `.workbench/logs/YYYY-MM-DD.jsonl`，默认开启完整 Prompt 与模型原始回复落盘（按 7 天或 200 MB 自动轮转）。落盘前强制经过 `Sanitizer` 管道，递归抹除 `Authorization`、`Cookie`、`x-api-key`、OAuth Token 等敏感字段。

```json
{
  "ts": "2026-12-12T17:10:04.218Z",
  "trace_id": "tr_01JFX9A2K8M4",
  "event": "llm.call",
  "workspace": "bispecific-antibodies",
  "actor": "system",
  "payload": {
    "task_type": "queue_resolver",
    "provider": "local_magpie",
    "model": "gemini-2.5-flash",
    "ttft_ms": 412,
    "duration_ms": 1180,
    "usage": {
      "input_tokens": 3420,
      "output_tokens": 186,
      "cache_read_tokens": 2800,
      "cache_creation_tokens": 0
    },
    "full_prompt": "...",
    "raw_output": "..."
  }
}
```

**强制埋点事件类型**：
* `ui.action`：用户交互、活跃 Tab、目标概念/会话 ID。
* `context.assembled`：注入的 `INDEX.md` 长度、父级摘要来源、自动路由命中的 `raw/` 片段清单、总字符数估算。
* `llm.call`：路由详情、TTFT、总耗时、Token 与 Prompt Cache 统计、脱敏后的完整输入输出。
* `compiler.commit`：防抖合并的轮次列表、变更文件清单、对应的 `.workbench/history/{snapshot_id}`。
* `circuit.tripped` / `error.caught`：重试详情、熔断触发原因与错误堆栈。


A 将排队、启动、握手、首段可见文本、完整消息、轮次结束、界面可用和进程退出分开记录。现有 Codex 回调的首条完整消息耗时不能当作首 token。缺失测量值记为 `null`，按同一口径报告输入、输出、缓存、失败和重试。

A/B 增加 `parser.route`、`parser.fallback`、`parser.warning`，记录实际解析方式、逐页原因、降级和耗时。C 增加 `audit.evidence`、`audit.adversarial`，保留被审版本、指标分子分母、问题位置与处置记录。日志即使开启全量模式也不得记录图片载荷、临时路径或凭据。诊断导出另去除完整提示、原始回复和敏感查询串。

### 6.2 人工“体验打点（Feedback Pin）”与诊断包导出

* **无打断打点（`Cmd+Shift+F`）**：测试中随时按下快捷键，弹出极简浮窗输入一句话感受，并可单键选择预设标签（`慢` / `编译错` / `漏核销` / `答非所问` / `交互卡` / `体验好`），回车关闭。
* **自动上下文锚定**：写入 `human.feedback` 事件，自动记录：
  * `anchor_trace_id`（最近一次活跃操作的 `trace_id`）；
  * `active_state`（当前激活的 Tab 布局、概念 ID、会话 ID、浏览器 URL）；
  * `window_event_refs`（前后 10 秒窗口内的关联事件索引）；
  * `latest_snapshot_id`（当前最新快照版本）。
* **一键导出 Markdown 诊断包**：在命令面板执行 `Export Test Diagnostic Report`，引擎按 `human.feedback` 条目分组，自动拼接用户原话、对应 `trace_id` 的完整调用链、上下文装配清单、缓存命中率、耗时分布与快照文件差异，生成单个 `.md` 诊断文件供下一轮开发直接定位根因。

---

## 7. 快捷键映射与分阶段实施路线

### 7.1 快捷键表（macOS 优先）

| 快捷键 | 作用域 | 动作语义 |
| :--- | :--- | :--- |
| `Cmd + J` | 对话区 / 内置浏览器划词态 | 静默将当前选中文本加入问题队列，不弹窗打断阅读 |
| `/q {问题}` | 对话输入框 | 拦截输入直接写入问题队列，不发送给当前对话 |
| `/claim {命题}`（C） | 对话输入框 | 起草论断，人工确认后建档 |
| `Cmd + Enter` | 问题队列选中态 | 以干净独立上下文启动该问题的探索会话 |
| `Cmd + 1 / 2 / 3` | 全局 | 焦点切换：左侧语料大纲 / 中间主分屏区 / 右侧队列与脑图 |
| `Cmd + Shift + Z` | 全局 | 唤起快照时间轴或回退最近一次图谱/文档变更 |
| `Cmd + K` | 全局 | 唤起命令面板（切项目、立即编译、导出诊断包、打开配置，C 新增导出研究简报） |
| `Cmd + Shift + F` | 全局 | 唤起人工测试“体验打点（Feedback Pin）”快捷输入框 |

### 7.2 v0.1 核心闭环与回归基线

1. **阶段 1A（内核与数据契约）**：搭建 Electron + Vite + React + TS 工程骨架；实现 `FileSystemEngine`（SSOT 校验、`chokidar` 防环路监听、`INDEX.md` 自动投影、`.workbench/history/` 快照与回退）、`ObservabilityLogger`（JSONL 脱敏轮转、`trace_id` 透传）及 `ProviderRouter`（CLI / 本地网关 / API Key 三适配器 + 并发与熔断器）。
2. **阶段 1B（状态机与文档摄入）**：实现 `DocumentIngestor`（`pdfjs-dist` + Readability + 复杂学术 PDF 转图多模态分流）与冷启动 Kickoff；跑通独立上下文组装、父会话最终摘要生成、后台疑似核销、概念状态自动反哺及串行防抖编译队列。
3. **阶段 1C（桌面交互与内置浏览器）**：使用 react-resizable-panels 的 Workspace 统一多标签分屏、React Flow 概念脑图（支持手动编辑并入快照时间轴）、嵌套问题队列与盲区勾选气泡；集成 `WebContentsView` 浏览器（`persist:workbench-browser` 共享登录态、按项目隔离标签与 `raw/` 下载、下载入库小开关、右键静默摄入、L1 正文与划词感知）；落地 `Cmd+Shift+F` 体验打点与 Markdown 诊断包一键导出。

* **v0.1 验收标准**：打开一个真实新领域空文件夹 → 浏览器打开论文页面右键摄入或下载 PDF 自动生成概念骨架与切入问题 → 划词/`/q`/气泡入队 → 独立会话探索并触发疑似核销与手动确认 → 概念自动跃迁 `mastered` → 手动修改并回退一次快照 → 全程打 3 个体验点并成功导出结构化 Markdown 诊断包。

### 7.3 v0.1.x 阶段验收

每阶段执行 §7.2 回归，分别记录离线测试、真实样本与未验证项。新界面先确认[双语原型](prototype/sinter_state_driven_ai_learning_workbench.html)，沿用主题、布局、对比度和语言资源约定。业务规则与确定性测试双向追溯。执行 `pnpm check`、`pnpm test:e2e`、`pnpm build` 与 `git diff --check`。

| 阶段 | 功能验收 | 单独记录的结果 |
|---|---|---|
| A · v0.1.1 | 白皮书第 1–12 节顺序和定位正确，公式误判零次。能找回末段证据，双栏、扫描、混排逐页验证。两会话隔离、切换与取消通过 | Codex 运行时选择及证据、首次学习、简单选题、对话首段、后台核销与输入用量。性能目标单列，不能跳过必要任务 |
| B · v0.1.2 | DOCX 脚注、XLSX 尾行、PPTX 图表与备注均可回查。原生值与视觉解读分开。验证缺少 LibreOffice 或页序不可信时有明确告警 | 三种格式已知答案、降级矩阵、依赖及构建体积增量 |
| C · v0.1.3 | 导入报告零原链请求，勾选后只访问授权目标。核销、升格、双灯、质询转问题、失效条件冲击、人工裁决与简报导出贯通 | 请求清单、审计已知答案、真实异构模型结果和不可用路径、预览与导出一致性 |
| D · v0.1.4 | 多行输入、完整 Markdown 与公式（含引用仍可点击）；raw/ 文件可直接打开并逐片段阅读，摄入可取消且不留半成品；可手动新建问题；概念可阅读、编辑并安全处理版本冲突 | 公式与表格渲染样例、取消摄入的状态与缓存清理、冲突覆盖前后文件内容、新增依赖与包体增量、真实模型下长对话的体验 |
| E · v0.1.5 | 论断草稿在关闭、切换、退出时都被守住；设置纯界面配通本地网关与异族 `family`；代码块引用原样且可复制；图谱普通拖拽不改父级，改父级可撤销；外链与快照的批量选择、确认可退出 | 草稿守卫用例、设置闭环演示、20+ 会话下缓存弹层、图谱误触与撤销用例 |
| F · v0.1.6 | 桌面端无 `window.prompt()` 阻断；多行消息保持换行；闲置对话关闭不弹确认；`⌘K` 可跳转任意概念/论断/资料/会话；聚焦无内发光、按钮与弹窗风格统一；阅读器翻片回顶、浏览器前进后退态准确 | 键盘流演示、前后对比截图（深浅两套）、对比度测试、悬停显露在触控场景下的可见性 |
| G · v0.1.7 | 手动问题可绑定概念并触发编译与晋升；资料、论断、会话、概念都能新建与删除并可恢复；会话可中途增删资料；编译失败看得见原因；`⌘K` 搜得到正文，概念页有反向引用，新用户有上手引导 | 手动问题闭环用例、删除快照恢复用例、键盘流演示 |
| H · v0.1.8 | 一个 Provider 出错不拖垮其他 Provider 的后台任务；重摄入与取消确定；资料删除进废纸篓；打开工作区失败有提示；浏览器里 `⌘B`/`⌘,` 可用；`⌘K` 不闪烁、单字中文可搜、命中高亮；SourcePicker 可预览与多选 | Provider 隔离用例、队列竞态用例、废纸篓失败不删除用例 |
| I · v0.1.9 | 切换工作区失败不丢当前工作区；编译与核查可中止、可让路；业务性 400 不永久降级；CLI 挂起会超时；Windows 的 soffice 与 Ctrl 快捷键可用；多标签高亮只落在目标页；各表单失败保留输入 | 切换回滚用例、编译器中止与死批次用例、CLI 超时用例、isMod 单测 |
| J · v0.1.10 | 配置读错不覆写；项目级路由可配可测；外链与下载来源准确；影响面不漏新概念；嵌套弹窗 `Esc` 只关顶层；`Ctrl` 快捷键标签与重做可用；各面板失败有提示、草稿不丢 | 配置保护与路由用例、外链隔离与并发重试、影响面水位用例、Modal 栈与焦点用例 |
| K · v0.1.11 | 浏览器地址栏补全与搜索、下载开关统一控件；分屏边界清晰；Raw 阅读居中排版、导航语义清楚且可直接建概念/入对话；左下不再常驻 Provider 面板；对话可重生成、编辑重发、原地停止；概念与论断可预览与自动保存；队列、脑图、简报、历史、设置更易用 | 地址解析已知答案、分屏与控件对比截图（深浅）、转化链路用例、焦点与键盘流用例 |
| L · v0.1.12 | 停止加载立即恢复；`nas:8080` 补 `http://`、`react.js`/`3.5版本` 走搜索；工具栏撤销不丢、补全按 Esc 不复现；弹窗内 Toast 在遮罩之上；检测中不亮红灯；队列、脑图、审计面板各处细节 | 已知答案的地址用例、停止/重试用例、撤销与光标用例、旧缓存与全选隔离用例 |
| N · v0.1.14 | 关窗确认期 `⌘Q` 真退出、全屏/最小化后恢复正常窗口边界；流式输出不再整树重排；`RawRow` 取消/重试可点；Toast 不被下拉遮住；`TagInput` IME 结束即拆分；切会话不泄漏附件；`DraftPrompt` 空标题明确提示；图谱撤销移动完整还原；设置切 Tab 拦截未保存提供商 | 窗口边界与观察者收敛用例、`Combobox` 滚出关闭、IME 拆分、会话隔离、草稿残余项与设置切 Tab 守卫用例 |
| O · v0.1.15 | `GlobalDrop` 取消拖拽/失焦/弹窗打开时不残留遮罩；`Combobox`/`TagInput` 在弹窗内按 `Esc` 只收起控件；长文滚动不再每帧建镜像 DOM、跨段加粗不破坏文本；网页加载失败重试准确重试失败 URL；`ImpactPanel` 拉取失败无幽灵红警；`HistoryModal` 重复点击失败快照可重载；设置切任务与关窗不丢未保存/空模型配置 | `GlobalDrop` 失焦与弹窗拦截、弹窗内 `Esc`、`MarkdownEditor` 滚动门控与跨段 `wrap`、`ChatView` 弹窗 `Esc`、`did-fail-load` URL、`GraphView` 判空、`HistoryModal` 重点击用例 |
| P · v0.1.16 | 切工作区搜索缓存释放、`onOpened` 异常回滚、启动被锁有提示且初始 IPC 异常不白屏；批量导入单文件失败不中断；`rewind` 清旧摘要、重试不丢网页附件；损坏影响记录不放行清红警，证据审计灯态与明细原子落盘；浮层 `Esc` 逐层关闭、`Modal` `Tab` 陷阱；`#hash` 跳转不解摄入锁；图谱平移不回滚节点坐标；设置缺模型时中止删除/切共享 | 切库缓存与 `onOpened` 回滚、`importFiles` 局部失败、`rewind`/`deleteSession` 隔离、`impact` 损坏 JSON、`auditEntry` 原子写盘、`TagInput` 连续删除、`GraphView` `onMoveEnd` 坐标保护、`SettingsDialog` `MODEL_REQUIRED` 拦截用例 |
| Q · v0.1.17 | PPTX 视觉报错不再被当作不可读、切库中止旧摄取且旧设置重载/回滚不污染新库；启动异常仍建窗；损坏影响记录不被覆写并在简报告警、证据首败回落 `pending`、时间线 I/O 错误不伪装为空；取消即时中断退避并清 CLI 临时目录、`KeyStore` 并发不丢密钥、`deleteSession` 不无限挂起；4 反引号围栏不断块、分块 O(n)；切会话不串发附件；隐藏/零尺寸浮层不遮挡浏览器、流式不抖；回读失败/保存失败不丢稿；设置补模型不丢 `family` | `pipeline` PPTX 透错与 `dispose()` 中止、`KeyStore` 并发串行、`watcher` 停后防幽灵、`scanImpacts` 损坏 JSON、`RichText` 围栏与分块、`ChatView` 切会话隔离、`BrowserTab` 隐藏节点、编辑器回读失败保稿、`SettingsDialog` `family` 用例 |
| R · v0.1.18 | `KeyStore` 损坏不清空密钥、保存失败不丢旧 Key、快照不把不可读文件当 `absent`、多文件提交可回滚、链接摄入受 SSRF 校验、`patchJudgement` 串行；`scanImpacts` 原子提交且损坏基线不重置；`replyTurn` 异常解 `busy`、4 反引号与缩进围栏一致；非 UTC 时区日志完整；全站 `combobox`/`tablist`/`menu`/内联确认满足键盘与焦点规范，减少动态效果下开关位置正确 | `Writer.commit` 回滚、`KeyStore.read`、`snapshots`、`scanImpacts`、`patchJudgement` 锁、`RichText`、`GraphView`、`SettingsDialog` 回归测试，`pnpm check`、`pnpm build`、`pnpm test:e2e` |
| S · v0.1.19 | 损坏的锁/`KeyStore`（含数组形态）/`providers.yaml`/`config.yaml`/队列/台账/来源判断均不被覆写；`rollback` 不误报外部变更；链接摄入逐跳校验重定向；`extractJson` 保留内部代码块；证据审计独立性只计 `supports === true` 的引用；冲击召回单字与混排、同概念新反证可再提醒；切库不串读引用摘录、`$$` 公式不被替换；含空格文件名可补全；菜单内下拉可用方向键；大图拖拽与大文件历史不卡顿 | `Writer.rollback` `tmpfileCreated`、损坏锁接管、`KeyStore` 数组形态、`QueueStore` 损坏保护、`extractJson`、`evidence` `supports`/`partial`、`impact` 单字与段哈希、`RichText` `$$`/`inflight`、`menu.ts` `<select>`、`HistoryModal` `guard()` 竞态 |
| T · v0.1.20 | 编辑击键不再重复发送 `desktop:dirty`、渲染进程异常不阻塞退出；写盘失败不残留哈希；中文/非 ASCII 表名 XLSX 与超长文档引用可读；DOCX 嵌套表、代码围栏内 `#`、单行三反引号、长 `<head>` 非 UTF-8 网页解析正确；`QueueStore` 落盘失败不与内存分叉、`extractJson`/`parseSession` 抗干扰；审计手动重审清退避、损坏审计文件可重审、退避不被防抖截断；高速下载保留来源、`auto` 不串工作区；`LedgerView` 连续删改不错位；整理布局一键撤销生效、设置路由保存失败保留输入、命令面板区分搜索失败 | `App` `dirty` 比较、`Workspace.close` 竞态、`Writer` 失败回滚哈希、Unicode `chunkId`、`docx` 嵌套表、`pptx` 行数上限、`sections`/`links`/`session-file` 围栏、`QueueStore` 落盘失败、`extractJson` 前置花括号、`planKickoff` 环、`AuditService` 退避与 `status()`、`GraphView` 整理撤销、`LedgerView` 连删、`SettingsDialog` 路由保存失败 |
| U · v0.1.21 | `Writer` 回滚/`ENOENT` 不残留内部哈希、关闭期 `refresh()` 不写盘、异机锁给出占用警告、`sourcePicks` 白名单；并发导入同名不覆盖、OpenAI 无 `choices` 尾帧与 Codex 修订不重复；`send()`/`retry()`/`setSessionSources` 并发安全、网页附件按会话隔离；浏览器 PDF 阻断内网重定向、账本串行写；冲击扫描容错与段号精准、`single_chain` 不误报、无质询项有提示；编辑器/面板/图谱状态隔离 | 见计划验收标准 §1–§6 |
| V · v0.1.22 | 异机同 PID 的锁不被误删、`watcher` 不吞删除标记、概念读取错误不再静默、搜索含标题；别名重摄入保留原路径且引用读别名副本、排队后台调用获槽后复查熔断、providers.yaml 受损不删共享密钥；`rewind()`/回复并发安全、`applyStatus`/`deleteRaw`/`kickoff` 乐观锁且不复活已删来源、结构化回复跳过不符 schema 的前置对象、浏览器当前页重定向校验与最终地址、CommonMark 围栏与行内代码；审计/抗压/冲击遇已删论断只跳过它、退避定时器独立、手动重审失败回 `pending`、简报单次替换并提示过期审计、时间线尾部按块读取；证据面板/论断编辑/草稿对话框/概念编辑/图谱/历史/设置的状态与切库守卫 | 见路线图记录与 `docs/logic/desktop.md` |
| W · v0.1.23 | 草稿保存期新输入不丢、切库不卡死守卫；重摄入后引用/渲染问题/删除/简报/审计都取最新缓存，引用文件名可含 `#`，缺 `text.md` 重新解析，XLSX 长表名 `chunkId` 不超限，搜索用原文偏移，全局设置读改写串行，旧版锁查本机进程；编译失败按批次独立、摘要回写与会话删除/回退不竞态、图谱空 slug/重名/缺失父节点、预算权重非负；影响扫描重试与临时读错误不丢、简报范围行与 `#` 锚点、手动摄入通知隔离、跨实体状态隔离；`AGENTS.md` 写入代码不变量 | 见路线图记录与 `docs/logic/desktop.md` |
| X · v0.1.24 | 设置页切换不同 CLI dialect（`claude` vs `codex`）自动清空 `model`；主进程自动读取本机 Codex（`visibility: 'list'`）与 Claude（`main`）模型目录并移除硬编码 `CLAUDE_MODELS`；PDF 解析单路迁移至 `@llamaindex/liteparse@2.26.0` 并移除 `pdfjs-dist` | 见路线图记录、`docs/logic/providers.md`（R-PROV-21/22）与 `docs/logic/ingest.md` |
| Y · v0.1.25 | 每次摄入后框架自动更新并产生可回退快照；`locked` 节点不被覆盖；`prereqs` 无环且无悬空 ID；联网检索遇验证页/断网/超时自动降级为先验知识且不抢前台；每轮最多入队 2 个入口问题 | 见路线图记录与 `docs/logic/framework.md` |
| Z · v0.1.26 | 模型列表自动拉取并落盘、离线可选；流程图式设置页含全局/项目切换与预设、同家族告警；`chat_primary` 第一层字节不因引用变化而变、后台任务稳定前缀带 `cache_control`、`prompt_cache_key` 400 降级一次；状态栏常驻命中率与省流 | 见路线图记录与 `docs/logic/providers.md`（R-PROV-23~26）、`docs/logic/observability.md`（R-OBS-08） |
| AA · v0.1.27 | Claude CLI 可处理图片请求且纯文本通道不变；隐藏检索遇私网/回环重定向被拦截；流程图连线对齐且不裁剪；切库后状态栏、流程图、脑图不残留旧数据；框架并发不覆写新概念；PDF 漏页/0 页/取消优雅处理 | 见 docs/logic 的 R-PROV-08/15/23/25/26、R-OBS-08、R-FW-03/04/06/07、R-ING-07 |
| AB · v0.1.28 | 启动自动检测本机 claude/codex CLI（安装、登录态、版本、默认模型与模型清单）并按实测绑定；设置页三层重塑（CLI 卡片、一步式分组模型选择器、可折叠流程图）与状态栏快捷切模型；隐藏检索主框架/子资源/Session 加固；v0.1.27 复检 22 项缺陷清零 | 见 docs/logic 的 R-PROV-27、R-PROV-28、R-PROV-23、R-FW-03/04/07 |

### 7.4 v0.2 后续范围

C 验收后另行制定开发计划。共驾须通过 §4.4 的只读约束、标签隔离、人工接管与归档验收。其余功能继续保留。

* **非活跃浏览器标签页自动休眠**：按 LRU 策略释放后台超时未访问标签的 `WebContentsView` 渲染进程，仅保留 URL、标题与滚动位置，唤醒时秒级恢复。
* **队列智能去重与聚类**：基于后台快模型对长期积压的问题队列执行语义聚类，提供一键合并同类重复问题的确认面板。
* **快照可视化 Diff 对比**：在历史时间轴界面中支持并排查看任意两次快照之间的 `concepts/*.md` 和 `claims/*.md` 文本差异与脑图节点变更。
