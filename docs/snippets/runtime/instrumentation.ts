// instrumentation.ts
// Next.js calls register once, when the server starts.
export async function register() {
  // Check for Node.js this way round, so webpack leaves the app
  // out of the edge build.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Only when the start script opts in.
    if (!process.env.NEXT_MANUAL_SIG_HANDLE) return
    const { App } = await import("@/lib/app")
    for (const signal of ["SIGTERM", "SIGINT"] as const) {
      process.once(signal, () => {
        // Let open work finish and run the finalizers, then exit.
        void App.dispose().finally(() => process.exit(0))
      })
    }
  }
}
