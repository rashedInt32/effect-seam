import { Nav } from "effect-seam"
import { App } from "@/lib/app"

export const dynamic = "force-dynamic"

export default App.page(Nav.redirect("/"))
