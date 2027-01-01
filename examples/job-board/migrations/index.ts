// The tables, in order. Add a new entry for each change, never edit an old one.
// `npm run migrate` runs the ones a database doesn't have yet.
import { Effect } from "effect"
import { Migrator, SqlClient } from "effect/sql"

// What Better Auth needs, as its own command writes it:
// https://www.better-auth.com/docs/concepts/database
const signIn = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`create table "user" (
    "id" text not null primary key,
    "name" text not null,
    "email" text not null unique,
    "emailVerified" boolean not null,
    "image" text,
    "createdAt" timestamptz default current_timestamp not null,
    "updatedAt" timestamptz default current_timestamp not null,
    "isAnonymous" boolean
  )`
  yield* sql`create table "session" (
    "id" text not null primary key,
    "expiresAt" timestamptz not null,
    "token" text not null unique,
    "createdAt" timestamptz default current_timestamp not null,
    "updatedAt" timestamptz not null,
    "ipAddress" text,
    "userAgent" text,
    "userId" text not null references "user" ("id") on delete cascade
  )`
  yield* sql`create table "account" (
    "id" text not null primary key,
    "accountId" text not null,
    "providerId" text not null,
    "userId" text not null references "user" ("id") on delete cascade,
    "accessToken" text,
    "refreshToken" text,
    "idToken" text,
    "accessTokenExpiresAt" timestamptz,
    "refreshTokenExpiresAt" timestamptz,
    "scope" text,
    "password" text,
    "createdAt" timestamptz default current_timestamp not null,
    "updatedAt" timestamptz not null
  )`
  yield* sql`create table "verification" (
    "id" text not null primary key,
    "identifier" text not null,
    "value" text not null,
    "expiresAt" timestamptz not null,
    "createdAt" timestamptz default current_timestamp not null,
    "updatedAt" timestamptz default current_timestamp not null
  )`
  yield* sql`create index "session_userId_idx" on "session" ("userId")`
  yield* sql`create index "account_userId_idx" on "account" ("userId")`
  yield* sql`create index "verification_identifier_idx"
    on "verification" ("identifier")`
  // See lib/limits.ts.
  yield* sql`create table tries (
    id integer generated always as identity primary key,
    what text not null,
    at timestamptz not null default now()
  )`
  yield* sql`create index tries_what on tries (what, at)`
})

const jobs = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`create table jobs (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    company text not null,
    location text not null,
    kind text not null,
    remote boolean not null,
    salary_min integer,
    salary_max integer,
    description text not null,
    owner text references "user" ("id") on delete cascade,
    created_at timestamptz not null default now()
  )`
  yield* sql`create index jobs_newest on jobs (created_at desc)`
  // One person can't post the same job twice.
  yield* sql`create unique index jobs_once
    on jobs (owner, lower(title), lower(company))`
})

const samples = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const sample = (
    title: string,
    company: string,
    location: string,
    kind: string,
    remote: boolean,
    salary_min: number | null,
    salary_max: number | null,
    description: string,
  ) => ({ title, company, location, kind, remote, salary_min, salary_max, description })
  const all = [
    sample("Lighthouse keeper", "North Coast Trust", "Skerry Point", "full-time", false, 32000, 38000,
      "Keep the lamp lit and the log honest.\n\nYou like quiet, weather and long books. A boat brings food and post on Tuesdays."),
    sample("Frontend engineer", "Paper Plane", "Lisbon", "full-time", true, 52000, 68000,
      "Build the forms people fill in every day, and make them kind.\n\nWe use Next.js and Effect."),
    sample("Night baker", "Crumb & Co", "Ghent", "part-time", false, null, null,
      "Start at two, done by eight. We teach you the sourdough."),
    sample("Map illustrator", "Fieldnotes Press", "Anywhere", "contract", true, 4000, 9000,
      "Draw twelve hand-made maps for a book about rivers. Three months."),
    sample("Bicycle mechanic", "Spoke Works", "Utrecht", "full-time", false, 29000, 35000,
      "Fix what people ride to work. Cargo bikes, mostly."),
    sample("Support engineer", "Tidewater", "Galway", "part-time", true, 24000, null,
      "Answer questions from people who run small shops, and fix what keeps coming up."),
  ]
  // A minute apart, so they keep this order.
  yield* Effect.forEach(all, (job, i) => {
    const created_at = new Date(Date.now() - i * 60_000)
    return sql`insert into jobs ${sql.insert({ ...job, created_at })}`
  }, { discard: true })
})

export const migrations = Migrator.fromRecord({
  "0001_sign_in": signIn,
  "0002_jobs": jobs,
  "0003_samples": samples,
})
