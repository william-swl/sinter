# 会话与上下文（R-CTX）

每个问题在一个**隔离会话**里探索：模型只看到为它组装的上下文，看不到其他会话的对话。

### R-CTX-01 组装顺序

会话开始时组装一次 System 提示，顺序固定：

1. 基础说明（角色、回答风格、盲区气泡格式 R-CTX-06）
2. `# Workspace outline`：当前 `INDEX.md` 全文
3. `# Parent session summary`：父级摘要（R-CTX-04），没有时省略
4. `# Source excerpts`：语料路由选出的片段（R-CTX-03），没有时省略

组装后记录一条 `context.assembled`：各段字符数、父级摘要来源（`none` / `temp` / `final`）、选取方式（`route`）、选中的片段（缓存 id、章节 id、来源文件、标题、字符数）和总字符数。

### R-CTX-02 前缀稳定

System 提示组装后连同 R-CTX-01 的装配信息保存在 `.workbench/session_context/<会话 id>.json`，之后每一轮都原样使用，新的信息只追加在消息里。这样 Prompt Cache 可以持续命中。父会话之后生成了最终摘要，也不会改动已经开始的子会话。

### R-CTX-03 语料路由

候选片段按 R-ING-12 的检索片段计数，最多 200 个，优先保留问题所属概念 `related_raw` 中的文档；旧缓存没有片段时每个章节算一个候选。

**本地选取（不调用模型）**：问题词是拉丁字母或数字中长度 ≥ 3 的词（去掉 `the`、`what`、`does` 这类无主题的词）和中日韩文字的相邻两字组合。候选文本 = 章节标题 + 章节摘要 + 片段原文。

- 恰好一个候选包含任意问题词，且整个片段不超过 4000 个字符（能完整注入）→ 直接选取它，不调用模型，`route` 为 `local`。
- 命中 0 个或 ≥ 2 个候选，或唯一命中的片段放不下 → 调用 `raw_router` 一次，`route` 为 `model`。
- 没有任何缓存时不调用，`route` 为 `none`。

**模型选取**：`raw_router` 的输入是问题和候选片段列表（文档标题、章节标题、片段 id、页码、摘要），返回最多 2 个 `{ cache_id, chunk_id }`。

- 返回中不存在的 id 被丢弃；兼容只返回 `section_id` 的旧格式。
- 每个片段只注入原文的 `start`–`end`，且不超过 4000 个字符；不同时注入同章节的其他片段。
- 注入标题附带可读锚点 `[^<来源>#<片段 id>]`，System 提示要求模型引用来源时原样使用该锚点。

示例：问题「What does the T366W mutation stabilize?」只有末页一个片段同时含 `t366w`、`mutation`、`stabilize`，该片段 58 个字符 → 本地选取，零模型调用。问题「What about the chains?」命中两个章节 → 调用模型。

### R-CTX-09 同一问题只建一个会话

从队列开始一个问题时，同一问题 id 的请求**同一时刻只执行一次**；后到的请求等待它并拿到同一个会话。

- 只创建一次会话、只组装一次上下文（因此只路由一次资料）、只回写一次 `session_id`。
- 第一次开始失败（例如路由调用报错）后，合并记录立即清除；问题此时是 `exploring` 且没有会话，可以重新开始。
- 顺序到达的第二次请求复用已有会话，不重新路由（R-Q-06）。

示例：第一次开始还在等资料路由时用户又点了一次「探索」→ 第二次等待并打开同一个会话，而不是再建一个会话、覆盖 `session_id`。

### R-CTX-04 父级摘要

问题带有 `parent_session_id` 时：

1. 问题上已有**最终**摘要 → 直接使用。
2. 父会话已有最终摘要 → 使用它。
3. 否则立即根据父会话当前的对话生成**临时**摘要（`session_summarizer`），写到问题上（`parent_summary_finalized: false`）后使用。

没有父会话的问题（如冷启动问题）没有这一段。

### R-CTX-05 最终摘要与回填

会话被切换走（打开另一个会话）或关闭时，如果它自上次摘要（`summary_upto`）以来有新的成功回答，就生成最终摘要：写入会话文件的 `summary`（`summary_final: true`），并回填到所有 `parent_session_id` 为该会话、且仍为 `open` 的问题上（`parent_summary_finalized: true`）。

### R-CTX-06 盲区气泡

System 提示要求每次回答末尾附上 `<blind_spots>["…","…"]</blind_spots>`，列出 2–3 个用户可能还没想到的追问。解析时：

- 该块从显示和保存的正文中去掉。
- 取 JSON 数组中的非空字符串，最多 3 个；块缺失或格式不对时没有气泡，正文照常显示。
- 流式输出时，`<blind_spots>` 之后的增量不再推送到界面。

### R-CTX-08 停止生成

- 用户点击「停止」或按等价操作时，中止当前会话的前台模型调用；已收到的可见文本原样写入会话，错误类型记为 `cancelled`，不自动重试，也不把这次中止计入 Provider 连续失败或熔断。
- 中止只影响一个会话；其他会话、后台任务和已排队任务不受影响。
- 已开始的后台核销和编译不因停止前台回复而取消；它们仍按各自超时与熔断规则运行。

### R-CTX-07 会话文件格式

`sessions/sess_<id>.md`：

```markdown
---
id: sess_01J…
title: 问题原文
concept_id: c_02
question_id: q_01j…
parent_session_id: null
created_at: 2026-12-12T08:00:00.000Z
summary: ""
summary_final: false
summary_upto: null      # 最终摘要覆盖到的最后一条消息 id
---
### user
<!-- sinter: {"id":"m1","at":"2026-12-12T08:00:00.000Z"} -->
用户的话

### assistant
<!-- sinter: {"id":"m2","at":"…","model":"claude-opus-4-6","bubbles":["…"],"cache_hit":0.84} -->
模型的回答
```

每条消息由 `### user` 或 `### assistant` 加一行 `<!-- sinter: {…} -->` 元数据开头。失败的回答在元数据中带 `error`（结构化原因），正文保留已收到的部分。
