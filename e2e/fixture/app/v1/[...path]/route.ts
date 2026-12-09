import { App } from "@/lib/app"
import { ApiRoutes } from "@/lib/api"

export const dynamic = "force-dynamic"

export const { GET } = App.api(ApiRoutes)
