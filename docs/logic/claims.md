# 论断

### R-CLM-01 论断文件

- 论断存放在 `claims/<slug>.md`，Frontmatter 字段：`id`（`cl_` 开头，与概念 id 分开）、`title`、`status`、`related_concepts`、`related_raw`、`evidence_light`、`rigor_light`、`impact_alert`、`updated_at`；其余字段原样保留。
- `status` 只能是 `hypothesis / contested / supported_conditional / falsified`，概念的掌握状态在这里无效。`evidence_light` 为 `pending / green / yellow / red`，`rigor_light` 为 `untested / challenged / verified`，`impact_alert` 为布尔值；缺省分别是 `pending`、`untested`、`false`。
- 正文按四个二级标题分区：`## Claim`、`## Evidence`、`## Failure conditions`、`## Pending challenges`。第一个标题之前的文字与其他标题的内容在分区读取时忽略，文件本身不改。失效条件只在 `## Failure conditions` 维护一份。
- 读取时 Frontmatter 无效或 `id` 重复的文件被隔离，并作为「需要处理」列出（与概念文件相同的行号和原因），其余论断照常加载，按标题排序。`claims/` 不存在等同没有论断。
- 空项目没有论断，论断区隐藏。

### R-CLM-02 INDEX 投影

- 没有论断时 `INDEX.md` 与之前完全一致。有论断时，在概念树之后增加三节：`## Mastered`、`## Exploring and blind spots`（其余状态的概念）、`## Active claims`（状态不是 `falsified` 的论断，写作 `[[slug]] · 标题 · 状态`），列表为空时写 `_None._`。
- 论断不计入 `Mastered: x / n` 的掌握比例。无效的论断文件与无效概念一起列在 `## Needs attention`。

### R-CLM-03 监听、快照与回退

- `claims/` 与 `concepts/`、`raw/`、`sessions/` 一起被监听：应用外的新增、修改、删除触发刷新，应用自己的写入不重复触发。
- 论断文件与概念文件同轨快照：每次修改前保存修改前的副本，可在历史里预览并回退；回退本身也会先快照，因此可以撤销。新建工作区会创建空的 `claims/` 目录。
