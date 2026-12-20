import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AuditOutcome, EvidenceAudit } from '../../shared/audit'
import type { LedgerEntry } from '../../shared/sources'
import { claimSections } from '../fs/claims'
import { loadConceptTree } from '../fs/concepts'
import { readClaimFiles } from '../fs/claims'
import { parseClaimFile, updateFrontmatter } from '../fs/frontmatter'
import { sha256 } from '../fs/internal-writes'
import { VersionConflict, type Writer } from '../fs/writer'
import type { Logger } from '../observability/logger'
import type { ProviderRouter } from '../providers/router'
import { ProviderError } from '../providers/types'
import { scanImpacts } from './impact'
import { auditChange, auditKey, readAudit, reuseEvidenceAudit, runEvidenceAudit, writeAudit, type AuditTarget } from './evidence'

export interface AuditServiceDeps {
  root: string
  writer: Writer
  router: () => ProviderRouter | null
  ledger: () => readonly LedgerEntry[]
  logger?: Logger
  now?: () => Date
  /** How long to wait after a change before checking what became stale. */
  debounceMs?: number
}

export type { AuditOutcome } from '../../shared/audit'

/** The text of a claim an audit looks at: what it asserts and the evidence it lists. */
export function claimAuditText(body: string): string {
  const s = claimSections(body)
  return [s.Claim, s.Evidence].filter(Boolean).join('\n\n')
}

/** R-AUD-05: one background check per quiet minute, so a compile or an edit burst does not fan out into model calls. */
export const AUDIT_DEBOUNCE_MS = 60_000
/** After a manual check, the rest of the sweep resumes soon rather than a full debounce later. */
const MANUAL_RESUME_MS = 2_000
/** A failing check is tried again after one debounce, then two, four… up to this long. */
const MAX_BACKOFF_MS = 30 * 60_000
const UNRETRYABLE_MS = 30 * 60_000
const MAX_FAILED = 200

/**
 * R-AUD-05: keeps evidence lights honest. It re-checks only what changed (by version key), never loops on its
 * own writes, drops a result whose file moved on while the model was working, and marks outdated results pending.
 */
export class AuditService {
  private chain: Promise<unknown> = Promise.resolve()
  private timer: NodeJS.Timeout | null = null
  /** The wake-up for a failed check's back-off; kept apart from `timer`, which every edit pushes back. */
  private retry: { at: number; handle: NodeJS.Timeout } | null = null
  private disposed = false
  /** Keys that failed, with when they may be tried again: a network or rate-limit error soon (backing off), anything else only on an explicit run. */
  private readonly failed = new Map<string, { until: number; tries: number }>()
  private clock = () => (this.deps.now?.() ?? new Date()).getTime()
  /** Providers or keys changed: what failed before may work now. */
  forgetFailures(): void {
    this.failed.clear()
    this.schedule()
  }

  private blocked(key: string) {
    return (this.failed.get(key)?.until ?? 0) > this.clock()
  }

  constructor(private readonly deps: AuditServiceDeps) {}

