/** Output tokens per second. */
export type UsageBandSpeed = number

declare module 'claude-code' {
  interface PluginState {
    'usage-band': {
      /** The session's cost so far in US dollars, as /cost totals it. */
      costUsd: number | null
      /** Output tokens per second of the main loop's last response. */
      speed: UsageBandSpeed | null
      /** When the main loop's last request started: the cache countdown's origin. */
      lastRequestAt: number | null
      /** The time of the last redraw tick, so the countdown moves while idle. */
      tick: number
    }
  }
}
