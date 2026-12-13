# 问题队列（R-Q）

队列保存在 `.workbench/queue.json`，是状态文件（不进快照，R-FS-08）。字段见 roadmap §2.3。

### R-Q-01 入队方式

| 方式 | 触发 | `source` | 问题内容 |
| :--- | :--- | :--- | :--- |
| 斜杠命令 | 输入框以 `/q ` 开头（不区分大小写） | `slash` | `/q ` 之后的文字；为空时忽略。不发送给模型 |
| 划词 | 在对话中选中文字后按 `⌘J` | `selection` | 选中的文字（去首尾空白，最长 500 字符），`source_ref.excerpt` 同此 |
| 盲区气泡 | 点击回复底部的气泡 | `bubble` | 气泡文字 |
| 冷启动 | R-KICK-04 | `kickoff` | 模型给出的切入问题 |
| 手动新建 | 队列顶部或空会话页的「＋ 新建问题」 | `manual` | 输入的文字（去首尾空白，最长 500 字符，为空时不添加）；没有父会话与父概念（见 R-Q-09） |

在会话中产生的问题记录 `parent_session_id`（该会话）和 `parent_concept_id`（该会话所属概念）。

### R-Q-02 不重复入队

问题文字规范化（合并空白、去首尾空白、不区分大小写）后，与一个**未核销**（非 `resolved`）的已有问题相同时，不新增，返回已有的那条。

### R-Q-03 状态转移

| 当前状态 | 事件 | 新状态 |
| :--- | :--- | :--- |
| `open` | 开始探索 | `exploring` |
| `open` / `exploring` | 后台命中疑似核销 | `suspected_resolved` |
| `suspected_resolved` | 用户确认 | `resolved` |
| `suspected_resolved` | 用户驳回 | `exploring` |

其他组合一律拒绝，状态保持不变。驳回时清除 `suspected_evidence`；确认时保留它，作为该问题的结论。

### R-Q-04 置顶与归档

置顶（`pinned`）和归档（`archived`）是独立的开关，不影响状态。界面中置顶的问题排在所属分组最前；归档的问题只在「暂不学」筛选中出现，也不参与疑似核销扫描和 mastered 判定。

### R-Q-05 疑似核销

每轮主对话成功结束后，后台 `queue_resolver` 读取这一轮的问答和所有**未归档**的 `open` / `exploring` 问题，返回 `[{ id, confidence, draft_answer }]`。`confidence` ≥ `learning.resolve_threshold`（默认 0.75）的问题转为 `suspected_resolved`，写入 `suspected_evidence = { session_id, draft_answer, confidence, detected_at }`。

### R-Q-06 开始探索时概念进入 exploring

从队列开始探索一个问题时，如果它所属概念的状态是 `blind_spot`，改为 `exploring`（写入概念文件，进快照）。

### R-Q-07 概念自动跃迁为 mastered

每当有问题被确认核销，检查它所属概念下**全部未归档**的问题：如果全部是 `resolved`，且至少有一条带结论（`suspected_evidence.draft_answer` 非空），并且概念当前是 `exploring`，则把概念状态改为 `mastered`（经编译队列写入，进快照），随后刷新 `INDEX.md`。

示例：概念下有 3 个问题，1 个已归档、2 个已核销且都有结论 → 跃迁；若其中 1 个仍是 `exploring` → 不跃迁。

### R-Q-08 论断质询入队

- 来源 `claim_challenge` 的问题带 `source_ref`（`type` 为 `claim`，`id_or_url` 为论断 id）、`challenge_id`、可选的 `impact`（`low / medium / high`）和 `conflict_flag`。同一论断的同一条质询无论已解答、归档或措辞改变，重复操作都只返回已有问题，不重复入队。
- 这类问题没有父概念（`parent_concept_id` 为空），因此不影响任何概念的自动掌握判断（R-Q-07）；`impact` 与 `conflict_flag` 只用于展示，不触发状态变化。其余转移规则（R-Q-03）与核销方式不变。

### R-Q-09 手动新建问题与探索防连点

- 队列顶部有「＋ 新建问题」，空会话页也有同一个入口（点击后打开右栏队列并展开输入框）。输入框 Enter 添加、Esc 收起；输入法组合中的 Enter 不提交。添加后弹出「已入队」提示并收起输入框；失败时保留输入并提示。
- 手动问题 `source` 为 `manual`，不属于任何会话或概念，所以不影响概念自动掌握判断（R-Q-07）；去重规则同 R-Q-02：与未核销的同一问题（忽略大小写与空白）相同时返回已有的那一条，不重复入队。
- 「探索 ↗」点击后在会话打开期间显示「打开中…」并禁用；同一个问题此时再次点击无效，不会建出第二个会话（与 R-CTX-09 一致）。其他问题的按钮不受影响。

### R-Q-10 手动问题的改写与删除
- 只有 `source = manual`（R-Q-09 手动新建）、状态仍是 `open`（没有被探索过）的问题可以改写文字或彻底删除；其他来源的问题、已进入探索或已核销的问题只能归档（R-Q-04）。
- 改写：卡片上「编辑」展开输入框，Enter 保存、Esc 取消，内容不能为空，最长 500 字符，且不能与队列里另一个未核销的问题相同（同 R-Q-02 的去重口径）。删除：点「删除」后卡片内出现确认「删除这个问题？删除后无法恢复」，确认后才删。两个操作都记 `ui.action` 日志。
- 论断质询卡片上的「打开论断」显示论断的真实标题，而不是它的编号。
