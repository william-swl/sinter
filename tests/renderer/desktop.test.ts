import { it, expect } from 'vitest'
import { restoreLayout, leaves } from '../../src/renderer/dock/layout'
import { useLearning } from '../../src/renderer/store/learning'
import { nested } from '../../src/renderer/queue/nesting'
import { QueueItemSchema } from '../../src/shared/schema'
import type { SessionView } from '../../src/shared/workspace'
import { sampleView, fake } from './fake-sinter'
it('[R-DESK-01] restores four tab kinds and skips stale targets', () => {
  const tabs = ['index', 'sess_1', 'c_01', 'web_1', 'gone'].map((id, i) => ({ id, data: ['index', 'chat', 'concept', 'browser', 'chat'][i] }))
  const layout = {
    version: 1,
    root: {
      type: 'split',
      orientation: 'horizontal',
      children: [
        { type: 'tabset', tabs: tabs.slice(0, 2) },
        { type: 'tabset', tabs: tabs.slice(2) }
      ]
    }
  }
  const m = restoreLayout(sampleView({ layout }))
  expect(leaves(m.root).map((g) => g.tabs.map((t) => t.id))).toEqual([
    ['index', 'sess_1'],
    ['c_01', 'web_1']
  ])
  expect(restoreLayout(sampleView({ layout: JSON.parse(JSON.stringify(m)) }))).toEqual(m)
  expect(leaves(restoreLayout(sampleView({ layout: { bad: true } })).root)[0]?.tabs).toEqual([])
})
it('[R-DESK-02] routes interleaved streams and ignores late deltas', () => {
  const store = useLearning.getState()
  const off = store.init()
  const a = { id: 'a', busy: true } as SessionView,
    b = { ...a, id: 'b' }
  useLearning.setState({ sessions: { a, b } })
  for (const id of ['a', 'b', 'a']) fake().emit('chat:delta', { sessionId: id, messageId: 'm', delta: id })
  expect(useLearning.getState().streams.a?.text).toBe('aa')
  fake().emit('session:changed', { ...a, busy: false })
  fake().emit('chat:delta', { sessionId: 'a', messageId: 'm', delta: 'late' })
  expect(useLearning.getState().streams.a).toBeUndefined()
  expect(useLearning.getState().streams.b?.text).toBe('b')
  off()
  store.reset()
})
it('[R-DESK-02] a session that was never opened still keeps its updates and streamed text, and ignores late deltas once it has finished', () => {
  const store = useLearning.getState()
  const off = store.init()
  fake().emit('chat:delta', { sessionId: 'z', messageId: 'm', delta: 'ab' })
  fake().emit('chat:delta', { sessionId: 'z', messageId: 'm', delta: 'cd' })
  expect(useLearning.getState().streams.z?.text).toBe('abcd')
  fake().emit('session:changed', { id: 'z', busy: false, title: 'Z' } as SessionView)
  expect(useLearning.getState().sessions.z).toMatchObject({ title: 'Z' })
  expect(useLearning.getState().streams.z).toBeUndefined()
  fake().emit('chat:delta', { sessionId: 'z', messageId: 'm', delta: 'late' })
  expect(useLearning.getState().streams.z).toBeUndefined()
  off()
  store.reset()
})
it('[R-DESK-03] nests children once and promotes filtered orphans', () => {
  const a = QueueItemSchema.parse({ id: 'a', source: 'slash', question: 'A', session_id: 's', created_at: '', status: 'open' })
  const b = { ...a, id: 'b', parent_session_id: 's', session_id: 't' }
  expect(nested([b, a]).map((x) => x.depth)).toEqual([0, 1])
  expect(nested([b])[0]?.depth).toBe(0)
  expect(nested([b, { ...a, parent_session_id: 't' }])).toHaveLength(2)
})
