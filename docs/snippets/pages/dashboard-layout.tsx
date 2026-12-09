// app/dashboard/layout.tsx, with app/dashboard/@team and app/dashboard/@analytics
import { Effect } from "effect"
import { App } from "@/lib/app"

export default App.layout(
  { slots: ["team", "analytics"] },
  ({ children, team, analytics }) =>
    Effect.succeed(
      <>
        {children}
        {team}
        {analytics}
      </>,
    ),
)
