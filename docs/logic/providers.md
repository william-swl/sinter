# 模型路由（R-PROV）

所有模型调用经过 `ProviderRouter`，它按任务类型选择 Provider，负责并发、重试、熔断和日志。接口定义见 roadmap §5。

任务类型分两类：

- **前台**：`chat_primary`（用户正在等待的主对话）。
- **后台**：`queue_resolver`、`wiki_compiler`、`session_summarizer`、`raw_router`、`pdf_vision`。

### R-PROV-01 按任务类型路由

`config.yaml` 的 `routing.<任务类型>` 指定 `{provider, model}`。任务类型未配置路由，或路由指向不存在的 Provider 时，调用直接失败，错误信息说明缺了哪一项。

### R-PROV-02 后台调用并发上限

同一时刻执行中的后台调用不超过 `execution.max_concurrency`，多出的排队等待。前台调用不受此限制。

### R-PROV-03 可重试错误按指数退避重试

可重试的错误（网络错误、超时、HTTP 408/409/429/5xx、CLI 进程非零退出）最多重试 `execution.max_retries` 次，第 n 次重试前等待 `500 ms × 2^(n-1)`（500、1000、2000…）。不可重试的错误（其他 4xx、参数错误、被中止）立即失败。

### R-PROV-04 按 Provider 的连续失败熔断

每个 Provider 各有一个失败计数：它的一次**后台**调用在用尽重试后仍失败，记为一次失败；该 Provider 的任意一次后台调用成功则它自己的计数清零。连续失败次数达到 `circuit_breaker.consecutive_failures` 时，只暂停**这个 Provider** 的后台调用。前台主对话（`chat_primary`）的失败不计数，用户取消不计数，其他 Provider 的成败也不影响它。

### R-PROV-05 Token 预算触发熔断

统计最近 10 分钟（滑动窗口）内**后台**调用的折算 Token 总数：`未命中缓存的输入 + 缓存读取 × 0.1 + 输出`（缓存读取按约十分之一计费折算，命中率高的请求不会过早熔断）；超过 `circuit_breaker.max_tokens_per_10min` 时熔断。

### R-PROV-06 熔断只暂停后台，手动恢复

熔断后：

- 新的后台调用立即失败（错误类型为熔断），不调用 Provider：Token 预算熔断影响所有后台调用，失败熔断只影响出问题的那个 Provider。
- 前台主对话照常调用。
- 记录一条 `circuit.tripped` 事件（原因、计数），并通知界面。
- 每个熔断的 Provider 在左下角各有一张卡片，点它的「恢复后台任务」只恢复它并清零它的失败计数；Token 预算熔断一张卡片，恢复时清零全部计数与 Token 窗口。
- Provider 面板里只有自己被暂停的 Provider（或全局 Token 预算用尽时）才标琥珀色；面板内容过多时在 40% 高度内滚动；「重新检测」与「恢复」执行期间禁用，失败有提示。

### R-PROV-07 健康检查

| 类型 | 检查方式 | 正常时显示 |
| :--- | :--- | :--- |
| `cli` | 运行 `<command> --version`，10 秒内退出码为 0 | 版本号第一行 |
| `gateway` | 请求网关的模型列表接口 | `N models` |
| `api_key` | 环境变量 `api_key_env` 存在且非空，并且用这个密钥请求一次模型列表（8 秒内）成功 | `key from <变量名> · N models` |

异常时给出人能读懂的原因（例如「无法连接 http://127.0.0.1:8080/v1（连接被拒绝）」）。`api_key` 把三种情况分开：没填密钥、密钥被服务拒绝（401/403）、地址连不上或超时。

一切正常时左栏底部不显示任何东西；出现异常（熔断、配置错误、不可达）时才出现提示条，可折成一行，所有 Provider 的完整状态在设置里（R-DESK-24）。提示条与设置里的 Provider 面板都有「重新检测」按钮：立刻重新检查全部 Provider，并让登录 shell 环境重新读取（R-PROV-10），所以刚装的命令或刚加的密钥不必重启就能生效；旁边的「打开设置」打开设置对话框（R-PROV-17）。

### R-PROV-08 Claude CLI 输出解析

以 `claude -p --output-format stream-json --verbose --include-partial-messages --no-session-persistence --model <model> --system-prompt <system>` 启动，提示词从标准输入写入。逐行解析 JSON：

