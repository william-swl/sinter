import { z } from 'zod'
import type { QueueItem } from '../../shared/schema'
import type { ProviderRouter } from '../providers/router'
import { invokeJson } from './structured'

const ResolveSchema = z.object({ results: z.array(z.object({ id: z.string(), confidence: z.number().min(0).max(1), draft_answer: z.string() })) })

export type ResolveHit = z.infer<typeof ResolveSchema>['results'][number]

/** Questions the resolver looks at (R-Q-04 / R-Q-05). */
export function resolvable(items: QueueItem[]): QueueItem[] {
  return items.filter((i) => !i.archived && (i.status === 'open' || i.status === 'exploring'))
}

/** R-Q-05: which open questions this turn answered, above the confidence threshold. */
export async function findResolved(router: ProviderRouter, turn: { question: string; answer: string }, items: QueueItem[], threshold: number): Promise<ResolveHit[]> {
  const candidates = resolvable(items)
  if (!candidates.length) return []
  const list = candidates.map((i) => `- id=${i.id}: ${i.question}`).join('\n')
  const out = await invokeJson(
    router,
    'queue_resolver',
    {
      systemPrompt:
        'Decide which open questions are answered by the latest exchange. For each answered question give a confidence between 0 and 1 and a concise draft answer in the language of the question. Return {"results":[{"id","confidence","draft_answer"}]}; omit unanswered questions.',
      messages: [{ role: 'user', content: `Open questions:\n${list}\n\nLatest exchange\nLearner: ${turn.question}\nTutor: ${turn.answer}` }]
    },
    ResolveSchema
  )
  const ids = new Set(candidates.map((i) => i.id))
  return out.results.filter((r) => ids.has(r.id) && r.confidence >= threshold)
}
