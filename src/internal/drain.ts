/**
 * When to dispose something that calls may still use. It imports nothing, so
 * `npm run verify` can model check it. See `models/drain.tla.ts`.
 */

/**
 * Disposes something once it is retired and its last holder lets go. A slot
 * drains this way on a dev reload, and so does an `App.api` mount that a
 * newer one replaced.
 */
export interface Drain {
  /** Counts one holder. The release it returns counts once, however often it runs. */
  readonly hold: () => () => void
  /** Disposes at once when nothing holds it, else when the last holder lets go. */
  readonly retire: () => void
}

export const makeDrain = (dispose: () => void): Drain => {
  let holders = 0
  let retired = false
  let done = false
  const settle = () => {
    if (!retired || holders > 0 || done) return
    done = true
    dispose()
  }
  return {
    hold: () => {
      holders++
      let held = true
      return () => {
        if (!held) return
        held = false
        holders--
        settle()
      }
    },
    retire: () => {
      retired = true
      settle()
    },
  }
}
