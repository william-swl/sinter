# Sinter

A local, state-driven AI learning workbench for macOS. Ask questions from your documents, explore each in an isolated session, and turn confirmed answers into concepts. When a decision matters, promote a conclusion to a **claim**, check its sources, test it against its failure conditions, and export a research brief.

> Status: pre-release (`0.0.1`). Stages A–C of v0.1.x are implemented and verified **offline** (fake models, fake network, generated fixtures). Real Office files, real vision transcription, real heterogeneous-model audits and real website fetching have not been verified. See `.specs/roadmap.md` for exactly what is and is not done.

一个面向 macOS 的本地 AI 学习工作台：从资料中提问、在隔离会话里探索、把确认的答案沉淀为概念；需要做判断时再升格为论断，核查来源、检验失效条件并导出研究简报。项目文档以中文为主。

## What it does

- **Ingest** PDF, DOCX, XLSX, PPTX, HTML and Markdown. Every answer cites a stable anchor such as `[^raw/paper.pdf#p12_chunk3]` that opens the exact passage.
- **Learn** with an isolated chat per question, a question queue, and concepts stored as plain Markdown files with snapshots and rollback.
- **Judge** with claims, a source ledger, an evidence light and a rigor light computed by local rules, impact alerts, and a Markdown research brief. A person, never a model, decides a claim's status.
- **Stay local**: your project is a folder of Markdown, YAML and JSON. Nothing is sent anywhere except the model providers you configure.

## Requirements

- macOS, Node 26 (`.nvmrc`), pnpm 11
- Optional: LibreOffice, used to render PPTX slides that contain diagrams or pictures
- A model route (Claude/Codex CLI, a gateway or an API key) for anything that needs a model; the app opens and reads without one

## Develop

```sh
pnpm install
pnpm dev            # run the app
pnpm check          # lint + typecheck + unit/renderer tests
pnpm build          # production build into out/
pnpm test:e2e       # offline Electron regression
```

Behind a proxy, set `ELECTRON_GET_USE_PROXY=1` so Electron can download its binary on first run.

## Repository map

| Path | What is there |
|---|---|
| `src/main` | Main process: workspace, file writer and snapshots, ingest, learning engine, providers, sources, audit, brief |
| `src/preload`, `src/shared` | The `window.sinter` bridge and the IPC contract shared by both sides |
| `src/renderer` | React UI (English and Chinese, light and dark) |
| `tests/node`, `tests/renderer`, `tests/e2e` | Tests by runtime; fixtures are generated in code, no external files or network |
| `docs/logic` | Every business rule, numbered `R-<domain>-<nn>`, with examples |
| `.specs` | Roadmap, development plan and the UI prototype that is the visual source of truth |
| `AGENTS.md` | Working rules for contributors and AI tools |

Each rule in `docs/logic` has tests whose names start with the same id, for example `[R-ING-14]`, and `tests/node/traceability.test.ts` fails if the two drift apart.

## Diagnosing a problem (for people and AI tools)

1. Read `AGENTS.md`, then the rule in `docs/logic` for the area you suspect. The rule id appears in test names and in code comments.
2. Reproduce with `pnpm check`; a failing test name tells you the rule.
3. For a bug in the running app, export the diagnostic bundle: press `⌘K` → **Report**. It contains structured events and timings with credentials and API keys redacted. **Read it before you share it**: it can still contain titles of your documents and questions.
4. Do not paste your project folder, `raw/` files or model prompts into a public issue.

## License

Sinter is licensed under the **GNU General Public License v3.0** (`GPL-3.0-only`). See [`LICENSE`](LICENSE).

Third-party packages keep their own licenses. `jszip` is dual-licensed (MIT or GPL-3.0-or-later) and is used here under the MIT terms.
