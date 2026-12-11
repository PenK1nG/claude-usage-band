/**
 * What idle-compact plans for the main conversation, for a band to draw.
 * Times are `$.clock.now()` milliseconds. `expiresAt` is when the prompt cache
 * lapses: the main loop's last request start plus the TTL.
 */
export type IdleCompactPlan =
  /** A main-loop turn is running: the cache is being refreshed. */
  | { status: 'running'; expiresAt: number }
  /** Idle; compacts at `compactAt` unless a turn starts first. */
  | { status: 'armed'; expiresAt: number; compactAt: number }
  /** Idle, but the context is under `minTokens`: left alone. */
  | { status: 'small'; expiresAt: number; tokens: number; minTokens: number }
  /** The conversation was compacted (by us, /compact or auto-compact). */
  | { status: 'compacted'; at: number; before?: number; after?: number }
  /** The timer fired but did not compact (`cold`: the cache had already lapsed). */
  | { status: 'skipped'; at: number; expiresAt: number; reason: 'cold' | 'busy' | 'refused' }

declare module 'claude-code' {
  interface PluginState {
    'idle-compact': { plan: IdleCompactPlan | null }
  }
}
