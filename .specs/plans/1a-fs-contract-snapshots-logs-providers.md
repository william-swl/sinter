# 1A：文件系统契约、快照、日志与模型路由

> 状态：待确认

## Goal

把「本地文件夹即数据库」这块地基打牢，并让它在界面上可见、可验证：

1. 能新建或打开一个本地文件夹作为工作区，自动补齐 `.workbench/` 骨架和默认 `config.yaml`，并支持在多个工作区之间切换。
2. `concepts/*.md` 作为唯一事实来源（SSOT）被解析和校验；`INDEX.md` 由引擎自动投影；在 Obsidian / Zed 中外部修改后，界面和 `INDEX.md` 自动刷新，内部写盘不会触发回环。
3. 所有写盘都先打快照：`.workbench/history/` 时间轴记录变更前的文件，任意快照都能回退，回退本身也可再撤销。
4. 结构化 JSONL 日志：`trace_id` 贯穿调用链，落盘前脱敏，按天轮转，按 7 天 / 200 MB 清理。
5. `ProviderRouter`：CLI / 本地网关 / API Key 三种适配器统一在 `ModelProvider` 接口下，带并发上限、重试和熔断；左栏底部实时显示各 Provider 健康状态。

**完成标志**：打开一个空文件夹 → 自动生成骨架 → 在外部编辑器里新建、修改概念文件，左栏树和 `INDEX.md` 立即更新 → 调用回退接口能恢复到任意快照 → 左栏显示 Provider 健康状态 → 当天日志文件里能看到带 `trace_id` 且已脱敏的事件。

## 不在本计划内

- 文档摄入、问题队列、对话与编译队列（1B）。
- 快照时间轴弹窗与 Diff 界面、概念编辑器、脑图、内置浏览器（1C）。1A 只提供回退的 IPC 接口和测试。
- 真正调用模型的业务流程（1B 才接入）。1A 只做路由、适配器、健康检查和熔断本身。

## 关键设计决定

| 主题 | 决定 | 理由 |
| :--- | :--- | :--- |
| Frontmatter 解析 | `yaml` 库自行切分 `---` 块，`zod` 校验 | 不引入 gray-matter（已多年未维护）；zod 同时给出 TS 类型 |
| 原子写 | `write-file-atomic` | 成熟库，避免写一半崩溃导致文件损坏 |
| 文件监听 | `chokidar` v5（以安装时已过 pnpm 等待期的版本为准） | roadmap 既定 |
| ID | `ulid`（`snap_` / `tr_` / `sess_` 前缀） | 按时间有序，便于时间轴排序 |
| 渲染层状态 | `zustand` + IPC 事件推送 | 后续 1B/1C 状态会快速增多，zustand 是最轻的成熟方案 |
| 并发控制 | `p-limit` | 成熟库，不手写信号量 |
| 模型 SDK | `@anthropic-ai/sdk`、`openai`（同时用于 OpenAI 兼容网关） | 官方 SDK，自带 SSE 解析与 usage 字段 |
| API Key 存储 | 优先读环境变量；需持久化时用 Electron `safeStorage`（macOS Keychain 加密）存在 userData | 不引入已废弃的 keytar |
| 业务规则文档 | `docs/logic/*.md`，每条规则带编号（如 `R-FS-03`），测试名以编号开头 | 满足 AGENTS.md「文档与测试双向追溯」；用一个测试自动校验两边编号一致 |

## Scope（涉及文件）

