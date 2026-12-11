import { expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { IdleCompactPlan } from '../types'

const MIN = 60_000
const T0 = 1_000_000

// Stands for the engine beneath the plugin: a session of `tokens` context
// whose compactions are counted, and the plans the plugin publishes.
const engine = (on: On, tokens = 120_000) => {
  const clock = mock.clock(on, { now: T0 })
  const compacted: (string | undefined)[] = []
  const plans: (IdleCompactPlan | null)[] = []
  on('state.set', { plugin: 'idle-compact', key: 'plan' }, (_, e, next) => {
    plans.push(e.value)
    return next(e)
  })
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens, window: 1_000_000 }, rateLimits: [] } }))
  on('session.compact', (_, e) => {
    compacted.push(e.instructions)
    return { messages: [{ role: 'user' as const, text: 'summary', toolUses: [] }], tokensBefore: tokens, tokensAfter: 15_000 }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: null }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.log', () => ({ value: undefined }))
  return { clock, compacted, plan: () => plans.at(-1) }
}

// One main-loop turn: a request that streams for `streamMs`, then the end.
const turn = async ($: Engine, clock: MockClock, id: string, streamMs = 0) => {
  await $.turn.start({ text: 'hi', turnId: id })
  const step = $.turn.step({ turnId: id, index: 0, model: 'opus', messageCount: 3 })
  for await (const _ of step) void _
  await clock.advance(streamMs)
  await $.turn.complete({ answer: 'ok', durationMs: streamMs, isAborted: false, turnId: id, reason: 'answer' })
}

test('compacts once, 55 min after the last request started', async ($, on) => {
  const { clock, compacted, plan } = engine(on)
  await turn($, clock, 't1', 3 * MIN)
  expect(plan()).toEqual({ status: 'armed', expiresAt: T0 + 60 * MIN, compactAt: T0 + 55 * MIN })
  await clock.advance(51 * MIN)
  expect(compacted.length).toBe(0)
  await clock.advance(2 * MIN)
  expect(compacted.length).toBe(1)
  expect(plan()).toEqual({ status: 'compacted', at: T0 + 55 * MIN, before: 120_000, after: 15_000 })
  await clock.advance(120 * MIN)
  expect(compacted.length).toBe(1)
})

test('a running turn shows the cache being refreshed', async ($, on) => {
  const { clock, plan } = engine(on)
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await clock.advance(MIN)
  const step = $.turn.step({ turnId: 't1', index: 0, model: 'opus', messageCount: 3 })
  for await (const _ of step) void _
  expect(plan()).toEqual({ status: 'running', expiresAt: T0 + 61 * MIN })
})

test('a new turn restarts the wait', async ($, on) => {
  const { clock, compacted } = engine(on)
  await turn($, clock, 't1')
  await clock.advance(40 * MIN)
  await turn($, clock, 't2')
  await clock.advance(40 * MIN)
  expect(compacted.length).toBe(0)
  await clock.advance(16 * MIN)
  expect(compacted.length).toBe(1)
})

test('subagent turns do not count as main-thread activity', async ($, on) => {
  const { clock, compacted } = engine(on)
  await turn($, clock, 't1')
  await clock.advance(30 * MIN)
  await $.turn.start({ text: 'sub', turnId: 'a1', agentId: 'agent-1' })
  const step = $.turn.step({ turnId: 'a1', index: 0, model: 'haiku', messageCount: 1, agentId: 'agent-1' })
  for await (const _ of step) void _
  await $.turn.complete({ answer: '', durationMs: 0, isAborted: false, turnId: 'a1', agentId: 'agent-1', reason: 'answer' })
  await clock.advance(26 * MIN)
  expect(compacted.length).toBe(1)
})

test('small sessions are left alone, and say so', async ($, on) => {
  const { clock, compacted, plan } = engine(on, 20_000)
  await turn($, clock, 't1')
  expect(plan()).toEqual({ status: 'small', expiresAt: T0 + 60 * MIN, tokens: 20_000, minTokens: 40_000 })
  await clock.advance(70 * MIN)
  expect(compacted.length).toBe(0)
})

test('instructions are passed through', { options: { instructions: 'keep the open items' } }, async ($, on) => {
  const { clock, compacted } = engine(on)
  await turn($, clock, 't1')
  await clock.advance(56 * MIN)
  expect(compacted).toEqual(['keep the open items'])
})
