# Notes for coding agents

- This app uses seam (`effect-seam`) to run Next.js pages, actions and routes as Effect programs. Read `node_modules/effect-seam/skills/effect-seam/SKILL.md` before you change one.
- Rules live in services under `lib/`. Pages, actions and routes stay thin.
- An action or route that needs a user is made with `SignedIn`. The one exception is the action of a long form, which asks `formUser`, so a session that ended costs nobody their text.
- A page that needs a user shows `<SignIn>` in its place. It doesn't redirect. `app/(auth)/SignIn.tsx` says why.
- A form's action ends in `orKeepForm`, and a page's query in `orErrorPage`. See `lib/database.ts`.
- Change a table with a new entry in `migrations/index.ts`, never by editing an old one.
- Files in `components/ui/` come from shadcn. Add one with `npx shadcn@latest add <name>`.
- After a change, run `npm run typecheck` and `npm test`.