```text
新增
├── docs/logic/README.md               # 规则编号约定、追溯方式
├── docs/logic/filesystem.md           # R-FS-*：目录骨架、Frontmatter 校验、INDEX 投影、监听防回环、单实例锁
├── docs/logic/snapshots.md            # R-SNAP-*：打快照、回退、回退可撤销、不存在文件的处理
├── docs/logic/observability.md        # R-OBS-*：事件结构、trace_id、脱敏、轮转与清理
├── docs/logic/providers.md            # R-PROV-*：路由、重试、并发、熔断（连续失败 / Token 预算）
├── src/shared/schema.ts               # zod：ConceptFrontmatter、Config、TimelineEntry、LogEvent
├── src/shared/ipc.ts                  # 扩充：workspace / tree / providers / history 通道与事件
├── src/main/workspace/manager.ts      # 最近工作区列表、新建 / 打开 / 切换、骨架初始化、单实例锁
├── src/main/workspace/config.ts       # config.yaml 读取、默认模板、校验错误上报
├── src/main/fs/frontmatter.ts         # Markdown ↔ { frontmatter, body }
├── src/main/fs/concepts.ts            # 读取并校验 concepts/，生成概念树；无效文件单独列出，不中断
├── src/main/fs/index-projection.ts    # 由概念树确定性渲染 INDEX.md
├── src/main/fs/writer.ts              # 唯一写盘入口：快照 → 登记 internalWriteHashes → 原子写
├── src/main/fs/watcher.ts             # chokidar 监听 concepts/ raw/ sessions/，过滤自写入，防抖推送
├── src/main/history/snapshots.ts      # createSnapshot / listTimeline / restore
├── src/main/observability/logger.ts   # JSONL 落盘、AsyncLocalStorage 透传 trace_id、轮转清理
├── src/main/observability/sanitizer.ts# 递归脱敏（键名 + 密钥形态的值）
├── src/main/providers/types.ts        # ModelProvider / ModelRequest / ModelUsageMetrics（roadmap §5）
├── src/main/providers/login-shell-env.ts # 探测 login shell PATH（解决 GUI 应用丢失 Homebrew/nvm PATH）
├── src/main/providers/cli.ts          # claude / codex CLI 子进程流式适配器
├── src/main/providers/gateway.ts      # 本地 OpenAI / Anthropic 兼容网关适配器
├── src/main/providers/api-key.ts      # 官方 API Key 适配器
├── src/main/providers/router.ts       # 路由表、p-limit 并发、指数退避重试、熔断、llm.call 埋点
├── src/renderer/store/workspace.ts    # zustand：当前工作区、概念树、Provider 健康状态
├── src/renderer/shell/WorkspaceMenu.tsx   # 顶栏工作区切换（原型 workspace-menu）
├── src/renderer/shell/LeftPane.tsx        # 改：INDEX.md / concepts / raw / sessions 树 + Provider 状态
├── src/renderer/shell/StatusBar.tsx       # 改：工作区路径、最近 trace_id
├── src/renderer/shell/EmptyWorkspace.tsx  # 无工作区时的首次启动状态（需先补原型）
├── tests/fixtures/                    # 示例工作区、伪 CLI 脚本、SSE 回放
└── tests/node/**                      # 对应各模块的单测 + 追溯一致性测试

修改
├── .specs/prototype/...html           # 第 0 步补原型
├── src/main/index.ts / src/preload/index.ts
├── src/renderer/i18n/locales/{en,zh}.json
└── package.json / pnpm-lock.yaml
```

## 分步检查单

### 0. 补原型（完成后暂停，等待确认）
- [x] 首次启动 / 无工作区状态：「新建工作区」「打开文件夹」与最近工作区列表。
- [x] 工作区菜单增加「打开文件夹…」「新建工作区…」两项。
- [x] 左栏树中无效概念文件的标记（Frontmatter 校验失败，悬停显示原因）。
- [x] Provider 状态的异常态（红点 + 原因提示）与熔断态。
- [x] 中英文、深浅主题各覆盖一遍；原型顶部标注「待确认」。

### 1. 规则文档骨架与追溯测试
- [ ] `docs/logic/README.md` 约定：规则编号 `R-<域>-<序号>`；每条写明规则、假设、示例；测试名以 `[R-xx-nn]` 开头。
- [ ] 追溯测试：文档中出现的每个规则编号都至少有一个测试；测试引用的编号都在文档中存在。

### 2. Schema 与工作区
- [ ] `schema.ts`：概念 Frontmatter（`id`、`title`、`parent_id`、`status` ∈ 四种状态、`related_raw`、`updated_at`）、`config.yaml`、`timeline.jsonl`、日志事件。
- [ ] 新建工作区：生成 roadmap §2.1 的目录骨架、默认 `config.yaml`（沿用 roadmap §2.3 示例）、空 `INDEX.md`。
- [ ] 打开已有文件夹：缺什么补什么，绝不覆盖已有文件。
- [ ] 单实例锁：`.workbench/lock` 记录 pid；同一工作区被第二个实例打开时拒绝；锁对应的进程已不存在时视为过期锁并接管。
- [ ] 最近工作区列表持久化在 userData；切换工作区时停止旧监听、加载新工作区。
- [ ] 测试：骨架生成、补齐不覆盖、锁冲突与过期锁接管、配置校验错误信息。

### 3. SSOT 读取与 INDEX 投影
- [ ] Frontmatter 解析与回写保持字段顺序和正文不变（往返测试）。
- [ ] 概念树：按 `parent_id` 组织；`parent_id` 指向不存在的节点、出现环、`id` 重复时，作为错误列出，不让整棵树失败。
- [ ] `INDEX.md` 投影：同级按 `title` 排序，带状态标签；对同一输入输出完全一致（快照测试）。
- [ ] 测试：已知输入 → 期望的 `INDEX.md` 全文。

