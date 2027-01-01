import { App } from "@/lib/app"
import { Demo } from "@/lib/demo"
import { Effect } from "effect"
import Link from "next/link"
import { GuestForm } from "./GuestForm"
import { SignInForm } from "./SignInForm"

/**
 * The sign-in, on a page of its own or in place of a page that needs a user.
 * `to` is where it goes on.
 *
 * A page doesn't redirect to it. With Cache Components, Next.js 16 keeps a page
 * that redirected and sends people away again when they come back signed in:
 * https://github.com/vercel/next.js/issues/92767
 */
export const SignIn = App.component(
  Effect.fn("SignIn")(function*({ title, to }: {
    readonly title: string
    readonly to: string
  }) {
    const demo = yield* Effect.orDie(Demo)
    return (
      <div className="flex max-w-sm flex-col gap-6">
        <h1 className="text-xl font-medium">{title}</h1>
        {demo ? <GuestForm to={to} /> : (
          <>
            <SignInForm to={to} />
            <p className="text-sm text-muted-foreground">
              New here?{" "}
              <Link href={`/sign-up?to=${to}`} className="underline">Sign up</Link>
            </p>
          </>
        )}
      </div>
    )
  }),
)
