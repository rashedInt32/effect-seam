// app/api/[...path]/route.ts
import { App } from "@/lib/app"
import { ApiRoutes } from "@/lib/api"

export const { GET, POST, PUT, PATCH, DELETE } = App.api(ApiRoutes)
