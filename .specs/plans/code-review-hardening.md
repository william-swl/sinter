# 代码审查整改计划（状态：待确认）

来源：`~/Downloads/sinter_code_review_and_cache_audit.md`。已抽查核实 SEC-01（正则仅匹配点分形式）、REL-01（`busy.add` 后 I/O 在 `try` 外）、TOK-01（Anthropic 分支无 `cache_control`），结论成立；其余条目实施时逐条先复现再改。

## Goal

修复审查中的安全、死锁、缓存失效问题，降低后台 Token 消耗；不改产品行为与 UI。

## Scope

涉及文件均在 `src/main/**` 与 `src/renderer/browser/BrowserTab.tsx`、`src/renderer/App.tsx`；每条修复附测试（先写复现用例），受影响的 `docs/logic` 规则同步更新；完成后把结论写入 `.specs/roadmap.md` 并删除本文件。无 UI 新增，故不需要原型。

## 执行方式

按批次各自一个提交，每批结束跑 lint、类型检查、测试、构建，全绿才进入下一批。

## 待确认（见对话中的问题；默认值为我的推荐）

- Q1 UX-01 默认配置：改成中性模板（所有路由默认 `claude_cli`，去掉 `local_magpie`），不做首启引导（引导涉及新 UI，需先出原型）。
- Q2 TOK-05：`compile_debounce_ms` 默认 20000→90000，`queue_resolver` 与 `scanImpacts` 仅加触发门槛/去抖，不改为手动。
- Q3 SEC-04：`log_full_prompts` 默认改为 `false`。
- Q4 SEC-01：新增 `undici` 依赖用于 IP 固定连接。
- Q5 TOK-06（临时附件）与 UX-05（P3 杂项）：本轮不做，TOK-06 仅在文档记录取舍。
- Q6 TOK-07：预算按 `uncachedInput + cacheRead×0.1 + output` 折算。
- Q7 第四批真实环境验证需要你本人提供 Key/真实文件，由你运行，我只提供检查清单。

## 批次一：安全与死锁止血

- [x] REL-01 复现用例（`readSession` 抛错后会话仍可再次发送）→ `reply()` 整体 `try/finally` 释放 `busy`/`controllers`
- [x] SEC-01 复现用例（`[::ffff:7f00:1]`、展开形式、`64:ff9b::`）→ IPv6 展开后判段；`undici` `Agent` 的 `connect.lookup` 校验并固定 IP
- [x] SEC-02 `l1.ts` 流式读取 + `MAX_BYTES` + 超时，复用 `LinkFetcher` 的上限常量
- [x] SEC-03 `will-navigate` 拦截非应用源
- [x] SEC-04 补 Gemini Key/JWT/`user:pass@` 脱敏、`WeakSet` 防环；按 Q3 调整默认值

## 批次二：缓存与 Token

- [x] TOK-01 Anthropic 分支 `system` 改 block 并加 `cache_control`，历史倒数第二条消息打断点（mock SDK 断言请求体）
- [x] TOK-02 `auditKey` 拆出 `llmKey`（prompt 版本、模型、正文、引用片段），评级变更仅本地重算 `lightFor()`
- [x] TOK-03 `raw_router`/`queue_resolver`/`scanImpacts` 改为静态在前、动态在后（测试断言前缀稳定）
- [x] TOK-04 `renderTranscript` 单轮也带 `User:` 前缀（测试断言第 1 轮为第 2 轮前缀）
- [x] TOK-05 编译防抖 90 秒、审计/影响扫描后台防抖 60 秒；`queue_resolver` 已有「无未决问题即跳过」门槛且用廉价模型，不另加去抖（避免丢失中间轮次）
- [x] TOK-07 按 Q6 折算熔断预算

## 批次三：稳定性与细节

- [x] REL-03 watcher 用相对路径判隐藏目录；无待消费内部写入记录时跳过哈希，其余改流式哈希
- [x] REL-02 `dispose()` 先 abort；`IngestPipeline` 引入 `AbortController` 并透传到子进程和模型调用
- [x] REL-05 CLI 启动前检查 `aborted`，`SIGKILL` 兜底；超过 32,000 字符的系统提示词改走 `--system-prompt-file`（已验证本机 claude CLI 接受该参数，`--help` 未列出，属未文档化选项，因此仅在长提示词时使用）
- [x] REL-04 `BrowserTab` 用 `requestAnimationFrame` 合批 `sync()`
- [x] UX-02 回退提取前移除 `script/style/noscript/template`
- [x] UX-03 复用 SDK 客户端；`stream_options`/`json_schema` 400 时降级重试一次（降级只做这一种，不加配置开关）
- [x] UX-04 区分 401/登录页与 WAF 403，使用常见浏览器 UA；每次 `fetch()` 批次独立子 `AbortController`
- [x] UX-01 按 Q1 改默认配置；`loginShellEnv` 在 healthCheck 时允许刷新

## 批次四：真实环境验证（由你执行）

- [ ] 提供检查清单：真实模型下 `cacheHit` 提升、网关兼容、Office 文件摄入、公开网页 403/重定向
