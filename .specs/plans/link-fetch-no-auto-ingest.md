# 原链抓取不自动摄入、单次有上限

## Goal
抓取原链得到的文件只存入 `raw/`，不自动摄入（不消耗摘要与 Kickoff 的模型额度，不污染概念与问题），由用户在文件列表手动摄入；单次抓取最多 20 项，防止一次勾选全部参考文献。

## Scope
- `src/main/services.ts`：`saveRaw` 不再调用 `engine.ingest`。
- `src/shared/sources.ts`、`src/main/sources/service.ts`：单次上限常量与服务端校验。
- `src/renderer/source/LinksView.tsx`、`i18n/locales/{en,zh}.json`：已选达上限后其余复选框禁用；说明文案。
- `docs/logic/sources.md`、`docs/logic/ingest.md`、测试。
- 不做：子目录、预览入库（见对话，另议）。

## Steps
- [ ] 复现用例：抓取成功后摄入队列无该文件；超过 20 项被拒
- [ ] 去掉自动摄入；加上限
- [ ] 界面禁用与文案（中英同步，沿用现有原型布局，无新增控件）
- [ ] 文档同步；`pnpm check`、build、e2e
- [ ] roadmap 记一行并删除本计划
