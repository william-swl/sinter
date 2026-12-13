# v0.1.4 核心体验打磨与收尾

状态：依赖、顺序、简报入口已确认（2026-12-13）。不涉及界面的部分已完成（`e3dc87b`：取消摄入后端、`soffice` 的 `PATH`、锁原子接管）。界面部分的原型 `.specs/prototype/ux-polish.html` 待确认。来源：`Downloads/sinter_hardening_cache_and_ux_plan.md`。该文档的 Phase 1、Phase 2 和 Phase 4 的离线项已在「代码审查整改」里完成，下面只列还没做的部分（逐项对照过代码）。

## Goal
把日常学习链路补完整：对话能写多行、能渲染完整 Markdown 与公式；raw/ 里的资料能直接打开、连续读、能取消摄入；能手动提问；概念能阅读与安全地编辑；并清掉 Phase 4 剩下的两个小项。每个子阶段可单独验收。

## 已完成（不再做）
- Phase 1、Phase 2 全部离线项；Phase 4 的网页去脚本、401/403 区分、批次取消、`session.ts` 重试上限、`!` 断言、`pathToFileURL`。
- Phase 3：默认配置不再指向作者本地网关；Provider 配置与热重载（以设置对话框实现，⌘, / ⌘K / 顶栏齿轮）；`RightPane` 改受控 tab；顶栏已有内置浏览器入口。

## 子阶段与范围

### 3a · 对话（`ChatView.tsx`、`RichText.tsx`、`package.json`）
- 输入框改自适应高度 `<textarea>`：Enter 发送、Shift+Enter 换行、输入法组合中不发送。
- `RichText` 升级为完整 Markdown（标题、列表、表格、围栏代码块、引用）与 LaTeX（`$…$`、`$$…$$`），保留 `[^source#chunk]` 可点击引用，不使用 `dangerouslySetInnerHTML`。
- 流式输出时用户上滚则暂停自动吸底，回到底部恢复；发送失败恢复输入框文本并弹 toast；`SelectionPill` 滚动时隐藏、不被视口裁切；助手消息「复制」按钮。

### 3b · 资料与摄入（`LeftPane.tsx`/`RawRow.tsx`、`SourceView.tsx`、`pipeline.ts`、`ipc`）
- 点击 raw/ 的文件行直接打开原文与信源评级面板（已摄入）；未摄入的文件打开前提示先摄入。
- `SourceView` 增加「上一片段 / 下一片段」与章节跳转。
- 摄入中可「取消」：排队中的直接移出，进行中的只中止该文件（每个文件独立的取消控制，模型调用与 LibreOffice 随之停止），状态回到「未摄入」，不写半成品缓存。

### 3c · 问题队列（`QueueView.tsx`、`NoSession.tsx`）
- 队列顶部与「无会话」空状态增加「＋ 新建问题」；「探索 ↗」进行中显示 loading 并防连点。

### 3d · 概念编辑（`ConceptEditor.tsx`）
- 「阅读 / 编辑」切换，阅读态渲染 Markdown（复用 3a），点击 `[^source#chunk]` 直达原文。
- `related_raw` 由逗号字符串改为基于 raw/ 列表的多选。
- 版本冲突时提供「对比」（复用 `diff`）与「强制覆盖保存」，不再只能丢弃草稿。

### Phase 4 收尾
- `office-render.ts`：启动 `soffice` 时透传登录 shell 环境的 `PATH`。
- `lock.ts`：接管陈旧锁改为「写临时文件再原子 `rename`」，替换现在的回读校验。
- Provider 面板补「重新检测」与「打开设置」按钮（当前只在保存设置时重检）。
- 简报入口：在顶栏增加可发现的入口（现在只在 ⌘K）。

### 真实验收（你执行）
- 清单见 `~/Downloads/sinter_real_env_verification.md`，另加：长对话里的公式与表格渲染、取消一个正在读图的 PDF。

## 依赖（需确认）
Markdown 与公式：`react-markdown`、`remark-gfm`、`remark-math`、`rehype-katex`、`katex`（含字体，随包体增加）。代码块只做样式，不引入高亮库。

## 原型
3a–3d 与简报入口都是新界面状态，每个子阶段动手前先在 `.specs/prototype/` 补原型（中英、深浅）并由你确认；顺序：3b → 3a → 3c → 3d（3b 解决「点了没反应」的日常痛点，3a 依赖新依赖最重）。

## Steps
- [x] 确认范围、依赖与顺序
- [x] 非界面部分：取消摄入后端（R-ING-25）、`soffice` 的 `PATH`、锁原子接管
- [ ] 确认原型 `ux-polish.html`（3a–3d、顶栏简报入口、Provider 面板按钮）
- [ ] 3b：原型 → 确认 → 实现与测试 → `pnpm check`、build、e2e → roadmap
- [ ] 3a：同上（含依赖安装与包体记录）
- [ ] 3c：同上
- [ ] 3d：同上
- [ ] Phase 4 收尾两项与面板按钮
- [ ] 真实验收结果回填 roadmap，删除本计划
