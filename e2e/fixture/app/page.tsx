import { Effect } from "effect"
import { App } from "@/lib/app"

// Reads no request data, so Next.js may prerender it as static.
export default App.page(Effect.succeed(<main id="home">static home</main>))
