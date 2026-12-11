import { atom, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { IdleCompactPlan } from '../types'

const MINUTE = 60_000
// Fired this late after expiry the cache is cold: compacting then re-reads the
// whole context uncached, which costs more than not compacting at all.
const COLD_GRACE_MS = 30_000

// What the band draws (usage-band reads it); this mod draws nothing itself.
const plan = atom({ plugin: 'idle-compact', key: 'plan' } as const, null)

const setPlan = ($: EngineInterface, next: IdleCompactPlan | null) => update($, plan, () => next)

const setCompacted = async ($: EngineInterface, before?: number, after?: number) =>
  setPlan($, {
    status: 'compacted',
    at: await $.clock.now(),
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
  })

export const register: Register = (on, options) => {
  const ttlMs = Number(options.ttlMinutes ?? 60) * MINUTE
  const idleMs = ttlMs - Number(options.marginMinutes ?? 5) * MINUTE
  const minTokens = Number(options.minContextTokens ?? 40000)
  const instructions = String(options.instructions ?? '').trim() || undefined

  // The cache lifetime restarts when a request reads it, i.e. when the request
  // starts, so the clock runs from the main loop's last request start.
  let lastRequestAt: number | undefined
  let timer: Timer | undefined

  const disarm = () => {
    timer?.cancel()
    timer = undefined
  }

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await setPlan($, null)
    return started
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      lastRequestAt = await $.clock.now()
      await setPlan($, { status: 'running', expiresAt: lastRequestAt + ttlMs })
    }
    return yield* next(e)
  })

  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) disarm()
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined || lastRequestAt === undefined || idleMs <= 0) return done

    disarm()
    const since = lastRequestAt
    const expiresAt = since + ttlMs
    const { context } = await $.session.usage()
    const tokens = context.tokens ?? 0
    if (tokens < minTokens) {
      await setPlan($, { status: 'small', expiresAt, tokens, minTokens })
      return done
    }

    const compactAt = since + idleMs
    await setPlan($, { status: 'armed', expiresAt, compactAt })
    timer = $.clock.after(Math.max(0, compactAt - (await $.clock.now())), async () => {
      timer = undefined
      const now = await $.clock.now()
      if (lastRequestAt !== since) return
      if (now > expiresAt - COLD_GRACE_MS) {
        await setPlan($, { status: 'skipped', at: now, expiresAt, reason: 'cold' })
        return
      }
      try {
        // Our own call skips our session.compact hook, so it is recorded here.
        const result = await $.session.compact({ instructions })
        if (result.skip !== undefined) {
          $.ui.log(`idle-compact: skipped (${result.skip})`, { to: 'debug' })
          await setPlan($, { status: 'skipped', at: now, expiresAt, reason: 'refused' })
        } else await setCompacted($, result.tokensBefore ?? tokens, result.tokensAfter)
      } catch (err) {
        // A turn started between the checks and the call.
        $.ui.log(`idle-compact: not compacted (${String(err)})`, { to: 'debug' })
        await setPlan($, { status: 'skipped', at: now, expiresAt, reason: 'busy' })
      }
    })
    return done
  })

  // Any compaction of the main conversation (manual, auto, ours) leaves nothing
  // worth compacting until the next turn.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && result.skip === undefined) {
      disarm()
      await setCompacted($, result.tokensBefore, result.tokensAfter)
    }
    return result
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    disarm()
    lastRequestAt = undefined
    await setPlan($, null)
    return next(e)
  })
}
