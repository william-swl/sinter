# 状态栏缓存命中（当前会话 / 全部会话）

状态：待确认（原型 `.specs/prototype/cache-status.html` 待确认，确认前不写代码）

## Goal
在底部状态栏常驻显示当前会话的缓存命中率，点开浮层查看当前会话明细、全部会话列表，以及后台任务（本次启动以来）的命中，用来随时核对提示缓存是否真的生效。

## 数据口径
- 命中率 = Σ`cacheReadTokens` ÷ Σ`inputTokens`（R-PROV-14），按 Token 加权累计，不是各轮百分比的平均。
- 当前会话：`chat_primary` 各轮累计；悬停与浮层同时给末轮。会话还没有回复显示「—」；少于 2 轮不着色（首轮 0% 属正常）。≥60% 绿，30–60% 黄，<30% 红。
- 全部会话：每个会话文件里每条助手消息记录 `usage {input, cacheRead, cacheCreation}`，重启后仍可累计。旧消息没有该字段，不计入累计，浮层注明「较早轮次未记录」。
- 后台任务：路由器内存里按任务类型累计（`wiki_compiler`、`raw_router` 等），仅本次启动以来，不落盘。

## Scope（涉及文件）
- `src/shared/workspace.ts`：`ChatMessage` 增 `usage?`；新增 `CacheStats` 类型与 IPC 事件。
- `src/main/learning/session-file.ts`、`engine.ts`：会话文件读写 `usage`；回复完成后推送统计。
- `src/main/providers/router.ts`：按任务累计用量并提供 `usageByTask()`。
- `src/shared/ipc.ts`、`src/main/ipc.ts`、`src/preload`：新增 `cacheStats` 查询与 `cache:changed` 事件。
- `src/renderer/shell/StatusBar.tsx`、新增 `CacheStatus.tsx`、store、`i18n/locales/{en,zh}.json`。
- `docs/logic/providers.md`（或新增 observability 小节）、`docs/logic/context.md`（R-CTX-07 会话文件新增字段）、测试、`.specs/roadmap.md`。

## Steps
- [ ] 确认原型与上面的口径
- [ ] 复现用例：累计按 Token 加权；无 `usage` 的旧消息不计入；少于 2 轮不着色
- [ ] 会话文件 `usage` 读写 + 引擎写入
- [ ] 路由器按任务累计
- [ ] IPC 与 store
- [ ] 状态栏项与浮层（深浅主题、中英文、键盘可达、Esc 关闭）
- [ ] 文档同步；`pnpm check`、build、e2e
- [ ] roadmap 记一行并删除本计划