- `{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"…"}}}` → 增量文本；第一段增量到达的时间记为 TTFT。
- `{"type":"result","subtype":"success","result":"…","usage":{…}}` → 最终文本与用量：`output_tokens`、`cache_read_input_tokens`、`cache_creation_input_tokens`；输入 Token 记为 `input_tokens + cache_read_input_tokens + cache_creation_input_tokens`（见 R-PROV-14）。
- 标准输入是带 `User:` / `Assistant:` 标签的对话记录，首轮也带标签，因此上一轮的输入总是下一轮输入的前缀，不破坏提示缓存。
- `result` 中 `is_error: true` 或 `subtype` 不是 `success` → 调用失败。
- 无法解析的行忽略。
- 调用开始前请求已被取消则不启动进程。取消时先发 `SIGTERM`，1 秒后仍未退出再发 `SIGKILL`。
- 系统提示词超过 32,000 个字符时，写入仅当前用户可读（`0600`）的临时文件并改用 `--system-prompt-file`，调用结束后删除；较短时仍用 `--system-prompt`。这样不会触及参数总长度上限（`E2BIG`），长提示词也不出现在进程列表里。

多轮消息转成文本时，按 `User:` / `Assistant:` 标注逐条拼接，以最后一条用户消息结尾。请求含图片时，Claude 使用 `--input-format stream-json`：整个请求作为 stdin 上的一行 JSON `user` 消息，按原顺序给出 `{type:'text'}`（带 `User:` / `Assistant:` 标注）与标准的 `{type:'image', source:{type:'base64', media_type, data}}` 块，不落盘临时文件；只接受 PNG、JPEG、WebP、GIF，base64 为空或不合法（允许分行的空白，填充 `=` 只能出现在末尾）时在启动进程前失败（不可重试）；空文本块不发送；整条消息只构建、序列化一次。纯文本请求仍走原有的纯文本 stdin。见 R-PROV-15。

### R-PROV-09 Codex CLI 输出解析

以 `codex exec --json --ephemeral --skip-git-repo-check --sandbox read-only -m <model> [--image <路径>…] -` 启动，System 提示与对话拼在一起从标准输入写入。逐行解析 JSON：

- `{"type":"thread.started"}` 或 `{"type":"turn.started"}` → 握手完成（用于计时，不产生文本）。
- `{"type":"item.completed","item":{"type":"agent_message","id":"…","text":"…"}}` → 文本（多条之间空一行拼接）。
- `{"type":"item.updated","item":{"type":"agent_message","id":"…","text":"…"}}` → 若同一 `id` 的 `text` 是累计文本，只把新增后缀作为增量；`item.completed` 用同一 `id` 收尾时不重复输出。当前 `exec --json` 通常只在完成时给整条文本，此规则兼容后续版本。
- `{"type":"turn.completed","usage":{"input_tokens":…,"cached_input_tokens":…,"output_tokens":…}}` → 用量，`cached_input_tokens` 记为缓存读取；同时视为本轮完成，不再等待进程退出。
- `{"type":"turn.failed"}` 或 `{"type":"error"}` → 调用失败。错误提到图片/视觉不受支持时标为不可重试。
- `turn.completed` 后进程仍不退出时，立刻返回结果并终止子进程；1 秒内未退出则发送 `SIGKILL`。

`command` 的文件名包含 `codex` 时使用此规则，否则使用 R-PROV-08。

### R-PROV-15 CLI 图片输入（Codex 落盘 PNG，Claude 内联 base64）

**Codex**：只接受 `image/png` 内容块，单张须有 PNG 文件头。Claude 的做法见 R-PROV-08。调用前把内容块按消息和块顺序写入当前用户独占的临时目录（目录权限 `0700`，文件权限 `0600`，文件名 `image-1.png`、`image-2.png`…），以 `--image <绝对路径>` 逐张传入，路径顺序与内容块顺序一致。`text` 块仍写入标准输入。

成功、失败、取消或超时后删除临时目录；日志与诊断包不记录图片 Base64、数据 URL 或临时路径。非 PNG、伪造 PNG、所选模型不接受图片时给出明确错误，不自动重试。

### R-PROV-16 请求阶段计时

CLI 调用分别记录以下阶段（毫秒，从本次 Provider 调用开始算；未发生的阶段记 `null`，不拿其他阶段代替）：

| 字段 | 起点 | 终点 |
| :--- | :--- | :--- |
| `queue` | 路由收到请求 | Provider 开始执行（含后台并发排队） |
| `spawn` | 调用开始 | 子进程 `spawn` 事件 |
| `handshake` | 调用开始 | 收到 `thread.started` / `turn.started`（Claude 为 `system` 初始化） |
| `first_text` | 调用开始 | 第一段文本增量到达；没有增量时为 `null`（不能把完整消息当首 token） |
| `complete` | 调用开始 | 收到 `turn.completed` / `result` |
| `exit` | 调用开始 | 子进程退出 |

