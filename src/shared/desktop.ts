import { z } from 'zod'
import { CONCEPT_COVERAGES, CONCEPT_ROLES, CONCEPT_STATUSES } from './schema'
const point = z.object({ x: z.number(), y: z.number() })
export const GraphSchema = z.object({
  nodes: z.record(z.string(), point.extend({ collapsed: z.boolean().optional() })),
  viewport: point.extend({ zoom: z.number().positive() })
})
export type Graph = z.infer<typeof GraphSchema>
const fields = z.object({
  title: z.string().trim().min(1),
  parent_id: z.string(),
  status: z.enum(CONCEPT_STATUSES),
  related_raw: z.array(z.string()),
  role: z.enum(CONCEPT_ROLES).optional(),
  prereqs: z.array(z.string()).optional(),
  coverage: z.enum(CONCEPT_COVERAGES).optional(),
  locked: z.boolean().optional(),
  body: z.string()
})
export const docSchema = fields.extend({ id: z.string(), hash: z.string() })
export type Note = z.infer<typeof docSchema>
export const ChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('edit'), note: docSchema }),
  z.object({ kind: z.literal('add'), title: z.string().trim().min(1), parent: z.string(), related_raw: z.array(z.string()).max(20).optional() }),
  z.object({ kind: z.literal('remove'), id: z.string(), hash: z.string() }),
  z.object({ kind: z.literal('graph'), graph: GraphSchema })
])
export type Change = z.infer<typeof ChangeSchema>
export type Outcome = 'ok' | 'conflict' | 'cycle' | 'referenced' | 'invalid'
