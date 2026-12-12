import { z } from 'zod'
import type { ChatMessage } from '../../shared/workspace'
import type { ProviderRouter } from '../providers/router'
import { invokeJson } from './structured'

const SummarySchema = z.object({ summary: z.string().min(1) })

export function transcriptText(messages: ChatMessage[]): string {
  return messages
    .filter((m) => !m.error)
    .map((m) => `${m.role === 'user' ? 'Learner' : 'Tutor'}: ${m.text}`)
    .join('\n\n')
}

/** R-CTX-04 / R-CTX-05: a compact summary of a session for its child questions. */
export async function summarizeSession(router: ProviderRouter, title: string, messages: ChatMessage[]): Promise<string> {
  const out = await invokeJson(
    router,
    'session_summarizer',
    {
      systemPrompt:
        'Summarize this study session for a follow-up session: the question, the key conclusions, and open threads. At most 120 words, in the language of the session. Return {"summary": "…"}.',
      messages: [{ role: 'user', content: `Session: ${title}\n\n${transcriptText(messages)}` }]
    },
    SummarySchema
  )
  return out.summary.trim()
}
