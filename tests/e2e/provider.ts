import type { Config } from '../../src/shared/schema'
import type { ModelProvider, ModelRequest } from '../../src/main/providers/types'
function result(req: ModelRequest) {
  const content = String(req.messages.at(-1)?.content)
  if (req.taskType === 'chat_primary') return 'The sky scatters light.\n<blind_spots>["What is scattering?", "Why blue?"]</blind_spots>'
  if (req.taskType === 'queue_resolver')
    return JSON.stringify({
      results: Array.from(content.matchAll(/- id=(q_\w+):/g), (m) => ({ id: m[1], confidence: 0.96, draft_answer: 'Scattering' }))
    })
  if (req.taskType === 'wiki_compiler') {
    if (req.systemPrompt.includes('concept skeleton'))
      return JSON.stringify({
        concepts: [{ title: 'Optics', parent: null, summary: 'Sky' }],
        questions: ['Why is the sky blue?', 'What is light?', 'Which colors?'].map((question) => ({ question, concept: 'Optics' }))
      })
    return JSON.stringify({ body: 'Compiled · Scattering' })
  }
  if (req.taskType === 'raw_router' && req.systemPrompt.includes('Summarize each section'))
    return JSON.stringify({ summaries: Array.from(content.matchAll(/^\[(s\d+)\]/gm), (m) => ({ id: m[1], summary: `Summary of ${m[1]}` })) })
  if (req.taskType === 'raw_router') return '{"picks":[]}'
  if (req.taskType === 'pdf_vision') return '<!-- page 1 -->\n# Light'
  return '{"summary":"Summary"}'
}
export function createProviders(config: Config) {
  return new Map<string, ModelProvider>(
    Object.keys(config.providers).map((id) => [
      id,
      {
        id,
        type: 'cli',
        healthCheck: async () => ({ ok: true }),
        invoke: async (req, chunk) => {
          const text = result(req)
          if (req.taskType === 'chat_primary') chunk?.(text)
          return { text, usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 40, cacheCreationTokens: 0, ttftMs: 10, durationMs: 100 } }
        }
      }
    ])
  )
}
