# 本地试用命令。运行 `just` 查看列表。

# 诊断包等交付件存放目录（仓库外）
trial_dir := env_var('HOME') / "Sinter-Acceptance" / "trial"

default:
    @just --list

# 安装依赖（需要 Node 26，见 .nvmrc）
setup:
    @node -e 'if (+process.versions.node.split(".")[0] < 26) { console.error("需要 Node >= 26，当前 " + process.version + "。先运行 nvm use"); process.exit(1) }'
    pnpm install --frozen-lockfile

# 试用前确认基线：lint + 类型检查 + 测试
check:
    pnpm check

# 启动应用试用。遇到问题按 ⌘⇧F 打点，结束后按 ⌘K → Report 导出诊断包
trial: setup
    ELECTRON_GET_USE_PROXY=${ELECTRON_GET_USE_PROXY:-1} pnpm dev

# 创建诊断包保存目录并打开，把导出的 .md 存到这里
reports:
    mkdir -p "{{trial_dir}}"
    open "{{trial_dir}}"
