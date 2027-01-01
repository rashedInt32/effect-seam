import { Config } from "effect"

// On for a public demo, where strangers write. Nobody signs up with an email,
// and a guest sees the sample jobs and their own. See the README.
export const Demo = Config.Boolean("DEMO").pipe(Config.withDefault(false))

// How many jobs one guest may have, and how many guests there may be at once.
// Together they bound what strangers can store. When it is full, guests who
// came more than an hour ago make room.
export const GUEST_JOBS = 20
export const GUESTS = 1000