  /** R-AUD-08: manual checks waiting for their turn; the background sweep gives way to them between two entries. */
  private manualWaiting = 0

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = () => fn()
    const p = this.chain.then(run, run)
    this.chain = p.catch(() => undefined)
    return p
  }

  /** Targets with the text the audit reads. Invalid files never appear. */
  private async targets(): Promise<{ target: AuditTarget; file: string }[]> {
    const out: { target: AuditTarget; file: string }[] = []
    for (const c of (await readClaimFiles(this.deps.root)).claims) out.push({ target: { kind: 'claim', id: c.id, text: claimAuditText(c.body) }, file: c.file })
    for (const n of (await loadConceptTree(this.deps.root)).nodes) out.push({ target: { kind: 'concept', id: n.concept.id, text: n.concept.body }, file: n.concept.file })
    return out
  }

  /** The file's text, or null when it was removed (or is locked) since it was listed. */
  private async readNow(file: string): Promise<string | null> {
    try {
      return await readFile(join(this.deps.root, file), 'utf-8')
    } catch (e) {
      if (['ENOENT', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) return null
      throw e
    }
  }

  /** Sets a claim's light back to pending, based on the file as it is now; a file that is gone has no light to set. */
  private async markPending(file: string): Promise<void> {
    const text = await this.readNow(file)
    if (text !== null) await this.setClaimLight(file, 'pending', sha256(text))
  }

  private auditDeps(router: ProviderRouter) {
    return { root: this.deps.root, router, ledger: this.deps.ledger(), ...(this.deps.now ? { now: this.deps.now } : {}) }
  }

  /** Writes the light into the claim's own file, only if the file is still the one the audit was based on. */
  private async setClaimLight(file: string, light: EvidenceAudit['light'], expectedHash: string): Promise<boolean> {
    try {
      const current = await readFile(join(this.deps.root, file), 'utf-8')
      if (sha256(current) !== expectedHash) return false
      const parsed = parseClaimFile(current)
      if (parsed.ok && parsed.frontmatter.evidence_light === light) return true
      await this.deps.writer.commit([{ path: file, content: updateFrontmatter(current, { evidence_light: light }), expected: expectedHash }], { actor: 'system', reason: `evidence light ${light}` })
      return true
    } catch (e) {
      if (e instanceof VersionConflict) return false
      throw e
    }
  }

  /** Run (or skip) the audit of one claim or concept. `force` re-runs even when the stored result is current. */
  audit(id: string, force = false): Promise<AuditOutcome> {
    this.manualWaiting++
    return this.serial(async () => {
      this.manualWaiting--
      const router = this.router()
      if (!router || !router.hasRoute('evidence_auditor')) return 'unavailable'
      const entry = (await this.targets()).find((t) => t.target.id === id)
      if (!entry || this.disposed) return 'discarded'
      const outcome = await this.auditEntry(router, entry, force)
      // A manual re-check that failed leaves no lamp that still looks current on a result the claim has outgrown.
      if (outcome === 'failed' && force && entry.target.kind === 'claim') await this.markPending(entry.file)
      return outcome
    })
  }

  private async auditEntry(router: ProviderRouter, { target, file }: { target: AuditTarget; file: string }, force: boolean): Promise<AuditOutcome> {
    const deps = this.auditDeps(router)
    const startText = await this.readNow(file)
    // Deleted since it was listed: this one is gone, the sweep goes on with the others.
    if (startText === null) return 'discarded'
    const startHash = sha256(startText)
    const key = await auditKey(deps, target)
    // A damaged audit file counts as no audit: running again replaces it.
    const stored = await readAudit(this.deps.root, target.id).catch(() => null)
    if (!force && stored?.key === key) return 'unchanged'
    if (!force && this.blocked(key)) return 'failed'
    let result
    try {
      result = (!force && stored ? await reuseEvidenceAudit(deps, target, stored) : null) ?? (await runEvidenceAudit(deps, target))
    } catch (e) {
      const tries = (this.failed.get(key)?.tries ?? 0) + 1
      const retryable = e instanceof ProviderError && e.retryable
      const wait = Math.min(AUDIT_DEBOUNCE_MS * 2 ** (tries - 1), MAX_BACKOFF_MS)
      // A failure that retrying will not fix is still tried again after a while (a key may have been added meanwhile); the list stays short.
      this.failed.set(key, { until: this.clock() + (retryable ? wait : UNRETRYABLE_MS), tries })
      while (this.failed.size > MAX_FAILED) this.failed.delete(this.failed.keys().next().value!)
      if (retryable) this.scheduleRetry(wait)
      this.deps.logger?.log('error.caught', { where: 'audit.evidence', id: target.id, error: e as Error })
      return 'failed'
    }
    if (result === 'unavailable') return 'unavailable'
    // It worked: an earlier failure of this version is forgotten, so a later one starts the back-off from the beginning.
    this.failed.delete(key)
    // The file or what it cites may have moved while the model worked; such a result is out of date on arrival.
    const now = (await this.targets()).find((t) => t.target.id === target.id)
    if (this.disposed || !now || (await auditKey(deps, now.target)) !== result.key || sha256((await this.readNow(file)) ?? '') !== startHash) return 'discarded'
    if (target.kind !== 'claim') {
      await writeAudit(this.deps.writer, result)
      return 'done'
    }
    // The result and the light that comes from it are one commit: a failure or a race cannot leave a detail without its light, or a light without its detail.
    const current = await this.readNow(file)
    if (current === null || sha256(current) !== startHash) return 'discarded'
    const parsed = parseClaimFile(current)
    const changes = [auditChange(result), ...(parsed.ok && parsed.frontmatter.evidence_light === result.light ? [] : [{ path: file, content: updateFrontmatter(current, { evidence_light: result.light }), expected: startHash }])]
    try {
      await this.deps.writer.commit(changes, { actor: 'system', reason: `evidence audit ${target.id} ${result.light}` })
    } catch (e) {
      if (e instanceof VersionConflict) return 'discarded'
      throw e
    }
    return 'done'
  }

  /** Audits whatever is out of date, and sets lights whose result is outdated back to pending. Calls no model for unchanged targets. */
  checkAll(): Promise<void> {
    return this.serial(async () => {
      const router = this.router()
      if (!router) return
      for (const entry of await this.targets()) {
        if (this.disposed) return
        // R-AUD-08: someone pressed "check now" while this sweep was running — let that go first, and pick the sweep up again afterwards.
        if (this.manualWaiting > 0) return this.schedule(MANUAL_RESUME_MS)
        const { target, file } = entry
        const stored = await readAudit(this.deps.root, target.id).catch(() => null)
        // Concepts are audited in the background only once the person has audited them; claims always.
        if (target.kind === 'concept' && !stored) continue
        const key = await auditKey(this.auditDeps(router), target)
        if (stored?.key === key) continue
        if (router.hasRoute('evidence_auditor') && !this.blocked(key)) {
          const outcome = await this.auditEntry(router, entry, false)
          // The first failure: the old lamp must not go on showing as current.
          if (outcome === 'failed' && target.kind === 'claim') await this.markPending(file)
        } else if (target.kind === 'claim') {
          // Cannot re-check now: an outdated result must not keep showing as current.
          await this.markPending(file)
        }
      }
      // New material or a rewritten concept may meet a failure condition (R-AUD-07); cheap when nothing is new.
      if (!this.disposed) await scanImpacts({ root: this.deps.root, writer: this.deps.writer, router, ...(this.deps.now ? { now: this.deps.now } : {}), ...(this.deps.logger ? { logger: this.deps.logger } : {}) })
    })
  }

  /** What the interface needs: the stored audit, whether it still matches, and whether an auditor exists. */
  async status(id: string): Promise<{ audit: EvidenceAudit | null; current: boolean; configured: boolean; corrupt?: boolean }> {
    const router = this.router()
    // A stored audit that cannot be read is reported as such, so it can be replaced by running the check again.
    let corrupt = false
    const audit = await readAudit(this.deps.root, id).catch(() => {
      corrupt = true
      return null
    })
    const entry = (await this.targets()).find((t) => t.target.id === id)
    const current = !!(router && audit && entry && (await auditKey(this.auditDeps(router), entry.target)) === audit.key)
    return { audit, current, configured: !!router?.hasRoute('evidence_auditor'), ...(corrupt ? { corrupt: true } : {}) }
  }

  /** Debounced `checkAll`, called after any workspace change. Its own writes change nothing the keys depend on. */
  schedule(delay = this.deps.debounceMs ?? AUDIT_DEBOUNCE_MS, exact = false): void {
    if (this.disposed) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.checkAll().catch((e) => this.deps.logger?.log('error.caught', { where: 'audit.check', error: e as Error }))
    }, exact ? delay : Math.min(delay, this.deps.debounceMs ?? delay))
  }

  /** Back-off wake-up: the earliest due retry stands, and ordinary edits (which only move the debounce) cannot postpone it. */
  private scheduleRetry(wait: number): void {
    if (this.disposed) return
    const at = Date.now() + wait
    if (this.retry && this.retry.at <= at) return
    if (this.retry) clearTimeout(this.retry.handle)
    const handle = setTimeout(() => {
      this.retry = null
      void this.checkAll().catch((e) => this.deps.logger?.log('error.caught', { where: 'audit.check', error: e as Error }))
    }, wait)
    this.retry = { at, handle }
  }

  /** Calls made through this view stop when the service is disposed. */
  private readonly shutdown = new AbortController()
  private router(): ProviderRouter | null {
    return this.deps.router()?.withSignal(this.shutdown.signal) ?? null
  }

  dispose(): void {
    this.disposed = true
    this.shutdown.abort()
    if (this.timer) clearTimeout(this.timer)
    if (this.retry) clearTimeout(this.retry.handle)
    this.retry = null
  }
}
