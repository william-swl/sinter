# 日志与可观测性（R-OBS）

日志按工作区存放在 `.workbench/logs/YYYY-MM-DD.jsonl`，每行一个事件。

### R-OBS-01 事件结构

```json
{"ts":"2026-12-12T17:10:04.218Z","trace_id":"tr_01J...","event":"llm.call","workspace":"bispecific-antibodies","actor":"system","payload":{}}
```

- `ts`：UTC ISO 8601，毫秒精度。
- `trace_id`：当前调用链的 ID（R-OBS-02）。
- `event`：`ui.action`、`context.assembled`、`llm.call`、`compiler.commit`、`circuit.tripped`、`error.caught`、`human.feedback`、`workspace.open` 等。
- `actor`：`system` 或 `user`。
- `payload`：事件内容，落盘前经过脱敏（R-OBS-03、R-OBS-04）。

### R-OBS-02 trace_id 贯穿整条调用链

在 `withTrace(fn)` 内发生的所有日志（包括 `await` 之后的异步代码）都带同一个 `trace_id`；没有外层链路时，每条日志生成新的 `trace_id`（`tr_` + ULID）。嵌套调用 `withTrace` 不会覆盖外层已有的 `trace_id`。

### R-OBS-03 按键名脱敏

对 `payload` 递归处理（对象和数组），键名命中以下规则、且值是字符串时，值替换为 `[REDACTED]`：

- 完全匹配（不区分大小写）：`authorization`、`proxy-authorization`、`cookie`、`set-cookie`、`x-api-key`、`api_key`、`api-key`、`apikey`
- 包含（不区分大小写）：`token`、`secret`、`password`

数值不脱敏，所以 `input_tokens: 3420` 这类用量统计保持原样。

### R-OBS-04 按密钥形态脱敏

任何字符串中出现以下形态的片段，只替换该片段为 `[REDACTED]`，其余文字保留：

| 形态 | 正则 |
| :--- | :--- |
| Anthropic / OpenAI 密钥 | `sk-[A-Za-z0-9_-]{16,}` |
| Bearer 令牌 | `Bearer\s+[A-Za-z0-9._~+/=-]{16,}` |
| GitHub 令牌 | `gh[pousr]_[A-Za-z0-9]{20,}` |
| AWS Access Key | `AKIA[0-9A-Z]{16}` |
| Google / Gemini 密钥 | `AIza[0-9A-Za-z_-]{35}` |
| JWT | `eyJ…` 三段 Base64URL，每段至少 8 个字符 |
| 网址中的账号密码 | `//user:pass@` 中的 `user:pass`（保留协议和主机） |
| 内联图片 | `data:image/<类型>;base64,<至少 64 个 Base64 字符>` |
| Codex 临时图片路径 | 任何包含 `sinter-images-` 的绝对路径 |

图片内容块（`{ type: "image", dataBase64 }`）与 `image_url` 数据 URL 在对象层直接替换为 `[REDACTED]`，即使开启完整 Prompt 落盘也不写图片字节。

对象含循环引用时，回到祖先对象的那一处写成 `[Circular]`，不会栈溢出。

示例：`"curl -H 'x-api-key: sk-ant-abcdefghijklmnopqrstu'"` → `"curl -H 'x-api-key: [REDACTED]'"`。

### R-OBS-05 按天写入文件

文件名取事件 `ts` 的 UTC 日期：`2026-12-12T23:59:59Z` 写入 `2026-12-12.jsonl`，`2026-12-13T00:00:00Z` 写入 `2026-12-13.jsonl`。

### R-OBS-06 按天数清理

打开工作区时和日期变化时清理：保留最近 `retention_days` 天（含今天）的文件。`retention_days = 7`、今天是 12-12 时，保留 12-06 到 12-12，删除 12-05 及更早的文件。
- 日志目录不存在时读日志得到空列表；清理时某个文件已被别的进程删掉不算错误，继续处理其余文件。

### R-OBS-07 按总量清理

按天数清理之后，若所有日志文件总大小仍超过 `max_log_size_mb`，从日期最早的文件开始删除，直到不超过上限。当天的文件不删除。

### R-OBS-08 缓存命中统计

- 命中率按 Token 加权：Σ`cacheReadTokens` ÷ Σ`inputTokens`（口径见 R-PROV-14），不是各轮百分比的平均。
- 每条成功的助手回复在会话文件里记录 `usage { input, cacheRead, cacheCreation }`，所以统计在重启后仍然成立。失败或被取消的回复不计入。更早写下、没有 `usage` 的回复不计入累计，只记为「未记录」。
- 一个会话的统计含：已记录的轮数、累计 `input` 与 `cacheRead`、最近一轮的命中率。「全部会话」是工作区内全部会话文件的统计，新的在前。
- 后台任务的统计由路由器在内存中按任务类型累计调用次数、`input` 与 `cacheRead`，只含本次启动以来，不落盘。
- 命中率封顶 100%；一条回复没有统计到提示词（`input` 为 0）时它的「最近一轮」为空而不是 0。设置变化重建路由器时，后台任务的累计与旧路由器共用同一份计数，所以重建时仍在途的调用完成后也会计入，不清零。
- 统计里另有 `summary`：全部会话的回复与后台调用相加的 `input`、`cacheRead`、`turns`（轮数加调用数），`hitRate = cacheRead ÷ input`（`input` 为 0 时为空），`savedTokens = round(cacheRead × 0.9)`——缓存读取按 `CACHE_READ_WEIGHT = 0.1` 计，每个节省九成，所以是「等效节省的输入 Token」，不是金额。
- 明细浮层最高占窗口高度的 70%，超出在浮层内滚动，会话再多也不会顶出窗口。浮层底部有「调整模型与缓存策略」，点开即进入设置的 AI 流水线页（R-PROV-24）。
- 缓存指示常驻在主界面状态栏右侧（有工作区时）：圆点、命中率和「省 N」。会话、编译、摄入的状态变化都会刷新数字，合并为最多每 1.5 秒读一次，浮层收起时也一样（后台任务也会改变数字）；打开浮层时立即读一次。
- 状态栏的缓存指示按工作区区分：打开另一个工作区时重新开始，不显示上一个的数字；在详情里滚动不会让详情跟着重算位置或关闭。
- 当前会话已有至少一个已记录的回复时显示它的累计命中率与节省；否则显示整个工作区的（`summary`）。不足 2 个已记录轮次时不着色。累计 ≥ 80% 为高，50%–80% 为中，< 50% 为低。