### 4. 写盘入口、快照与回退
- [ ] `writer.ts` 是唯一写盘入口：先对受影响的文件打快照，再登记内容哈希到 `internalWriteHashes`，最后原子写。
- [ ] 快照记录变更前文件的完整副本；写之前不存在的文件记为 `absent`，回退时删除。
- [ ] `restore(id)`：先对当前状态打一个快照（`reason: rollback`），再恢复，因此回退也能撤销。
- [ ] IPC：`history:list`、`history:restore`（界面在 1C）。
- [ ] 测试：新增 / 修改 / 删除三类变更都能回退到位；连续回退后再撤销；并发写同一文件时按调用顺序串行执行。

### 5. 文件监听与防回环
- [ ] chokidar 监听 `concepts/`、`raw/`、`sessions/`；变更防抖后，重建概念树、重新投影 `INDEX.md`，并推送 `workspace:changed` 事件。
- [ ] 内部写入的文件，如果磁盘内容哈希与登记值相同，直接放行，不触发刷新；外部改动（哈希不同）照常刷新。
- [ ] 测试（真实临时目录）：外部修改触发刷新；内部写入不触发；内部写入后紧接着的外部修改仍会触发。

### 6. 日志与脱敏
- [ ] 事件结构按 roadmap §6.1；用 AsyncLocalStorage 透传 `trace_id`，跨 async 调用不丢。
- [ ] 脱敏：按键名（`authorization`、`cookie`、`x-api-key`、`api_key`、含 `token` / `secret` 的键）和值的形态（`sk-…` 等密钥格式）递归替换为 `[REDACTED]`。
- [ ] 按天写入 `.workbench/logs/YYYY-MM-DD.jsonl`；启动时和换天时清理超过 7 天的文件，总量超过 200 MB 时从最旧的开始删。
- [ ] 渲染进程通过 IPC 上报 `ui.action`。
- [ ] 测试：脱敏覆盖嵌套对象和数组；trace_id 跨 await 保持；用固定时钟验证轮转与清理。

### 7. 模型路由
- [ ] `login-shell-env.ts`：用 `$SHELL -ilc` 取 PATH 并缓存；超时或失败时回退到 `process.env.PATH`。
- [ ] CLI 适配器：`spawn` 无头流式 JSON 模式（具体参数以本机 `claude --help` / `codex --help` 为准，并录制成 fixture）；解析增量文本和 usage；支持 AbortSignal 中止进程。
- [ ] 网关适配器：按 `protocol` 选 `openai` 或 `@anthropic-ai/sdk`，设置 `baseURL`；解析 TTFT、usage 和 Prompt Cache 命中 / 写入。
- [ ] API Key 适配器：读环境变量；需要持久化时通过 `safeStorage` 加密存储。
- [ ] Router：按 `routing.<taskType>` 选 Provider；`p-limit(max_concurrency)`；指数退避重试 `max_retries` 次；连续失败达 `consecutive_failures`，或 10 分钟滑动窗口内 Token 超过 `max_tokens_per_10min` 时熔断，暂停后台任务，记录 `circuit.tripped` 并通知界面。手动恢复后清零。
- [ ] 每次调用记录 `llm.call`（路由、TTFT、耗时、Token、缓存统计、脱敏后的输入输出）。
- [ ] `healthCheck`：CLI 检查命令可执行，网关请求 `/models`，API Key 检查密钥存在；结果推送给界面。
- [ ] 测试（不联网）：伪 CLI 脚本回放流式输出；本地 HTTP 服务回放 SSE；重试次数、并发上限、两种熔断条件与恢复都用确定的伪 Provider 验证。

### 8. 界面接入（按第 0 步确认的原型）
- [ ] 顶栏工作区菜单：最近列表、切换、打开文件夹、新建工作区（原生对话框）。
- [ ] 无工作区时显示首次启动状态。
- [ ] 左栏：`INDEX.md`、`concepts/`（树形，带状态图标与 id）、`raw/`、`sessions/` 四组；无效文件带标记；底部 Provider 健康状态。
- [ ] 状态栏：工作区路径、最近一次 `trace_id`。
- [ ] 新文案中英 key 同步；深浅主题与窄屏检查。
- [ ] 测试：菜单切换工作区、树随 `workspace:changed` 刷新、无效文件标记、Provider 异常态显示。

### 9. 收尾
- [ ] `pnpm check`、`pnpm build` 通过；用真实 Electron 走一遍「完成标志」流程并截图。
- [ ] 关键结论同步到 roadmap，勾选「v0.1 阶段 1A」；删除本计划文件。
