import { expect, it } from 'vitest'
import { toast, useToasts } from '../../src/renderer/store/toasts'
import { useLearning } from '../../src/renderer/store/learning'
import { useNewConcept } from '../../src/renderer/store/newConcept'
import { useNewQuestion } from '../../src/renderer/store/newQuestion'
import { useOverlayRequest } from '../../src/renderer/store/overlay'

it('R-DESK-ROOT keeps only global feedback across roots', () => {
  useLearning.setState({ dropped: { id: "old" }, retitle: { id: "old", title: "old" } })
  useNewConcept.getState().show('old')
  useNewQuestion.getState().setOpen(true)
  useOverlayRequest.getState().ask('brief')
  toast({ title: 'old', tone: 'warn' })
  toast({ title: 'opened', scope: 'global', tone: 'success' })
  useLearning.getState().reset()
  expect(useToasts.getState().toasts.map(t => t.title)).toEqual(['opened'])
  expect(useNewConcept.getState().parent).toBe('root')
  expect(useLearning.getState().dropped).toBeNull()
  expect(useLearning.getState().retitle).toBeNull()
  expect(useNewQuestion.getState().open).toBe(false)
  expect(useOverlayRequest.getState().request).toBeNull()
})

it('limits feedback and refreshes duplicates while retaining errors', () => {
  useToasts.setState({ toasts: [] })
  toast({ title: 'error', tone: 'error' })
  for (const title of ['a','b','c','d','d']) toast({ title, tone: 'success' })
  expect(useToasts.getState().toasts.map(t => t.title)).toEqual(['error','b','c','d'])
})
