// app/settings/page.tsx
import { Seam } from "effect-seam"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { setTheme } from "./actions"

export default App.page(Effect.gen(function*() {
  const theme = (yield* Seam.cookie("theme")) ?? "light"
  const accept = yield* Seam.header("accept-language")
  const language = accept?.split(",")[0] ?? "en"
  return (
    <form action={setTheme}>
      <p>Theme: {theme}. Language: {language}.</p>
      <button name="theme" value={theme === "light" ? "dark" : "light"}>
        Switch theme
      </button>
    </form>
  )
}))
