import { listTimeline } from '../history/snapshots'
import type { Workspace } from '../workspace/workspace'
import { readLogs } from './logger'
import { clean, eventRefs } from './diagnostic'
import { z } from 'zod'
const Pin = z.object({
  text: z.string().trim().min(1).max(2000),
  tag: z.enum(['slow', 'wrong', 'miss', 'topic', 'lag', 'helpful']),
  at: z.string().datetime(),
  trace: z.string().nullable(),
  concept: z.string().nullable(),
  session: z.string().nullable(),
  url: z.string().nullable()
})
export async function feedback(ws: Workspace, input: unknown) {
  const pin = Pin.parse(input)
  const at = Date.parse(pin.at)
  await ws.logger.flush()
  const events = await readLogs(ws.root, false)
  const latest = (await listTimeline(ws.root)).find((s) => Date.parse(s.ts) <= at)
  const anchor = events.findLast((e) => e.event !== 'human.feedback' && Date.parse(e.ts) <= at)
  const layout = JSON.parse(JSON.stringify(ws.desktop.layout ?? null, (k, v) => (k === 'title' ? undefined : v)))
  ws.logger.log(
    'human.feedback',
    {
      text: clean(pin.text),
      tag: pin.tag,
      at: pin.at,
      anchor_trace_id: pin.trace ?? anchor?.trace_id ?? null,
      active_state: { layout, concept_id: pin.concept, session_id: pin.session, url: pin.url && clean(pin.url) },
      latest_snapshot_id: latest?.snapshot_id ?? null,
      files: latest ? [...latest.affected_files, ...latest.absent] : [],
      window_event_refs: eventRefs(events, at)
    },
    { actor: 'user' }
  )
  await ws.logger.flush()
}
