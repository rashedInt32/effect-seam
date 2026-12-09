// Graceful shutdown, SPEC D24. With NEXT_MANUAL_SIG_HANDLE set, `next start`
// leaves SIGTERM to the app, so the app disposes its runtime, then exits.
export async function register() {
  // A positive check, so webpack drops the Node-only imports from the edge build.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (!process.env.NEXT_MANUAL_SIG_HANDLE) return
    const { App } = await import("./lib/app")
    const { log } = await import("./lib/log")
    process.once("SIGTERM", () => {
      log({ ev: "sigterm" })
      void App.dispose().finally(() => {
        log({ ev: "shutdown" })
        process.exit(0)
      })
    })
  }
}
