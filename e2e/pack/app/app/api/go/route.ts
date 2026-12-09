import { Nav } from "effect-seam"
import { App } from "@/lib/app"

export const dynamic = "force-dynamic"

export const GET = App.route(Nav.notFound)