`llm.call` 的 `timings_ms` 写入以上各值。`ttft_ms` 仍是用户可见的第一段文本；`duration_ms` 是从调用开始到返回结果的时长，不等待延迟退出的进程。

### R-PROV-10 继承 login shell 环境

macOS 从图形界面启动的应用拿不到 shell 配置文件里设置的 PATH 和环境变量（如 Homebrew、nvm 路径和 `ANTHROPIC_API_KEY`）。启动 CLI 或读取 API Key 前，先用用户的 login shell（`$SHELL -ilc`）输出一次完整环境并缓存，与当前进程环境合并（login shell 的值优先）。

shell 输出中可能夹杂配置文件打印的其他文字，只取标记 `__SINTER_ENV_BEGIN__` 与 `__SINTER_ENV_END__` 之间的部分。5 秒内没有结果或执行失败时，退回使用当前进程环境。`csh`/`tcsh` 只接受单独的 `-l`，改用 `-ic` 启动（不加载登录脚本）。缓存在每次「重新检查」Provider 时清除并重新读取，所以运行期间新增的密钥或新装的命令无需重启即可生效。

### R-PROV-11 每次调用记录 llm.call

每次调用（成功或最终失败）记录一条 `llm.call`：任务类型、Provider、模型、TTFT、总耗时、Token 与缓存统计、重试次数、结果；`log_full_prompts` 默认关闭；为 true 时附带完整输入与输出（经 R-OBS-03/04 脱敏）。

### R-PROV-12 OpenAI 兼容与 Anthropic 协议的 HTTP 适配

`gateway` 与 `api_key` 两种类型共用同一套 HTTP 适配，按 `protocol` 选择 SDK：

- `openai_compatible`：流式 Chat Completions，请求末尾附带用量；`prompt_tokens` → 输入，`completion_tokens` → 输出，`prompt_tokens_details.cached_tokens` → 缓存读取。
- 每个 Provider 复用同一个 SDK 客户端（密钥变化时才重建）。`openai_compatible` 默认请求带 `stream_options.include_usage` 和 `response_format: json_schema`；网关返回的 HTTP 400 信息里**点名**了 `stream_options`（或 `include_usage`）、或 `response_format`（`json_schema`）时，同一次调用立即降级重试一次：只去掉被点名的那一项（去掉 `response_format` 时把 JSON Schema 说明追加到系统提示词），之后该 Provider 对这一项一直用降级形式（没有 `stream_options` 就没有用量统计，Token 记 0）。其他任何 400（上下文超长、模型名错误、内容过滤等）不降级、不记住，直接按 R-PROV-03 报错；降级重试后再次 400 同样报错。
- `anthropic`：流式 Messages；`system` 作为带 `cache_control: ephemeral` 的单个文本块发送，多轮对话时再把倒数第二条消息的最后一个内容块标为缓存断点，使上一轮的全部前缀可被下一轮读取；单条消息的请求只缓存 `system`，不为不会被复用的内容付缓存写入费。输出与缓存字段原样对应，输入 Token 同样加上缓存读取与写入（R-PROV-14）。

`gateway` 不要求密钥（本地网关已托管登录态）；`api_key` 从合并后的环境（R-PROV-10）读取 `api_key_env` 指定的变量，缺失时调用失败（不可重试）。

### R-PROV-13 结构化输出

后台任务（语料路由、骨架抽取、疑似核销、编译、摘要）都要求模型返回 JSON，并在使用前用 zod 校验：

- 请求带 JSON Schema。`openai_compatible` 协议使用原生 `response_format`（`json_schema`，非严格模式）；CLI 与 `anthropic` 协议没有原生约束，改为在 System 提示末尾追加「只返回符合以下 JSON Schema 的 JSON 对象」及 Schema 本身。
- 从回复中取 JSON：去掉 Markdown 代码围栏后，取第一个括号配平的 `{…}`（字符串内的括号不计）。
- 解析失败或校验失败视为调用失败（可重试一次），错误信息写明是哪一种失败与第一条校验问题。

### R-PROV-14 用量口径统一

各家对「输入 Token」的定义不同：Anthropic 的 `input_tokens` 不含缓存命中部分，OpenAI 的 `prompt_tokens` 含。Sinter 统一为**含缓存的总提示 Token**：

- `inputTokens` = 本次请求的全部提示 Token（包括缓存读取和缓存写入）
- `cacheReadTokens` = 其中命中缓存的部分
- 缓存命中率 = `cacheReadTokens ÷ inputTokens`（`inputTokens` 为 0 时记为 0）

