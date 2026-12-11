import { expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { IdleCompactPlan } from '../../idle-compact/types'

const MIN = 60_000
const T0 = 10_000_000

const BAND = {
  plugin: 'usage-band',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, maxRows: 6, bodyColumns: 120, scroll: { offset: 0, bodyRows: 6 }, view: {} },
} as const

// Stands for the engine and for idle-compact: the cost /cost reports and the
// plan idle-compact publishes (`undefined` when that mod is not loaded).
const engine = (on: On, plan: () => IdleCompactPlan | null | undefined) => {
  const clock = mock.clock(on, { now: T0 })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1_000_000 }, rateLimits: [], cost: { usd: 3.27 } } }))
  on('state.get', { plugin: 'idle-compact', key: 'plan' }, () => {
    const value = plan()
    return { value: { value, version: value === undefined ? 0 : 1 } }
  })
  // A response that starts streaming at once and ends 4 s later.
  on('turn.step', async function* (_, e) {
    yield { kind: 'text' as const, index: 0, text: 'ok' }
    await clock.sleep(4000)
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const,
      usage: { model: 'opus', input_tokens: 10, output_tokens: 600, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    }
  })
  return clock
}

const start = ($: Engine) => $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

// One main-loop request, its 4 s of streaming driven by the clock.
const request = async ($: Engine, clock: MockClock) => {
  const step = $.turn.step({ turnId: 't', index: 0, model: 'opus', messageCount: 3 })
  const drained = (async () => {
    for await (const _ of step) void _
  })()
  await clock.advance(4000)
  await drained
}

// The band's words as drawn on `surface`.
const line = async ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') => {
  const ui = await $.ui.mount({ ...BAND, surface })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
  await ui.unmount()
  return texts.join(' | ')
}

test('cost alone before any request; no cache item yet', async ($, on) => {
  engine(on, () => undefined)
  await start($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const text = await line($, surface)
    expect(text).toContain('cost $3.27')
    expect(text).not.toContain('cache')
  }
})

test('idle-compact armed: cache countdown and when it compacts', async ($, on) => {
  engine(on, () => ({ status: 'armed', expiresAt: T0 + 52 * MIN + 30_000, compactAt: T0 + 47 * MIN + 30_000 }))
  await start($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const text = await line($, surface)
    expect(text).toContain('cache 52m')
    expect(text).toContain('compacts in 47m')
  }
})

test('idle-compact states: small, compacted, cold', async ($, on) => {
  let plan: IdleCompactPlan = { status: 'small', expiresAt: T0 + 30 * MIN, tokens: 21_000, minTokens: 40_000 }
  engine(on, () => plan)
  await start($)
  expect(await line($)).toContain('cache 30m · 21k context, not compacting')
  plan = { status: 'compacted', at: T0, before: 183_000, after: 14_600 }
  expect(await line($)).toContain('cache compacted · 183k → 15k')
  plan = { status: 'skipped', at: T0, expiresAt: T0 - MIN, reason: 'cold' }
  expect(await line($)).toContain('cache expired')
})

test('without idle-compact: speed, and the cache counted from the last request', async ($, on) => {
  const clock = engine(on, () => undefined)
  await start($)
  await request($, clock)
  await clock.advance(9 * MIN)
  const text = await line($)
  expect(text).toContain('speed 150 t/s')
  expect(text).toContain('cache 50m')
})
