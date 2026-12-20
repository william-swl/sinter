import { z } from 'zod'
import { parseChallenges } from '../../shared/challenges'
import { claimSections } from '../../shared/claim-text'
import type { LedgerEntry } from '../../shared/sources'
import { readImpacts } from '../audit/impact'
import { readAudit } from '../audit/evidence'
import { readClaimFiles, type Claim } from '../fs/claims'
import { loadConceptTree } from '../fs/concepts'
import { sha256 } from '../fs/internal-writes'
import { listMetas } from '../ingest/cache'
import { CITATION_ANCHOR as ANCHOR } from '../../shared/citations'
import { readSourcePassage, resolveCitations } from '../ingest/citations'
import { readJudgements, resolveSource } from '../sources/judgements'

export const BriefRequestSchema = z.object({ concepts: z.array(z.string().max(80)).max(100), claims: z.array(z.string().max(80)).max(100), zh: z.boolean().default(false) }).strict()
export type BriefRequest = z.input<typeof BriefRequestSchema>
export interface Brief {
  title: string
  markdown: string
  /** Hash of the markdown; export refuses a hash the preview did not show. */
  hash: string
  /** How many places are marked unverified or need checking. */
  flagged: number
}

const L = {
  en: {
    docTitle: (n: number, m: number) => `Research brief: ${m} claim(s), ${n} concept(s)`,
    background: 'Background',
    stakes: 'Stakes and scope',
    core: 'Core claims',
    evidence: 'Evidence',
    limits: 'Limits and failure conditions',
    disputes: 'Disputes and items to verify',
    sources: 'Sources',
    none: '_Nothing selected._',
    notRecorded: '_Not recorded._',
    statusLine: (s: string) => `Status (set by you): ${s}`,
    lights: (e: string, r: string) => `Evidence check: ${e} · Rigor check: ${r}`,
    status: { hypothesis: 'hypothesis', contested: 'contested', supported_conditional: 'supported (conditions apply)', falsified: 'falsified' } as Record<string, string>,
    light: { pending: 'pending', green: 'green', yellow: 'yellow', red: 'red', untested: 'untested', challenged: 'challenged', verified: 'verified' } as Record<string, string>,
    scope: 'Scope',
    conceptStatus: { blind_spot: 'blind spot', exploring: 'exploring', mastered: 'mastered', needs_review: 'needs review' } as Record<string, string>,
    doubt: { data_missing: 'data missing', conflict_of_interest: 'conflict of interest', hint_only: 'for inspiration only' } as Record<string, string>,
    outOfDomain: 'out of domain',
    noEvidence: '_No evidence recorded._',
    noCondition: '_No failure condition recorded._',
    unverifiedMissing: '[unverified: source missing]',
    unverifiedChanged: '[unverified: source changed]',
    openChallenges: 'Open challenges',
    impact: 'Unacknowledged impact alerts',
    impactUnreadable: 'the impact record could not be read',
    auditUnreadable: 'the evidence audit file could not be read',
    auditStale: 'risk details are from an earlier check; run the check again',
    foot: 'Statuses are rulings you set. This brief does not decide whether the claims are true; sources shown are those recorded in the project.',
    tier: { primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', synthetic_research: 'AI report', synthetic_dialogue: 'AI chat' } as Record<string, string>,
    undecided: 'source not yet judged',
    risk: {
      contradicted: 'a passage contradicts it or it overstates the source',
      fabricated_anchor: 'a citation points to a source that does not exist',
      unsupported: 'some statements are not fully supported',
      stale_source: 'a cited source changed',
      doubtful_source: 'a cited source is undecided, out of domain or doubted',
      single_chain: 'only one non-primary source chain',
      synthetic_only: 'only AI reports or chats cited',
      no_primary: 'no primary source behind a supporting citation',
      uncited: 'a statement has no citation'
    } as Record<string, string>,
    page: (n: number) => `p.${n}`,
    uncheckedClaim: 'evidence not yet checked'
  },
  zh: {
    docTitle: (n: number, m: number) => `研究简报：${m} 条论断，${n} 个概念`,
    background: '背景',
    stakes: '利害关系与适用范围',
    core: '核心论点',
    evidence: '证据',
    limits: '限制与失效条件',
    disputes: '争议与待核实项',
    sources: '来源',
    none: '_未选择内容。_',
    notRecorded: '_未记录。_',
    statusLine: (s: string) => `状态（由你设定）：${s}`,
    lights: (e: string, r: string) => `证据检查：${e} · 抗压检查：${r}`,
    status: { hypothesis: '假说', contested: '有争议', supported_conditional: '有条件成立', falsified: '已证伪' } as Record<string, string>,
    light: { pending: '待审', green: '绿', yellow: '黄', red: '红', untested: '未测', challenged: '有待处置', verified: '已完成' } as Record<string, string>,
    scope: '适用范围',
    conceptStatus: { blind_spot: '盲区', exploring: '探索中', mastered: '已掌握', needs_review: '待复习' } as Record<string, string>,
    doubt: { data_missing: '缺数据', conflict_of_interest: '利益冲突', hint_only: '仅作启发' } as Record<string, string>,
    outOfDomain: '跨领域',
    noEvidence: '_未记录证据。_',
    noCondition: '_未记录失效条件。_',
    unverifiedMissing: '[未核实：来源缺失]',
    unverifiedChanged: '[未核实：来源已变化]',
    openChallenges: '待处置的质询',
    impact: '未处理的冲击提示',
    impactUnreadable: '冲击记录无法读取',
    auditUnreadable: '证据审计文件无法读取',
    auditStale: '风险详情来自旧版检查,请重新检查',
    foot: '状态是你设定的裁决。本简报不判断论断是否为真；所列来源均为项目中已记录的来源。',
    tier: { primary: '一手', secondary: '二手', tertiary: '三手', synthetic_research: 'AI 报告', synthetic_dialogue: 'AI 对话' } as Record<string, string>,
    undecided: '来源尚未判定',
    risk: {
      contradicted: '有原文与之矛盾，或夸大了来源',
      fabricated_anchor: '有引用指向不存在的来源',
      unsupported: '有陈述未获充分支持',
      stale_source: '被引来源已变化',
      doubtful_source: '被引来源待核验、跨领域或存疑',
      single_chain: '只有一条非一手的来源链',
      synthetic_only: '只引用了 AI 报告或对话',
      no_primary: '支持性引用背后没有一手来源',
      uncited: '有陈述没有引用'
    } as Record<string, string>,
    page: (n: number) => `第 ${n} 页`,
    uncheckedClaim: '证据尚未检查'
  }
}

const firstParagraph = (body: string) => body.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('#'))?.replace(/\s+/g, ' ').slice(0, 600) ?? ''
const sentence = (text: string) => (/^(.+?[.!?。！？])(\s|$)/s.exec(text.trim())?.[1] ?? text.trim()).replace(/\s+/g, ' ')

