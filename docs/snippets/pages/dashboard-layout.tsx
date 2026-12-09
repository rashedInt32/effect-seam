// app/dashboard/layout.tsx, with @team and @analytics slots
import { Effect } from "effect"
import { App } from "@/lib/app"

// Each declared slot arrives as a prop, next to children.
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
