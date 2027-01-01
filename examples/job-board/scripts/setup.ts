// npm run setup: a database, a secret and the tables, so `npm run dev` works.
// Run it again at any time. It makes only what is missing.
import { spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { appendFileSync } from "node:fs"
import { loadSettings } from "./settings.ts"

loadSettings()

if (process.env.DATABASE_URL === undefined) {
  // Neon makes a database without an account. It is gone after 72 hours,
  // unless you claim it: npx neon@latest claim accept
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const near = [
    ["Europe/", "aws-eu-central-1"],
    ["Africa/", "aws-eu-central-1"],
    ["Asia/", "aws-ap-southeast-1"],
    ["Australia/", "aws-ap-southeast-2"],
  ].find(([part]) => zone.startsWith(part ?? ""))?.[1] ?? "aws-us-east-2"
  console.log(`Making a Neon database in ${near}, with no account...`)
  const made = spawnSync(
    `npx --yes neon@latest claim create --region-id ${near} --file .env.local`,
    { shell: true, stdio: "inherit" },
  )
  if (made.status !== 0) {
    console.error(
      "\nThat didn't work. Set DATABASE_URL in .env.local to any Postgres, then run this again.",
    )
    process.exit(1)
  }
}

if (process.env.BETTER_AUTH_SECRET === undefined) {
  const secret = randomBytes(32).toString("base64url")
  appendFileSync(".env.local", `\nBETTER_AUTH_SECRET=${secret}\n`)
}

loadSettings()
await import("./migrate.ts")
console.log("\nReady. Start it with: npm run dev")