**提示词顺序**：各家的前缀缓存都要求严格前缀匹配，所以所有后台任务的用户消息都按「相对稳定的大段内容在前，每次必变的问题、对话或条件在后」排列：`raw_router` 先候选片段后问题，`queue_resolver` 先未决问题后最新一轮问答，影响扫描先原文片段后失败条件。

示例：Anthropic 返回 `input_tokens: 20, cache_read_input_tokens: 100, cache_creation_input_tokens: 0` → `inputTokens = 120`，命中率 83%。

### R-PROV-17 全局 Provider 与项目路由

- Provider 的定义与默认路由放在 `~/.workbench/providers.yaml`，所有项目共享；首次运行按默认内容创建。文件里没有密钥。损坏或校验失败时回退到默认内容，并在 Provider 状态里报告（`providers.yaml: …`）。
- 项目的 `.workbench/config.yaml` 只需要 `execution`、`observability`、`learning`；它的 `routing` 按任务覆盖全局默认，它的 `providers` 可以追加只属于这个项目的 Provider（同名时项目优先）。合并后的配置整体校验：路由指向未定义的 Provider 时报错并回退到默认配置。
- 设置里会列出项目自己定义的 Provider（标「仅此项目」，只能移除，移除后同名的共享 Provider 重新生效），并在项目有自己的 `providers` 或 `routing` 时提示「这个项目有自己的设置，优先于共享设置」，一键「改用共享设置」即删除项目文件里的 `providers` 与 `routing`（其余内容与注释保留）。旧版本创建的项目配置里写死了完整的 Provider 与路由，正是这种情况。
- 设置里「默认路由」改全局文件；「当前项目」改项目的 `config.yaml`（只写 `routing`，保留其余内容与注释，经 Writer 写入并留快照）。选「使用默认」即删除该项目条目。
- 保存、移除 Provider 或改路由后，立即重建当前项目的配置与路由器并重新检查连接，不必重开项目。仍被默认路由使用的 Provider 不能移除。
- 设置对话框用 ⌘, 、⌘K 的「设置」或顶栏齿轮打开，没有打开项目时也可用（此时没有「当前项目」部分）。
- 添加 Provider 时选类型：**云端 API**（需要 API Key，格式与地址见 R-PROV-18）、**网关**（本地或托管网关，只填格式与必填的接口地址，不需要密钥，可直接「测试连接」）、**命令行工具**（只填命令名或完整路径；保存前检查它在登录 shell 的 `PATH` 上能找到，找不到则拒绝并说明，参数由命令文件名对应的方言决定，R-PROV-09）。有项目打开时可选作用范围「所有项目」或「仅当前项目」；类型在编辑时不可更改。
- 所有 Provider 都能编辑，包括项目自己的（写回项目的 `config.yaml`，保留其中的注释与其他内容）和命令行工具。
- 移除 Provider 需要行内二次确认；若它在钥匙串里存有 API Key，提示里写明 Key 会一并删除。确认前什么也不会删。
- 节点配置里有「家族」框（`family`，可从常见家族里选，也可自己写），只给抗压检查所比较的 `wiki_compiler` 与 `adversarial_auditor` 两个节点，二者家族不同可纯靠界面配通。每个任务显示可读名称与一句话用途（见 R-PROV-24）。
- 「模型」「家族」输入在 Enter、离开输入框时保存；直接按 Esc 或点关闭时，先把正在输入的内容保存再关闭，不会静默丢失。「测试连接」与「保存」请求期间各自显示忙碌状态并禁用，不能重复点击；保存失败时保留表单并显示原因。
- 删除 Provider 和「使用共享设置」一次只做一个：执行期间对应按钮禁用，并且先把还没按 Enter 或离开输入框的路由改动保存下来再执行，不会因为立刻点了这些按钮而丢掉刚输入的模型名。
- 全局 `providers.yaml` 只在文件不存在时才用默认内容创建；文件存在但这一次读不出来（被占用、无权限等）时不覆写，回退到默认内容并报告「无法读取」，此时保存设置会被拒绝，直到能读为止。
- 项目自己定义的 Provider 也能被项目路由选用、能「测试连接」；删除 Provider 前会检查全局路由和当前项目的路由，仍被引用就拒绝并说明是哪几项任务。
- 设置对话框打开时显示加载中，加载失败给出重试；「改用共享设置」要再确认一次；改动连接参数（名称、地址、格式、密钥、命令）后，旧的「测试连接」结果立即清除，必填项带 `*`。保存模型不会重建节点配置面板，Tab 移动后的焦点不会被抢回。

### R-PROV-18 API Key 的保存与使用

