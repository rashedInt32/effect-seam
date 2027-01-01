import { Config } from "effect"

// On for a public demo, where strangers write. Nobody signs up with an email,
// and a guest sees the sample jobs and their own. See the README.
export const Demo = Config.Boolean("DEMO").pipe(Config.withDefault(false))

// How many jobs one guest may have at a time.
export const GUEST_JOBS = 20
// How many guests may start in one hour.
export const GUESTS_AN_HOUR = 300
