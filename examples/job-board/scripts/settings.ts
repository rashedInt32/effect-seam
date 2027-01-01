// Reads .env.local and its siblings, in the order Next.js does.
import nextEnv from "@next/env"

export const loadSettings = () => {
  nextEnv.loadEnvConfig(
    process.cwd(),
    process.env.NODE_ENV !== "production",
    { info: () => {}, error: console.error },
    true,
  )
}
