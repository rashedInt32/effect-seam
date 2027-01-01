# Job board

A small, complete app on Next.js, [Effect](https://effect.website) and [seam](https://effect-seam.pages.dev). It has a list with search, a page per job, forms to post and edit, sign-up and sign-in, a JSON route and error pages.

## Start

You need Node.js 22.18 or later. Nothing else.

```sh
npx create-next-app@latest --example "https://github.com/rashedInt32/effect-seam/tree/main/examples/job-board" my-app
cd my-app
npm run setup
npm run dev
```

`npm run setup` makes a [Neon](https://neon.com) Postgres database near you, a secret for the sign-in cookies, and the tables. It saves the settings in `.env.local`. Run it again at any time, since it makes only what is missing.

> **The database lasts 72 hours.** It was made without an account. To keep it, run `npx neon@latest claim accept` and sign in, which is free. That gives it a new password, so fetch the new address with `npx neon@latest env pull`.

Any other Postgres works too. Put its address in `.env.local` as `DATABASE_URL`, then run `npm run setup`.

## Where things are

| File | What it shows |
| --- | --- |
| `lib/app.ts` | one app for every page, action and route, and `SignedIn`, a guard for actions |
| `lib/jobs/index.ts` | the rules about jobs, and the only code that reads their table |
| `lib/auth.ts` | sign-in with [Better Auth](https://www.better-auth.com), as an Effect service |
| `lib/limits.ts` | how often one visitor may try a password |
| `app/page.tsx` | a list that reads its search from the URL |
| `components/SearchBox.tsx` | a search that starts at the third letter |
| `app/(auth)/SignIn.tsx` | the sign-in, shown in place of a page that needs a user |
| `app/jobs/[id]/page.tsx` | one lookup, shared by a page and its title, and what shows when there is no such job |
| `app/jobs/JobForm.tsx` | a shadcn form on `useActionForm`. A mistake loses nothing typed |
| `app/jobs/actions.ts` | saving keeps the text when a session ends. Deleting sits behind the guard |
| `app/api/jobs/route.ts` | a JSON route with a cache header |
| `app/error.tsx` | what people see when something breaks |
| `migrations/index.ts` | the tables. Add an entry for each change |
| `test/` | a schema and an action, tested with no server and no database |

## Commands

| Command | What |
| --- | --- |
| `npm run dev` | the app, reloading as you edit |
| `npm test` | the unit tests |
| `npm run typecheck` | the types |
| `npm run migrate` | brings the tables up to date |
| `npm run build`, `npm start` | what runs in production |

## Put it online

On [Vercel](https://vercel.com):

1. Make a project from your repository.
2. Under Storage, add Neon Postgres. It sets the database's address. Pick the region your functions run in, or every page waits for the distance.
3. Add `BETTER_AUTH_SECRET`, a long random text. `openssl rand -base64 32` makes one.
4. Deploy. The tables are made before each build.

Elsewhere, set the same two settings, then run `npm run migrate`, `npm run build` and `npm start`. The sign-in cookie needs HTTPS. Let your proxy set the `x-real-ip` header itself, as Vercel does. The limits on sign-in go by it.

## Before real people use it

- **Email addresses are not checked.** Anyone can sign up with an address that isn't theirs, and nobody can reset a password. Better Auth does both once you can send mail: [email and password](https://www.better-auth.com/docs/authentication/email-password).
- **Sign-in stops after ten tries in 15 minutes** for one account from one visitor, after a hundred from one visitor, and after two hundred for one account. Somebody with many addresses could still lock a person out. One visitor can make 50 accounts an hour, so raise that for a school or an office.
- **A session ends seven days after the sign-in,** also for people who come back every day. Change `expiresIn` in `lib/auth.ts`.
- **Sessions keep no IP address and no browser name.** For the limits, an address is stored scrambled, and deleted by the first visitor who signs in or posts an hour later. Turn the rest on in `lib/auth.ts` if you need it.

## The public demo

With `DEMO=1`, set for the build too, strangers can try the app safely. Nobody signs up with an email. A guest sees the sample jobs and their own, and has 20 at most. After a day a guest is signed out, and the next visitor who signs in or posts clears their jobs away. When a thousand guests are there, those who came more than an hour ago make room. Search engines are told to stay out. Delete `lib/demo.ts` and what uses it when you don't need this.
