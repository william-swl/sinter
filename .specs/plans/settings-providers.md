# 设置入口：AI Provider 与 API Key

状态：待确认（原型 `.specs/prototype/settings-providers.html` 与下面的口径待确认，确认前不写代码）

## Goal
在应用内设置 Provider、API Key 和任务路由，不再手写 `config.yaml` 和环境变量；Key 同时兼容 Anthropic 与 OpenAI 两种格式；Key 绝不进入项目文件夹或 git 仓库。

## 口径
- **入口**：⌘, 和 ⌘K 里的「设置」，弹出设置对话框，首页签「AI Provider」。
- **Key 存放**：全局（所有项目共用），存于 `userData/keys.json`，值用 Electron `safeStorage`（macOS 钥匙串）加密；`safeStorage` 不可用时拒绝保存并提示，不退回明文。Key 只在主进程内使用，渲染层只看到「已保存，末 4 位」，不能读回全文。
- **Provider 与路由**：仍在项目的 `.workbench/config.yaml`（每个项目可不同）。设置界面通过 Writer 改写该文件；`api_key` 类型的 Provider 增加按 Provider id 取全局 Key 的方式，保留 `api_key_env` 作为备选（环境变量优先于已保存的 Key，沿用 R-PROV-10 的合并环境）。
- **两种格式**：每个 Provider 选「API 格式」：Anthropic（Messages）或 OpenAI 兼容（Chat Completions），可填自定义接口地址；输入 `sk-ant-` 开头的 Key 时自动把格式设为 Anthropic，其余默认 OpenAI 兼容，用户可改。Key 的校验是「测试连接」：调用模型列表接口，显示数量或具体错误（R-PROV-03 的分类）。
- **脱敏**：Key 已被 R-OBS-04 的 `sk-` 模式脱敏；新增存取的日志只记 Provider id，不记 Key。

## Scope（涉及文件）
- 新增 `src/main/providers/keystore.ts`（加密存取）、`src/main/providers/settings.ts`（读写 config.yaml 的 providers/routing、测试连接）。
- `src/shared/schema.ts`、`src/main/providers/factory.ts`：`api_key` Provider 取 Key 的来源。
- `src/shared/ipc.ts`、`src/main/ipc.ts`、`src/preload/index.ts`：`settings.get/save/remove/test`。
- `src/renderer/settings/`（对话框、Provider 卡片、路由表）、`overlays/Actions.tsx`（⌘K 项）、`App.tsx`（⌘,）、`i18n/locales/{en,zh}.json`。
- `docs/logic/providers.md`（新增 R-PROV-17/18）、`docs/logic/filesystem.md`、测试、`.specs/roadmap.md`。

## Steps
- [ ] 确认原型与口径
- [ ] 复现用例：Key 加密落盘且密文不含明文；渲染层读不到全文；`safeStorage` 不可用时拒绝；config.yaml 里不出现 Key
- [ ] keystore 与 factory 取 Key
- [ ] settings 读写（Writer、快照、校验错误回显）与测试连接
- [ ] IPC 与对话框（深浅、中英文、键盘可达、窄屏）
- [ ] 文档同步；`pnpm check`、build、e2e
- [ ] roadmap 记一行并删除本计划