- 可添加两种格式的 Provider：Anthropic（Messages）与 OpenAI 兼容（Chat Completions），可填自定义接口地址。输入以 `sk-ant-` 开头的 Key 时，若用户还没自己选过格式，自动设为 Anthropic；其余默认 OpenAI 兼容。
- Key 经系统钥匙串（Electron `safeStorage`）加密后保存在应用数据目录的 `keys.json`（权限 `0600`），不在任何项目文件夹、`providers.yaml` 或 `config.yaml` 里，也不会进入 git。安全存储不可用时拒绝保存并提示，不退回明文。
- 渲染层只能写入、测试和看到「已保存，末 4 位」，不能读回 Key 全文；日志只记 Provider id，Key 形态的字符串仍按 R-OBS-04 脱敏。
- 使用时环境变量优先：`api_key_env` 指定的变量有值就用它，否则用保存的 Key。设置里只提示「正在使用环境变量 X」，不会把环境变量里的 Key 导入钥匙串。
- 「测试连接」用输入框里的 Key（没填则用已保存的 Key 或环境变量）请求模型列表，成功显示模型数量，失败按 R-PROV-03 的分类显示原因；测试不保存任何东西。

### R-PROV-19 CLI 调用的超时
CLI 子进程（`claude`、`codex`）一次调用有两个时限，写在 `config.yaml` 的 `execution` 里，0 表示不限：`cli_first_output_ms`（默认 90000）——启动后这么久还没有输出第一段文字；`cli_total_ms`（默认 600000）——整次调用最长这么久。任何一个到点，先发 `SIGTERM`，1 秒后仍未退出再 `SIGKILL`，调用以「可重试」的超时错误失败（按 R-PROV-03 重试，仍计入失败与熔断，R-PROV-04）；挂起的进程不会永远占着前台会话或后台编译。用户取消（R-CTX-08）仍是单独处理的。

### R-PROV-20 设置对话框的分区
- 设置分两个标签：「AI 流水线」和「通用」。流水线标签里依次是：各服务商的健康状态（完整列表，R-DESK-24）、服务商卡片（含已存模型数与刷新）与添加、任务流程图（R-PROV-24）。「通用」标签是内置浏览器的搜索引擎（Google、Bing、DuckDuckGo、百度，存在本机，默认 Google，R-BRW-05）。
- 添加服务商时可从模板开始：Anthropic、OpenAI、DeepSeek、OpenRouter、本地网关、Claude 命令行；模板只填写类型、格式、地址（或命令）和一个没被占用的名字（重名时加 `_2`、`_3`），其余仍由人确认并保存。
- 流程图用任务的学习者名称，节点配置里显示一句话用途，不显示英文任务键名；模型框是可搜索的单选列表（R-PROV-23），改动保存后节点配置里短暂显示「已保存」。
- 从某个任务的失败提示点「打开设置」进入时，直接打开该任务的节点配置，把节点滚动到视野中央并高亮。
- 密钥说明写「保存在本机」，不限定操作系统。

### R-PROV-21 设置对话框的修正
- 模型列表按所选服务商给：该服务商已经在用的模型，命令行服务商再加上它自己本机目录里列出的型号（见 R-PROV-22）。其它服务商不给编造的型号名，代码里没有任何写死的型号。
- 对话框已经打开时再被要求定位某个任务（例如第二个失败提示点「打开设置」），也会打开该任务的节点并高亮。
- 在服务商表单里改「类型」会清掉上一次的连接测试结果。

R-PROV-21。切换路由时只有类型、协议和命令行方言（`claude` 与 `codex`）都相同才能沿用原模型。否则清空模型与系列并聚焦模型，输入有效模型后才写入，不允许把空字符串发送给路由接口。已有模型被清空后失焦恢复原值。服务商表单按回车保存，有修改时关闭需确认。切换页签同步副标题，修改搜索引擎后提示。见 tests/renderer/settings.test.tsx。

### R-PROV-22 本机命令行的模型目录
- 主进程在读设置时，按命令行方言读取该工具自己的本地缓存，作为模型框的候选；缓存里有什么就给什么，没有硬编码的备选。方言由命令文件名决定，设置页与 CLI 调用共用 `src/shared/cli-dialect.ts` 这一条规则。
- Codex：`${CODEX_HOME 或 ~/.codex}/models_cache.json`，只取 `visibility` 为 `list` 的模型，按 `priority` 升序排列 `slug`。
- Claude Code：`${CLAUDE_CONFIG_DIR 或 ~/.claude}/cache/model-catalog/` 中 `fetchedAt` 最新的 `*-cc.json`（不含 `.badges.json`），其 `catalog.config.models`；没有时取最新的 `published-*.json`（不含 `published-floor.json`）里 `document.surfaces.cc.model_selector_config[0].models`。两者都只保留 `section` 为 `main` 的 `id`。
- 读取失败分三层：文件不存在静默给空列表；内容损坏或结构不符、临时 I/O 错误（`EBUSY`/`EACCES` 等）记录日志后给空列表，下次打开设置再读；从不写回这些文件。模型框始终可以手输。

