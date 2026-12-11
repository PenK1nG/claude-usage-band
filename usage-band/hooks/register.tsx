import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

const costUsd = atom({ plugin: 'usage-band', key: 'costUsd' } as const, null)
const speed = atom({ plugin: 'usage-band', key: 'speed' } as const, null)
const lastRequestAt = atom({ plugin: 'usage-band', key: 'lastRequestAt' } as const, null)
const tick = atom({ plugin: 'usage-band', key: 'tick' } as const, 0)

// idle-compact's plan for the main conversation, when that mod is loaded.
const IDLE_PLAN = { plugin: 'idle-compact', key: 'plan' } as const

const MINUTE = 60_000
// Without idle-compact the band assumes the 1-hour cache.
const DEFAULT_TTL = 60 * MINUTE
const TICK_EVERY = 20_000

// Mid-tone colours, about 4:1 against both a white and a near-black ground.
const BLUE = '#2481cd'
const AMBER = '#a37425'
const GREEN = '#318d5e'

const money = (usd: number) => `$${usd < 100 ? usd.toFixed(2) : Math.round(usd).toLocaleString('en-US')}`
const kTokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`)
const minutes = (ms: number) => (ms < MINUTE ? '<1m' : `${Math.floor(ms / MINUTE)}m`)

const now = ($: EngineInterface) => $.clock.now()

const refreshCost = async ($: EngineInterface, usd?: number) => {
  const value = usd ?? (await $.session.usage()).cost?.usd
  if (value !== undefined) await update($, costUsd, () => value)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await update($, tick, () => 0)
    await refreshCost($)
    $.clock.every(TICK_EVERY, () => void now($).then(at => update($, tick, () => at)))
    return started
  })

  on('session.measure', async ($, e, next) => {
    await refreshCost($, e.cost?.usd)
    return next(e)
  })

  // Output speed of the main loop's last response: output tokens over the
  // time from its first chunk to its end. Its start is when the cache was read.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      const startedAt = await now($)
      await update($, lastRequestAt, () => startedAt)
    }
    const stream = next(e)
    let first = 0
    for await (const chunk of stream) {
      if (first === 0) first = await now($)
      yield chunk
    }
    const result = await stream.result
    const out = result.usage?.output_tokens ?? 0
    if (e.agentId === undefined && first > 0 && out >= 50) {
      const seconds = ((await now($)) - first) / 1000
      if (seconds >= 0.5) await update($, speed, () => Math.round(out / seconds))
    }
    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const [usd, tps, since, ticked, plan, at] = await Promise.all([
      read($, costUsd),
      read($, speed),
      read($, lastRequestAt),
      read($, tick),
      $.state.get(IDLE_PLAN),
      now($),
    ])
    const { Box, Text } = $.ui.resolve(e)
    const t = Math.max(at, ticked)

    const item = (label: string, value: string, color: string | undefined, note?: string) => (
      <Text>
        <Text dimColor>{label} </Text>
        <Text bold {...(color === undefined ? { dimColor: true } : { color })}>
          {value}
        </Text>
        {note === undefined ? null : <Text dimColor> · {note}</Text>}
      </Text>
    )

    // The cache: from idle-compact's plan when it publishes one, else from the
    // last request this band saw.
    const cache = (() => {
      const p = plan.value
      const countdown = (expiresAt: number, note?: string) => {
        const left = expiresAt - t
        return left <= 0
          ? item('cache', 'expired', undefined)
          : item('cache', minutes(left), left < 10 * MINUTE ? AMBER : GREEN, note)
      }
      if (p === undefined || p === null) return since === null ? null : countdown(since + DEFAULT_TTL)
      switch (p.status) {
        case 'running':
          return countdown(p.expiresAt)
        case 'armed':
          return countdown(p.expiresAt, p.compactAt > t ? `compacts in ${minutes(p.compactAt - t)}` : 'compacting')
        case 'small':
          return countdown(p.expiresAt, `${kTokens(p.tokens)} context, not compacting`)
        case 'compacted':
          return item(
            'cache',
            'compacted',
            GREEN,
            p.before !== undefined && p.after !== undefined ? `${kTokens(p.before)} → ${kTokens(p.after)}` : undefined,
          )
        case 'skipped':
          return p.reason === 'cold' ? countdown(p.expiresAt) : countdown(p.expiresAt, 'not compacted')
      }
    })()

    const items = [
      tps === null ? null : item('speed', `${tps} t/s`, BLUE),
      usd === null ? null : item('cost', money(usd), AMBER),
      cache,
    ].filter(x => x !== null)
    if (items.length === 0) return next(e)

    return (
      <Box flexWrap="wrap" columnGap={3}>
        {items}
      </Box>
    )
  })
}
