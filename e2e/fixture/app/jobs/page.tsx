import { Effect } from "effect"
import { App } from "@/lib/app"
import { JobBoard } from "./JobBoard"

export default App.page(Effect.succeed(
  <main>
    <h1>Jobs</h1>
    <JobBoard />
  </main>,
))