R-PROV-22。见 tests/node/providers/cli-models.test.ts。

### R-PROV-23 持久化模型目录
- 每个服务商的可选模型保存在 `~/.workbench/model-catalog.json`（与 `providers.yaml` 同目录）：`{ [providerId]: { fetchedAt, source: 'http' | 'cli', models: [{ id, familyHint?, supportsVision?, supportsCache? }] } }`，id 去重并排序。
- 设置页读取时直接用目录，不再每次联网；保存服务商、点「测试」成功、点「刷新」时更新。刷新失败保留旧列表，并返回 `ok: false` 与原因（缺少密钥为 `key_missing`）。命令行服务商读本机目录（见 R-PROV-22）并以 `cli` 存入。删除服务商同时删掉它的目录项。
- 写盘按服务商编号防竞态：每次拉取、保存、删除、「改用共享设置」都给该服务商换一个新编号，慢回来的旧答案编号对不上就丢弃，已删除的服务商也不会被写回。删除项目自己定义的服务商时一律先清掉它的目录；若还有同名的共享服务商，则重新向它拉取，不会把项目服务商的列表挂到它名下。同一模型出现多次时保留第一次出现的条目与它的能力提示。写盘前在串行队列里再核对一次编号，排队期间服务商被改动的旧答案不会覆盖新的。「改用共享设置」同样无条件清掉项目服务商的目录，并向恢复生效的同名共享服务商重新拉取。「测试」只有在表单的协议与地址同已保存的一致时才保留它拉到的列表。命令行服务商的条目带 `modelsFetchedAt`。
- 读取三层：文件不存在静默给空；损坏或 I/O 错误记录日志给空（写入时损坏文件会被重建，errno 类错误则写入失败）；写入走串行链与 `write-file-atomic`。模型框始终可手输。

- 模型框是可搜索的单选列表：聚焦或点 ▾ 总是显示该服务商的完整目录，不被已有值过滤，开始输入后才过滤；↑/↓ 移动、Enter 选中、Esc 只收起列表（不关对话框）；没列出的名字照原样使用；内置刷新按钮。目录里没有的能力标签（缓存、视觉）不显示，因为服务商的模型接口只给 id。

R-PROV-23。见 tests/node/providers/model-catalog.test.ts、tests/node/providers/settings.test.ts、tests/node/providers/http.test.ts、tests/renderer/model-combobox.test.tsx、tests/renderer/model-flow.test.tsx。

### R-PROV-24 流程图式路由与作用域切换
- 「AI 流水线」标签把 8 个任务画成三段：1 资料入库（`pdf_vision` 按需、`raw_router`）、2 探索与沉淀（`chat_primary`、`queue_resolver`、`session_summarizer`、`wiki_compiler`）、3 主张验证（`evidence_auditor`、`adversarial_auditor`）。每个任务只画一个节点；连线表示数据流向，运行中的任务（收到 `session:changed` / `compiler:changed` / `ingest:changed` 后 2.5 秒内）所在连线用流动虚线，`prefers-reduced-motion` 下不动。
- 节点显示任务名、触发类型（前台/后台/按需）、`服务商 · 模型`、缓存命中率与折算节省的 Token（`savedTokens = round(cacheRead × 0.9)`，与路由器的 `CACHE_READ_WEIGHT = 0.1` 同口径）；没有数据时写「暂无缓存数据」。点击节点在下方展开配置：服务商、模型（R-PROV-23）、仅 `wiki_compiler` 与 `adversarial_auditor` 有「家族」，以及缓存策略说明。
- 校验线：`wiki_compiler` 与 `adversarial_auditor` 声明了相同的家族（忽略大小写与空白；只比较声明值，不从模型名推断，见 R-AUD-05/06）时，两节点间画琥珀色虚线并给出提示；`raw_router` 或 `queue_resolver` 走命令行服务商时标「CLI 延迟较高」；`raw_router`、`queue_resolver`、`session_summarizer` 中两个以上共用同一 `(服务商, 模型)` 时标「共享缓存」（可用「缓存亲和域」开关隐藏）。
- 项目有自己的路由时出现「全局默认 / 仅当前项目」切换；项目视图里节点标「继承」或「已覆盖」，被覆盖的节点可「恢复继承全局」（写入 `null`）。切换服务商沿用 R-PROV-21：类型、协议、命令行方言都相同才保留模型，否则清空并聚焦模型框，填好才写入。
- 一键策略只重排用户已有的路由，不编造模型名：「极简统一」把当前视图里 `chat_primary` 的路由复制给其余所有任务；「成本分层」把 `raw_router`、`queue_resolver`、`session_summarizer` 收到同一路由（取它们当中已设置的第一个，没有则取 `chat_primary` 的），其余任务不动。

