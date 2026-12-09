// app/api/[...path]/route.ts
import { App } from "@/lib/app"
import { ApiRoutes } from "@/lib/api"

// One catch-all route serves every endpoint of the API.
export const { GET, POST, PUT, PATCH, DELETE } = App.api(ApiRoutes)
