import type { LogEvent } from '../../shared/schema'
import { sanitize, redactString } from './sanitizer'
export function clean(text: string) {
  return redactString(text)
    .replace(/https?:\/\/[^\s"<>]+/gi, (url) => {
      try {
        const u = new URL(url)
        return u.origin + u.pathname
      } catch {
        return '[URL]'
      }
    })
    .replace(/((?:authorization|[\w-]*(?:cookie|password|token|secret|api[_-]?key))["']?\s*[:=]\s*)[^\n,}]+/gi, '$1[REDACTED]')
}
export function eventRefs(events: LogEvent[], at: number) {
  return events
    .filter((e) => e.event !== 'human.feedback' && Math.abs(Date.parse(e.ts) - at) <= 10000)
    .map((e) => ({ ts: e.ts, trace_id: e.trace_id, event: e.event }))
}
export function report(events: LogEvent[], now: number, zh = false) {
  const pins = events.filter((e) => e.event === 'human.feedback')
  const out = ['# Sinter · ' + (zh ? '测试诊断报告' : 'Test Diagnostic Report'), new Date(now).toISOString()]
  if (!pins.length) out.push(zh ? '暂无打点' : 'No feedback pins')
  for (const [i, pin] of pins.entries()) {
    const p = pin.payload,
      at = Date.parse(String(p.at ?? pin.ts))
    const trace = events.filter((e) => e.trace_id === p.anchor_trace_id && e.event !== 'human.feedback')
    const calls = trace.filter((e) => e.event === 'llm.call')
    const durations = calls
      .map((e) => e.payload.duration_ms)
      .filter((v): v is number => typeof v === 'number')
      .sort((a, b) => a - b)
    let input = 0,
      cached = 0
    for (const e of calls) {
      const u = e.payload.usage as Record<string, unknown> | undefined
      if (typeof u?.input_tokens === 'number' && typeof u.cache_read_tokens === 'number') {
        input += u.input_tokens
        cached += u.cache_read_tokens
      }
    }
    out.push('## ' + (i + 1) + ' · ' + String(p.tag), clean(String(p.text)))
    if (now - at < 10000) out.push(zh ? '事件窗口未完整' : 'Incomplete event window')
    if (!p.latest_snapshot_id || p.snapshot_changes === null) out.push(zh ? '无可用快照' : 'Snapshot unavailable')
    if (!trace.length) out.push(zh ? '无可用调用链' : 'Trace unavailable')
    const data = {
      ...p,
      window_event_refs: eventRefs(events, at),
      cache_hit: input ? cached / input : null,
      duration_ms: durations.length ? durations : null,
      trace
    }
    out.push(
      '~~~json\n' +
        JSON.stringify(
          sanitize(data),
          (key, v) =>
            ['full_prompt', 'raw_output', 'messages', 'systemPrompt', 'markdown_content'].includes(key)
              ? undefined
              : typeof v === 'string'
                ? clean(v)
                : v,
          2
        ) +
        '\n~~~'
    )
  }
  return out.join('\n\n') + '\n'
}