- 画法：连线从卡片中心出入，最右一列的曲线不被裁掉；全局视图下若项目自己的路由让两节点同家族，给一条提示请切到「仅当前项目」。节点配置里「完成」遇到模型仍为空不关闭，红字提示保留。
- 一键策略与「改用共享设置」「删除服务商」同样一次只做一件事：先存已输入的内容，写到一半失败时重读磁盘并显示错误，成功后路由编辑状态整体重来（不留旧的未提交项）。切换工作区时流程图的缓存数字重新读取。从缓存详情点「调整模型与缓存策略」会把设置切回「AI 流水线」页。
- 模型框：从未高亮处按 ↑ 到最后一项、↓ 到第一项，高亮项滚入视野；Enter 不会触发外层表单提交。

R-PROV-24。见 tests/renderer/model-flow.test.tsx、tests/renderer/settings.test.tsx。

### R-PROV-25 稳定前缀与分层缓存断点
- `ModelRequest.systemBlocks` / `stableContext` 只描述 `systemPrompt` / 首条用户消息怎样分段，文本本身不变。分块拼接必须等于 `systemPrompt`，否则忽略分块。
- 对话（`chat_primary`）系统提示分两层：第 1 层是跨会话稳定的基础指令与大纲，第 2 层是本会话的摘录等；追加或替换摘录不改变第 1 层的字节。
- 路由、待答、框架、影响审计把「稳定列表」放在首条消息开头，变化的问题放在末尾，并设置 `stableContext`。
- Anthropic 协议在发送前丢掉内容数组里的空文本块（API 拒绝空块，带缓存标记时更是）。
- Anthropic 协议最多 4 个断点：系统分层、稳定前缀（≥3000 字符才单独分块）、历史倒数第二条；结构化输出后缀作为独立的不缓存块。

R-PROV-25。见 tests/node/providers/http.test.ts、tests/node/learning/engine.test.ts。

### R-PROV-26 prompt_cache_key
- 路由器按「工作区根 + 档位」生成 `sinter:<sha256(root)前8位>:<fast|main>`（`chat_primary` 为 main，其余为 fast），调用方没有指定时加到请求上。
- OpenAI 协议发送 `prompt_cache_key`；每次尝试先固定它发出时的限制快照，400 按这份快照判断是否要降级（别的调用中途学到的限制不会让这次的 400 变成失败）；服务商返回 400 并指出该参数不被支持时，记住并去掉后重试，其它服务商不受影响。

R-PROV-26。见 tests/node/providers/model-catalog.test.ts、tests/node/providers/http.test.ts。

### R-PROV-27 本机命令行工具的自动发现
- `settings:detectClis`（`fresh` 为真时先重读登录 shell 的环境，装了新工具后立即可见）在 PATH 里找 `claude` 与 `codex`（Windows 用 `;` 与 PATHEXT，其它平台看可执行位），每个工具给出：是否已安装、命中的路径、`--version` 首行（5 秒超时）、登录状态、自己设置里的默认模型、模型列表、是否缺模型缓存。探测不发起任何模型调用，也不写任何文件。
- 登录状态：Codex 有 `OPENAI_API_KEY` 或 `${CODEX_HOME || ~/.codex}/auth.json` 为 `ready`，否则 `unauthenticated`；Claude 有 `ANTHROPIC_API_KEY`、`${CLAUDE_CONFIG_DIR || ~/.claude}/.credentials.json` 或 `.claude.json` 里的 `oauthAccount` 为 `ready`；都没有时 macOS（登录在钥匙串里，读不到）为 `unknown`，其它平台为 `unauthenticated`。
- 默认模型：Codex 取 `config.toml` 第一个 `[表]` 之前的顶层 `model = "…"`，Claude 取 `settings.json` 的 `model`。读取按 R-PROV-20 分层：不存在静默，损坏或临时 I/O 错误记日志、当作没有。模型列表来自 R-PROV-20 的本地缓存，默认模型排第一并标记；缓存里没有它就补进去；列表为空时 `cacheMissing` 为真，界面提示先在终端运行一次该工具。
- 首次生成 `~/.workbench/providers.yaml`（文件不存在时，只此一次）按实测绑定：只路由真正已安装的工具，已登录的优先，其次有模型列表的，再其次 `claude` 先于 `codex`；该工具的默认模型（没有则列表第一个，Claude 再没有就用别名 `sonnet`；Codex 没有任何模型可用就不绑定）用于 `chat_primary`、`queue_resolver`、`wiki_compiler`、`session_summarizer`、`raw_router`、`pdf_vision`。两个都没装时只列出服务商、不路由任何任务（`routing: {}`），设置页里引导去配置，而不是写入一定会报错的占位路由。已存在的文件不会被改写。