/**
 * R-BRIEF-01: a Markdown research brief of the chosen concepts and claims, built only from what the project holds:
 * no model, no new citations. A citation that cannot be located says so instead of being filled in.
 */
/** The line a claim's scope is written on, in either language. */
/** The scope line itself (it must start a line), to cut it off the statement; the lines around it keep their own breaks. */
const SCOPE_TAIL = /^[ \t]*(?:Scope|适用范围|范围)[:：].*(?:\n|$)/m
const SCOPE_LINE = /^(?:Scope|适用范围|范围)[:：]\s*(.+)$/m

export async function buildBrief(deps: { root: string; ledger: readonly LedgerEntry[]; auditCurrent?: (id: string) => Promise<boolean> }, request: unknown): Promise<Brief> {
  const req = BriefRequestSchema.parse(request)
  const l = req.zh ? L.zh : L.en
  const concepts = (await loadConceptTree(deps.root)).nodes.map((n) => n.concept).filter((c) => req.concepts.includes(c.id))
  const claims = (await readClaimFiles(deps.root)).claims.filter((c) => req.claims.includes(c.id))
  const metas = await listMetas(deps.root)
  const judgements = (await readJudgements(deps.root)).items
  let flagged = 0
  const sourceRows = new Map<string, string>()

  const describeSource = (file: string) => {
    const meta = metas.find((m) => m.source === file || m.aliases.includes(file))
    const resolved = resolveSource({ judgement: meta ? (judgements[meta.id] ?? null) : null, ledger: deps.ledger, identities: [meta?.title ?? '', file] })
    const tier = resolved.tier ? l.tier[resolved.tier]! : l.undecided
    const where = resolved.judgement?.origin_url ?? file
    if (!sourceRows.has(file)) {
      const extras = [...resolved.doubts.map((d) => l.doubt[d] ?? d.replace(/_/g, ' ')), ...(resolved.out_of_domain ? [l.outOfDomain] : [])]
      sourceRows.set(file, `- ${file} · ${tier} · ${where}${extras.length ? ` · ${extras.join(', ')}` : ''}`)
    }
    return { tier, where }
  }

  /** One evidence line with every anchor turned into a readable location, or flagged. */
  const renderEvidence = async (line: string, statuses: Map<string, string>) => {
    // Each anchor's text is worked out first and all of them are put in at once, so what one adds (a path, a page) is never taken for an anchor of its own.
    const replacements = new Map<string, string>()
    for (const anchor of new Set(line.match(ANCHOR) ?? [])) {
      const status = statuses.get(anchor) ?? 'source_missing'
      if (status !== 'valid') {
        flagged++
        replacements.set(anchor, `${anchor} ${status === 'source_missing' || status === 'chunk_missing' ? l.unverifiedMissing : l.unverifiedChanged}`)
        continue
      }
      const m = /^\[\^(.+?)#(\S+)\]$/.exec(anchor)!
      // One passage that cannot be read now is reported as unverified; the rest of the brief is still built.
      const passage = await readSourcePassage(deps.root, m[1]!, m[2]!).catch(() => null)
      if (!passage) {
        flagged++
        replacements.set(anchor, `${anchor} ${l.unverifiedMissing}`)
        continue
      }
      const place = passage.page !== null ? l.page(passage.page) : (passage.range ?? passage.sectionTitle)
      const { tier, where } = describeSource(m[1]!)
      replacements.set(anchor, `${anchor} (${[m[1], place, tier, where !== m[1] ? where : ''].filter(Boolean).join(' · ')})`)
    }
    return line.replace(ANCHOR, (anchor) => replacements.get(anchor) ?? anchor)
  }

  const background = concepts.length ? concepts.map((c) => `- **${c.title}** (${l.conceptStatus[c.status] ?? c.status}) — ${firstParagraph(c.body) || l.notRecorded}`).join('\n') : l.none
  const stakes = claims.length
    ? claims.map((c) => `- **${c.title}** — ${SCOPE_LINE.exec(claimSections(c.body).Claim)?.[1]?.trim() ?? l.notRecorded}`).join('\n')
    : l.none

  const core: string[] = []
  const evidence: string[] = []
  const limits: string[] = []
  const disputes: string[] = []
  for (const c of claims as Claim[]) {
    const s = claimSections(c.body)
    const statement = s.Claim.replace(SCOPE_TAIL, '').trim()
    core.push(`- **${c.title}**: ${statement}\n  - ${l.statusLine(l.status[c.status] ?? c.status)}\n  - ${l.lights(l.light[c.evidence_light]!, l.light[c.rigor_light]!)}`)

    const resolved = await resolveCitations(deps.root, s.Evidence)
    const statuses = new Map(resolved.map((r) => [r.raw, r.status]))
    const lines = s.Evidence.split('\n').filter((x) => x.trim())
    const rendered = await Promise.all(lines.map((x) => renderEvidence(x, statuses)))
    evidence.push(`### ${c.title}\n\n${rendered.length ? rendered.join('\n') : l.noEvidence}`)

    const conditions = s['Failure conditions'].split('\n').filter((x) => x.trim())
    limits.push(`### ${c.title}\n\n${conditions.length ? conditions.join('\n') : l.noCondition}`)

    if (c.status === 'contested' || c.status === 'falsified') {
      disputes.push(`- **${c.title}**: ${l.statusLine(l.status[c.status]!)}`)
      flagged++
    }
    if (c.evidence_light === 'pending') {
      disputes.push(`- **${c.title}**: ${l.uncheckedClaim}`)
      flagged++
    }
    else if (c.evidence_light !== 'green') {
      let unreadable = false
      const audit = await readAudit(deps.root, c.id).catch(() => {
        unreadable = true
        return null
      })
      // Risks written by a check the claim has outgrown are shown as such, not as the claim's present state.
      const stale = !unreadable && audit !== null && deps.auditCurrent !== undefined && !(await deps.auditCurrent(c.id).catch(() => true))
      const reasons = unreadable ? [l.auditUnreadable] : [...(audit?.risks ?? []).map((r) => l.risk[r] ?? r), ...(stale ? [l.auditStale] : [])]
      disputes.push(`- **${c.title}**: ${l.lights(l.light[c.evidence_light]!, l.light[c.rigor_light]!)}${reasons.length ? ` — ${reasons.join('; ')}` : ''}`)
      flagged++
    }
    const open = parseChallenges(s['Pending challenges']).filter((x) => x.state === 'open')
    if (open.length) {
      disputes.push(`- **${c.title}**: ${l.openChallenges}\n${open.map((x) => `  - ${x.text}`).join('\n')}`)
      flagged++
    }
    const read = await readImpacts(deps.root, c.id).then((r) => r, () => null)
    if (!read) {
      disputes.push(`- **${c.title}**: ${l.impactUnreadable}`)
      flagged++
    }
    const impacts = (read ?? []).filter((r) => !r.acknowledged)
    if (impacts.length) {
      flagged += impacts.length
      disputes.push(`- **${c.title}**: ${l.impact}\n${impacts.map((r) => `  - ${r.condition} → ${r.anchor}`).join('\n')}`)
    }
  }
  for (const c of concepts) for (const f of c.related_raw) describeSource(f)

  const title = claims.length === 1 && concepts.length === 0 ? sentence(claimSections(claims[0]!.body).Claim.replace(SCOPE_TAIL, '')) || claims[0]!.title : l.docTitle(concepts.length, claims.length)
  const section = (name: string, body: string) => `## ${name}\n\n${body}`
  const markdown =
    [
      `# ${title}`,
      section(l.background, background),
      section(l.stakes, stakes),
      section(l.core, core.length ? core.join('\n') : l.none),
      section(l.evidence, evidence.length ? evidence.join('\n\n') : l.none),
      section(l.limits, limits.length ? limits.join('\n\n') : l.none),
      section(l.disputes, disputes.length ? disputes.join('\n') : l.notRecorded),
      section(l.sources, sourceRows.size ? [...sourceRows.values()].sort().join('\n') : l.notRecorded),
      `---\n\n${l.foot}`
    ].join('\n\n') + '\n'
  return { title, markdown, hash: sha256(markdown).slice(0, 16), flagged }
}
