// A model of `makeDrain`, the state machine that decides when a retired
// runtime is disposed. Checked with TLA-ts: `npm run verify`.
//
// The model holds up to three holders. Each may release more than once, since
// seam's release functions run from several paths, and the drain may be
// retired at any point. TLA-ts calls every action from every state it reaches.
import { makeDrain } from "../src/internal/runtime.ts"

let disposals = 0
/** How many holders were live when dispose ran. */
let liveAtDisposal = 0
let retired = false
let live: Array<boolean> = []
let releases: Array<() => void> = []

const liveCount = () => live.filter((held) => held).length

const drain = makeDrain(() => {
  disposals += 1
  liveAtDisposal = liveCount()
})

export const hold = () => {
  // A disposed drain takes no new holders: seam refuses calls on a closed slot.
  if (live.length >= 3 || disposals > 0) return
  releases.push(drain.hold())
  live.push(true)
}

export const release = (holder: 0 | 1 | 2) => {
  const run = releases[holder]
  if (run === undefined) return
  // The drain settles inside this call, so the model's own count comes first.
  live[holder] = false
  run()
}

export const retire = () => {
  retired = true
  drain.retire()
}

export const disposesAtMostOnce = () => disposals <= 1
export const disposesOnlyOnceRetired = () => disposals === 0 || retired
export const disposesOnlyWhenIdle = () => liveAtDisposal === 0
export const retiredAndIdleIsDisposed = () => !(retired && liveCount() === 0) || disposals === 1