R-PROV-27。见 tests/node/providers/cli-detect.test.ts、tests/node/providers/settings.test.ts。

### R-PROV-28 设置页三层与主力模型选择器
- 设置页「AI 流水线」从上到下三层：① 连接与本地工具；② 主力模型；③ 折叠的「高级：分阶段流程图」。不再重复列出同一批服务商：以前在对话框顶部重复一遍的健康列表去掉了，熔断暂停与配置错误仍在顶部提示，「重新检测」（同时重新探测服务商与本机工具，见 R-PROV-27）和「添加 API」在 ① 的标题行。
- ① 里，`claude_cli` / `codex_cli` 以工具卡片显示：三态指示灯（已就绪 / 未登录 / 未安装，装了但读不到登录状态时说明这一点）、版本号、检测到的模型标签（先 4 个，其余 `+N` 展开，CLI 自己的默认模型带标记）、缺模型缓存时的引导（先在终端运行一次该工具并登录）。已检测到但没有注册的工具有「启用」，一步写入 `providers.yaml`；未安装的没有。卡片上的刷新按钮按服务商各自上锁，一张卡片在刷新不影响另一张。其它服务商（API、网关）仍是原来的卡片；检查失败而没有给出原因时显示它的 `detail`，再没有则显示通用说明。
- ② 里是一个按服务商分组、可搜索的模型选择器（↑/↓ 移动，Enter 选中，Esc 收起，只剩一个匹配时 Enter 直接选）：选中一项就同时写入服务商与模型，没有「完成」，也就没有「选了服务商还没填模型」的锁死状态。已用在路由里的模型即使目录里没有也在列表里。
- 选择器旁两个策略：「全流程单模型」（当前每个有路由的任务都走主力模型时亮起；点击把主力模型复制给其余任务；亮起时选择器一次换掉全部任务，没有路由时覆盖对话、问题匹配、编译、摘要、资料路由与读图）和「按角色分层」（选择器只换主力模型；点击按 R-PROV-24 的分层规则把轻量任务收拢到同一模型）。单模型时显示当前缓存命中率。
- 「全局默认 / 仅当前项目」的选择和缓存亲和开关、流程图的展开状态都在一次改动之后保留，不会因为点策略或删服务商而跳回全局默认。
- ③ 默认折叠成一行（写明当前是单模型还是分层）。展开后节点的设置浮在流程图上、不在它下面，所以下拉列表不会被裁掉；浮层里除了服务商、模型和家族，有「跟随主力模型」（把该任务路由到主力模型，保留它已有的家族；主力任务本身没有这个按钮）、「取消」（放弃在这里输入、尚未保存的内容，不触发保存）和「完成」。
- 失败不被吞掉：关闭或做下一项改动之前要先写入输入框里尚未保存的内容，写入抛出任何错误都显示出来并停在原处（不继续删除、不关闭）；写不进去时对话框保持打开，输入的内容留着。「读取设置」本身失败时它的错误不被先前的错误盖掉。
- 流程图节点的命中率封顶 100%（与状态栏、统计口径一致）；图幅在对话框宽度之内，不出现常驻横向滚动条，第一列与顶行的焦点环不被裁；节点底部徽章过窄时收缩而不是撑破节点。
- 主界面状态栏（缓存指示旁）有主力模型胶囊，显示「服务商 · 模型」，点开是同一个分组选择器（向上展开），选一项就切换当前工作区的主力模型，不用打开设置。写入的位置是它已经所在的位置：对话任务在本项目有自己的路由时写项目，否则写共享默认；规则同选择器（全部任务都跟随主力模型时一并换掉，否则只换对话任务）。失败时提示并重新读取已写入的内容；设置对话框关闭后胶囊重新读取，所以与设置页一致；换工作区时重新开始。

R-PROV-28。见 tests/renderer/model-capsule.test.tsx、tests/renderer/cli-settings.test.tsx、tests/renderer/settings.test.tsx、tests/renderer/model-flow.test.tsx。
