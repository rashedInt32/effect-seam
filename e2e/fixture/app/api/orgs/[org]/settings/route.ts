import { Effect } from "effect"
import { ErrorsApp } from "@/lib/errors-app"

// [41] With an org named "settings", the path alone can't tell which part is the param.
export const GET = ErrorsApp.route(Effect.die(new Error("orgs route died")))
