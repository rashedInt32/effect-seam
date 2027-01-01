// The starter app, examples/job-board, as a person gets it: copied out of the
// repo, installed, and driven in Chrome against a real Postgres.
//
//   STARTER_DATABASE=postgres://postgres@localhost:5432/postgres node e2e/starter.mjs
//     Makes two databases there, and drops them at the end. The app runs twice:
//     as it comes, and with DEMO=1. It uses the seam in this repo.
//   node e2e/starter.mjs --live https://the-demo.example
//     Only what a guest can do, against the live demo.
import { execFileSync, spawn } from "node:child_process"
import { createHmac, randomBytes } from "node:crypto"
import { cpSync, createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join, relative } from "node:path"
import { chromium } from "playwright-core"

const repo = new URL("..", import.meta.url).pathname
const results = []
const check = (name, pass, detail = "") => {
  results.push(pass)
  console.log(`${pass ? "PASS" : "FAIL"} starter: ${name}${pass || detail === "" ? "" : `  (${detail})`}`)
}
const UNKNOWN = "00000000-0000-4000-8000-000000000000"

// ---- in the browser ----

const openBrowser = () =>
  chromium.launch(process.env.SEAM_E2E_CHROME === undefined ? { channel: "chrome" } : { executablePath: process.env.SEAM_E2E_CHROME })

const person = async (browser, base) => {
  const context = await browser.newContext({ baseURL: base })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  const problems = []
  page.on("console", (message) => {
    // A page that isn't there is a 404, which Chrome reports as an error too.
    if (message.type() === "error" && !/status of 404|\[DOM\]/.test(message.text())) problems.push(message.text().slice(0, 300))
  })
  page.on("pageerror", (error) => problems.push(String(error).slice(0, 300)))
  // Deleting asks first. `answer.yes` is what this person says.
  const answer = { yes: true, asked: 0 }
  page.on("dialog", (dialog) => {
    answer.asked += 1
    return answer.yes ? dialog.accept() : dialog.dismiss()
  })
  return { context, page, problems, answer }
}
/** Waits until the page's own form is React's. The one in the header comes and goes. */
const started = (page) =>
  page.waitForFunction(() => Object.keys(document.querySelector("main form") ?? {}).some((key) => key.startsWith("__reactProps")))
const visit = async (page, path) => {
  await page.goto(path)
  await started(page)
}
const errorAt = (page, id) => page.locator("[data-slot=field]", { has: page.locator(`#${id}`) }).locator("[role=alert]").innerText()
const submit = (page) => page.click("main button[type=submit]")
const titles = async (page) => (await page.locator("main li a > span:first-child >> visible=true").allInnerTexts()).map((text) => text.split("\n")[0].trim())
const session = async (context) => (await context.cookies()).find((cookie) => cookie.name.endsWith("session_token"))

const JOB = { title: "Kite maker", company: "Upwind", location: "Tarifa", salaryMin: "900", salaryMax: "1200", description: "Make kites.\nFly them." }
const fill = async (page, job) => {
  for (const [id, value] of Object.entries(job)) await page.fill(`#${id}`, value)
}
const choose = async (page, name) => {
  await page.click("#kind")
  await page.getByRole("option", { name }).click()
}
const post = async (page, job) => {
  await visit(page, "/jobs/new")
  await fill(page, { ...JOB, ...job })
  await submit(page)
  await page.waitForURL(/\/jobs\/[0-9a-f-]{36}$/)
  await page.waitForSelector("main dl")
  return page.url().split("/").at(-1)
}

/** Calls an action as anyone can, with no page and no JavaScript: its id is in the app's public files. */
const callers = (base, dir) => {
  const { node } = JSON.parse(readFileSync(join(dir, ".next/server/server-reference-manifest.json"), "utf8"))
  return async (name, fields, headers = {}) => {
    const form = new FormData()
    form.append(`$ACTION_ID_${Object.entries(node).find(([, entry]) => entry.exportedName === name)[0]}`, "")
    for (const [key, value] of Object.entries({ to: "/", ...fields })) form.append(key, value)
    // An action answers at a page that uses it.
    const response = await fetch(`${base}${name === "saveJob" ? "/jobs/new" : "/sign-in"}`, { method: "POST", body: form, redirect: "manual", headers })
    await response.text()
    return response.status
  }
}
const cookieOf = async (context) => (await context.cookies()).map(({ name, value }) => `${name}=${value}`).join("; ")
const formSays = (page) => page.locator("main [role=alert]").last().innerText()

const anyone = async (browser, base) => {
  const { context, page } = await person(browser, base)
  await page.goto("/")
  await page.waitForSelector("main li")
  const all = await titles(page)
  check("the home page shows the sample jobs", ["Lighthouse keeper", "Support engineer"].every((title) => all.includes(title)), all.join(", "))
  const finds = {}
  for (const words of ["ghent baker", "lisbon frontend", "crumb co", "sourdough", "  baker  ", "remote part time"]) {
    await page.fill("input[name=q]", words)
    await page.waitForURL((url) => url.searchParams.get("q") === words.trim())
    await page.waitForFunction(() => document.querySelector("[role=search]").getAttribute("aria-busy") === "false")
    finds[words] = (await titles(page)).join()
  }
  check("a search takes words in any order, and looks at everything a job says",
    String(Object.values(finds)) === "Night baker,Frontend engineer,Night baker,Night baker,Night baker,Support engineer", JSON.stringify(finds))
  await page.fill("input[name=q]", "ghent")
  await page.press("input[name=q]", "Enter")
  await page.waitForURL(/q=ghent/)
  await page.waitForFunction(() => document.querySelectorAll("main li").length === 1)
  check("a search finds a job by its place", (await titles(page))[0] === "Night baker")
  await page.click("nav[aria-label='Kind of job'] >> text=Contract")
  await page.waitForSelector("text=No jobs match that.")
  check("the kind narrows the search, and nothing found says so", page.url().includes("q=ghent") && page.url().includes("kind=contract"), page.url())
  await page.click("header >> text=Job board")
  await page.waitForFunction(() => [...document.querySelectorAll("main li")].filter((item) => item.checkVisibility()).length >= 6)
  await page.locator("input[name=q]:visible").fill("lisbon")
  await page.keyboard.press("Enter")
  await page.waitForURL(/q=lisbon/)
  await page.waitForTimeout(300)
  check("a search leaves the keyboard in its box", (await page.evaluate(() => document.activeElement.name)) === "q")
  await page.click("header >> text=Job board")
  await page.waitForFunction(() => [...document.querySelectorAll("main li")].filter((item) => item.checkVisibility()).length >= 6)
  check("the search box is empty again with the whole list", (await page.locator("input[name=q]:visible").inputValue()) === "")
  for (const path of [`/jobs/${UNKNOWN}`, "/jobs/not-an-id", "/nowhere", "/?q=%00", "/?kind=hobby"]) {
    await page.goto(path)
    await page.waitForSelector("text=Nothing here")
  }
  check("an unknown job, a broken id and an unknown page say so", true)
  await page.goto("/jobs/new")
  await page.waitForSelector("h1 >> text=Sign in to post a job")
  check("a signed-out visitor who wants to post is asked to sign in, right there", page.url().endsWith("/jobs/new"))

  const list = await context.request.get("/api/jobs?q=ghent")
  const jobs = await list.json()
  check("/api/jobs answers the same search, and no owner", list.status() === 200 && jobs.length === 1 && jobs[0].title === "Night baker" && !("owner" in jobs[0]), JSON.stringify(jobs))
  check("/api/jobs may be cached for a minute", list.headers()["cache-control"]?.includes("s-maxage=60") === true, list.headers()["cache-control"])
  const wrong = await context.request.get("/api/jobs?kind=hobby")
  const body = await wrong.json()
  check("/api/jobs says what is wrong, in the app's own shape", wrong.status() === 400 && body.error === "invalidInput" && body.issues.length === 1, JSON.stringify(body))
  const nul = await context.request.get("/api/jobs?q=%00")
  check("a character the database can't keep is the sender's mistake", nul.status() === 400, String(nul.status()))
  const headers = (await context.request.get("/")).headers()
  check("no other site can put it in a frame", headers["content-security-policy"]?.includes("frame-ancestors 'none'") === true)
  await context.close()
}

const members = async (browser, base, sql) => {
  const ada = await person(browser, base)
  const email = `ada-${Date.now()}@example.com`
  const { page } = ada
  await visit(page, "/sign-up")
  await fill(page, { name: "Ada", email, password: "short" })
  await submit(page)
  await page.waitForSelector("main [role=alert]")
  check("a short password says so, and nothing typed is lost",
    (await errorAt(page, "password")) === "Must be at least 8 characters" && (await page.inputValue("#email")) === email && (await page.inputValue("#password")) === "short")
  await page.fill("#password", "correct horse")
  const strange = []
  for (const address of ["ada@example.c", "a..b@example.com"]) {
    await page.fill("#email", address)
    await submit(page)
    await page.waitForFunction(() => document.querySelector("#email").getAttribute("aria-invalid") === "true" && !document.querySelector("main button[type=submit]").disabled)
    strange.push(await errorAt(page, "email"), await page.getAttribute("#email", "aria-describedby"))
  }
  check("an address that only Better Auth refuses is said at its field, and tied to it", String(strange) === "Must be an email address,email-error,Must be an email address,email-error", strange.join(", "))
  await page.fill("#email", email)
  await submit(page)
  await page.waitForSelector("header >> text=Ada")
  const cookie = await session(ada.context)
  check("signing up signs you in, with a cookie no script can read", cookie?.httpOnly === true && cookie.secure === true && cookie.sameSite === "Lax", JSON.stringify({ ...cookie, value: "" }))

  const eve = await person(browser, base)
  await visit(eve.page, "/sign-up")
  await fill(eve.page, { name: "Eve", email: email.toUpperCase(), password: "correct horse" })
  await submit(eve.page)
  await eve.page.waitForSelector("main [role=alert]")
  check("a taken email is said at its field", (await errorAt(eve.page, "email")) === "Already taken")
  await eve.page.fill("#email", `eve-${Date.now()}@example.com`)
  await submit(eve.page)
  await eve.page.waitForSelector("header >> text=Eve")

  await visit(page, "/jobs/new")
  await fill(page, { ...JOB, company: "", salaryMax: "100" })
  await choose(page, "Contract")
  await page.getByRole("checkbox").click()
  const kept = async () => [await page.inputValue("#title"), await page.innerText("#kind"), await page.getByRole("checkbox").getAttribute("aria-checked"), await page.inputValue("#description")]
  const before = await kept()
  await submit(page)
  await page.waitForSelector("main [role=alert]")
  check("a job with a mistake keeps every field, in shadcn's own components", (await errorAt(page, "company")) === "Required" && String(await kept()) === String(before), String(await kept()))
  await page.fill("#company", JOB.company)
  await submit(page)
  await page.waitForFunction(() => document.body.innerText.includes("Must not be less than the minimum"))
  check("a rule of the app's own is said at its field too", (await errorAt(page, "salaryMax")) === "Must not be less than the minimum")
  await page.fill("#salaryMax", JOB.salaryMax)
  await submit(page)
  await page.waitForURL(/\/jobs\/[0-9a-f-]{36}$/)
  await page.waitForSelector("main dl")
  const id = page.url().split("/").at(-1)
  // A form sends its line breaks as two characters.
  const text = (await page.innerText("main")).replaceAll("\r", "")
  check("the job shows as it was typed", ["Kite maker", "Upwind · Tarifa · Remote", "Contract", "€900 to €1,200", "Make kites.\nFly them."].every((part) => text.includes(part)), text)
  check("its title is the page's", (await page.title()) === "Kite maker at Upwind · Job board", await page.title())
  await visit(page, "/jobs/new")
  await fill(page, { ...JOB, title: "kite MAKER" })
  await submit(page)
  await page.waitForSelector("main [role=alert]")
  check("the same job twice is refused", (await errorAt(page, "title")) === "You already posted this job")

  await page.goto(`/jobs/${id}`)
  await page.click("main >> text=Edit")
  await page.waitForURL("**/edit")
  await started(page)
  check("the edit form holds the job", (await page.inputValue("#title")) === "Kite maker" && (await page.innerText("#kind")).includes("Contract") && (await page.getByRole("checkbox").getAttribute("aria-checked")) === "true")
  await page.fill("#title", "Kite designer")
  await submit(page)
  await page.waitForURL(`**/jobs/${id}`)
  await page.waitForSelector("h1 >> text=Kite designer")
  check("an edit is saved", true)
  await page.click("main >> text=Edit")
  await page.waitForURL("**/edit")
  await page.waitForFunction(() => [...document.querySelectorAll("#title")].some((input) => input.checkVisibility()))
  const second = await page.locator("#title:visible").inputValue()
  await page.locator("#company:visible").fill("Upwind Kites")
  await page.locator("main button[type=submit]:visible").click()
  await page.waitForURL(`**/jobs/${id}`)
  await page.waitForSelector("main >> text=Upwind Kites")
  const [edited] = await sql`select title, company from jobs where id = ${id}`
  check("a second edit starts from the first, and doesn't undo it", second === "Kite designer" && edited.title === "Kite designer" && edited.company === "Upwind Kites", JSON.stringify([second, edited]))

  const tab = await ada.context.newPage()
  tab.setDefaultTimeout(20_000)
  await visit(tab, `/jobs/${id}/edit`)
  await tab.fill("#title", "Typed in the first tab")
  await tab.fill("#salaryMin", "5000")
  await sql`update jobs set company = 'Changed meanwhile' where id = ${id}`
  await ada.context.clearCookies({ name: /session_data/ })
  await submit(tab)
  await tab.waitForSelector("main [role=alert]")
  check("a job that changed in another tab takes nobody's text", (await errorAt(tab, "salaryMax")) === "Must not be less than the minimum" && (await tab.inputValue("#title")) === "Typed in the first tab")
  await tab.close()

  const dead = async () => {
    await sql`delete from session where "userId" = (select id from "user" where email = ${email})`
    // What the cookie itself says holds for 5 minutes. Without it the database is asked.
    await ada.context.clearCookies({ name: /session_data/ })
  }
  await page.goto("/jobs/new")
  await page.waitForFunction(() => [...document.querySelectorAll("main form")].some((form) => form.checkVisibility()))
  await page.locator("#title:visible").fill("Typed in a dead session")
  for (const id of ["company", "location", "description"]) await page.locator(`#${id}:visible`).fill("x")
  await dead()
  await page.locator("main button[type=submit]:visible").click()
  await page.waitForFunction(() => document.querySelector("main").innerText.includes("You are signed out."))
  check("a session the database forgot costs no text either", (await page.locator("#title:visible").inputValue()) === "Typed in a dead session" && page.url().endsWith("/jobs/new"), page.url())
  await visit(page, "/sign-in")
  await fill(page, { email, password: "correct horse" })
  await submit(page)
  await page.waitForSelector("header >> text=Ada")
  await page.goto("/")
  await page.waitForSelector("header >> text=Ada")
  check("signing in over an old cookie works, and lasts", true)

  const long = Array.from({ length: 40 }, () => "x".repeat(98)).join("\n")
  await post(page, { title: "Long one", description: long })
  check("the last of 4,000 characters fits, line breaks too", (await sql`select length(description) as size from jobs where title = 'Long one'`)[0].size === long.length)

  const cookies = await ada.context.cookies()
  await visit(page, "/jobs/new")
  await fill(page, { ...JOB, title: "Typed for long" })
  await ada.context.clearCookies()
  await submit(page)
  await page.waitForSelector("main [role=alert]")
  check("a session that ends while you type costs no text", (await formSays(page)).startsWith("You are signed out.") && (await page.inputValue("#title")) === "Typed for long", await formSays(page))
  await ada.context.addCookies(cookies)
  await submit(page)
  await page.waitForSelector("h1 >> text=Typed for long")
  check("and after signing in again the same form is sent", true)

  // Eve tries Ada's job: on the page, then by sending its id herself.
  await eve.page.goto(`/jobs/${id}`)
  await eve.page.waitForSelector("main dl")
  const buttons = await eve.page.locator("main button, main a").count()
  await eve.page.goto(`/jobs/${id}/edit`)
  await eve.page.waitForSelector("text=Nothing here")
  check("somebody else sees the job, and no way to change it", buttons === 0, `${buttons} buttons`)
  await visit(eve.page, "/jobs/new")
  await fill(eve.page, { ...JOB, title: "Taken over" })
  await eve.page.evaluate(([id]) => {
    document.querySelector("main form").append(Object.assign(document.createElement("input"), { type: "hidden", name: "id", value: id }))
  }, [id])
  await submit(eve.page)
  await eve.page.waitForSelector("text=Nothing here")
  const mine = await post(eve.page, { title: "Eve's own" })
  await eve.page.evaluate(([id]) => {
    document.querySelector("main form input[name=id]").value = id
  }, [id])
  await eve.page.click("main >> text=Delete")
  await eve.page.waitForSelector("text=Nothing here")
  const [row] = await sql`select title from jobs where id = ${id}`
  check("sending another person's job id changes and deletes nothing", row?.title === "Kite designer", JSON.stringify(row))
  await eve.page.goto(`/jobs/${mine}`)
  await eve.page.click("main >> text=Delete")
  await eve.page.waitForURL("**/")
  await eve.page.waitForSelector("main li")
  check("your own job can be deleted", !(await titles(eve.page)).includes("Eve's own"))

  const rows = await sql`select "ipAddress", "userAgent" from session`
  check("no session keeps an address or a browser", rows.length > 0 && rows.every((one) => !one.ipAddress && !one.userAgent), JSON.stringify(rows[0]))

  await page.click("header >> text=Sign out")
  await page.waitForSelector("header >> text=Sign in")
  check("signing out removes the cookie", (await session(ada.context)) === undefined)
  await visit(page, "/sign-in")
  const said = []
  for (let i = 0; i < 11; i++) {
    await fill(page, { email, password: i === 10 ? "correct horse" : `guess ${i}` })
    await submit(page)
    await page.waitForResponse((response) => response.request().method() === "POST")
    await page.waitForFunction(() => document.querySelector("main button[type=submit]")?.disabled === false)
    said.push(await page.locator("main [role=alert]").last().innerText())
  }
  check("a wrong password says no more than that", said.slice(0, 10).every((words) => words === "Wrong email or password"), said.join(" | "))
  check("after ten tries even the right one has to wait", said[10] === "Too many tries. Wait 15 minutes.", said[10])
  const elsewhere = await browser.newContext({ baseURL: base, extraHTTPHeaders: { "x-real-ip": "203.0.113.7" } })
  const other = await elsewhere.newPage()
  await visit(other, "/sign-in")
  await fill(other, { email, password: "correct horse" })
  await submit(other)
  await other.waitForSelector("header >> text=Ada")
  check("the same person signs in from another address meanwhile", true)
  await elsewhere.close()
  const kept2 = await sql`select what from tries`
  check("what is counted holds no address and no email", kept2.length > 0 && kept2.every(({ what }) => /^[\w-]{43}$/.test(what)), JSON.stringify(kept2[0]))
  await sql`update tries set since = since - interval '16 minutes'`
  await submit(page)
  await page.waitForSelector("header >> text=Ada")
  check("and then it works", true)
  const problems = [...ada.problems, ...eve.problems]
  check("the browser logs no problem", problems.length === 0, problems.slice(0, 2).join(" | "))
  await Promise.all([ada.context.close(), eve.context.close()])
}

/**
 * The way a person goes: one address, and from there only clicks and keys. A
 * page that is opened by its address starts afresh, and hides what Next.js kept.
 */
const byHand = async (browser, base, demo) => {
  const who = demo ? "demo, by hand" : "by hand"
  const { answer, context, page, problems } = await person(browser, base)
  await page.setViewportSize({ width: 375, height: 740 })
  const heading = (text) => page.waitForSelector(`h1:visible >> text="${text}"`)
  const seen = (id) => page.locator(`#${id}:visible`)
  const count = (n) => page.waitForFunction((n) => [...document.querySelectorAll("main li")].filter((item) => item.checkVisibility()).length === n, n)
  const press = (text) => page.locator("main button:visible", { hasText: text }).click()
  const title = `By hand ${Date.now()}`
  await page.goto("/")
  await count(6)
  await page.click("header >> text=Post a job")
  await heading("Sign in to post a job")
  if (demo) await press("Try it as a guest")
  else {
    await page.click("main a:visible >> text=Sign up")
    await heading("Sign up")
    await seen("name").fill("Hal")
    await seen("email").fill(`hal-${Date.now()}@example.com`)
    await seen("password").fill("correct horse")
    await press("Sign up")
  }
  await heading("Post a job")
  check(`${who}: Post a job, sign in, and the form is there`, page.url().endsWith("/jobs/new") && (await seen("title").count()) === 1, page.url())
  for (const [id, value] of Object.entries({ ...JOB, title })) await seen(id).fill(value)
  await press("Post the job")
  await heading(title)
  await page.click("header >> text=Job board")
  await count(7)
  check(`${who}: the new job is first in the list`, (await titles(page))[0] === title, (await titles(page)).join(", "))
  await page.click("header >> text=Post a job")
  await heading("Post a job")
  check(`${who}: and Post a job opens the form again`, (await seen("title").inputValue()) === "", await seen("title").inputValue())
  await page.click("header >> text=Job board")
  await count(7)

  const box = page.locator("input[name=q]:visible")
  await box.click()
  await page.keyboard.type("ba", { delay: 60 })
  await page.waitForTimeout(600)
  const two = (await titles(page)).length
  await page.keyboard.type("k", { delay: 60 })
  await count(1)
  check(`${who}: the third letter starts the search, with no Enter`, two === 7 && (await titles(page))[0] === "Night baker" && page.url().endsWith("?q=bak"), `${two}, ${await titles(page)}, ${page.url()}`)
  await page.keyboard.type("er", { delay: 60 })
  await page.waitForURL(/q=baker$/)
  await count(1)
  const typed = await box.inputValue()
  for (let i = 0; i < 5; i++) await page.keyboard.press("Backspace", { delay: 40 })
  await count(7)
  check(`${who}: no letter is lost, and an empty box shows every job`, typed === "baker" && (await box.inputValue()) === "" && new URL(page.url()).search === "", `${typed} ${page.url()}`)
  await page.keyboard.type("zzz")
  await page.waitForSelector("text=No jobs match that.")
  await box.fill("")
  await count(7)
  check(`${who}: also when it is cleared at once`, true)
  await page.keyboard.type("lis")
  await count(1)
  await page.click("main li a:visible")
  await heading("Frontend engineer")
  await page.goBack()
  await count(1)
  check(`${who}: Back from a job shows the search as it was`, (await box.inputValue()) === "lis", await box.inputValue())
  await page.click("header >> text=Job board")
  await count(7)
  check(`${who}: and Job board shows every job, with an empty box`, (await box.inputValue()) === "", await box.inputValue())

  await page.click(`main li a:visible >> text=${title}`)
  await heading(title)
  await page.click("main a:visible >> text=Edit")
  await heading("Edit a job")
  await seen("company").fill("By hand Ltd")
  await press("Save")
  await page.waitForSelector("main p:visible >> text=By hand Ltd")
  answer.yes = false
  await press("Delete")
  await page.waitForTimeout(500)
  const stayed = answer.asked === 1 && (await page.locator(`h1:visible >> text="${title}"`).count()) === 1
  answer.yes = true
  await press("Delete")
  await count(6)
  check(`${who}: a job can be edited, and deleting asks first`, stayed && answer.asked === 2, `${stayed} ${answer.asked}`)
  await page.goBack()
  await page.waitForSelector("main:visible >> text=Nothing here")
  check(`${who}: Back doesn't bring a deleted job back`, true)

  await page.click("header >> text=Post a job")
  await heading("Post a job")
  const word = "W".repeat(80)
  for (const [id, value] of Object.entries({ ...JOB, title: word, salaryMin: "45.000", salaryMax: "€52,000", description: `https://example.com/${"a".repeat(150)}` })) await seen(id).fill(value)
  await press("Post the job")
  await heading(word)
  const width = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  const onJob = await width()
  const money = await page.locator("main dl:visible").innerText()
  check(`${who}: a salary is read as people write it`, money.includes("€45,000 to €52,000"), money)
  await page.click("header >> text=Job board")
  await count(7)
  check(`${who}: a long word fits on a phone, on its page and in the list`, onJob <= 0 && (await width()) <= 0, `${onJob} ${await width()}`)
  await page.locator("main li a:visible").first().click()
  await heading(word)
  await press("Delete")
  await count(6)
  await page.click("header >> text=Sign out")
  await page.waitForSelector("header >> text=Sign in")
  await page.click("header >> text=Post a job")
  await heading("Sign in to post a job")
  check(`${who}: after signing out it asks again`, true)
  check(`${who}: the browser logs no problem`, problems.length === 0, problems.slice(0, 2).join(" | "))
  await context.close()
}

/** What a stranger with a script would try. */
const strangers = async (base, dir, sql, secret) => {
  const call = callers(base, dir)
  const at = performance.now()
  const evil = `${"@.".repeat(50_000)} a`
  const waits = await Promise.all([
    call("signIn", { email: evil, password: "x" }),
    call("signUp", { name: "x", email: evil, password: "long enough" }),
    new Promise((resolve) => setTimeout(resolve, 50)).then(() => fetch(`${base}/api/jobs`)).then((response) => response.status),
  ])
  const took = Math.round(performance.now() - at)
  check("a crafted address can't hold up the server", took < 3000 && waits[2] === 200, `${took} ms`)
  const away = await Promise.all(["//evil.example", "https://evil.example", "/\\evil.example", "javascript:alert(1)"].map((to) =>
    call("signUp", { to, name: "x", email: `away-${Math.random()}@example.com`, password: "correct horse" })))
  check("a sign-in can't be made to lead to another site", away.every((status) => status === 200), away.join(" "))
  const nul = await call("signUp", { name: "a\0b", email: "nul@example.com", password: "correct horse" })
  check("a name the database can't keep is refused before it gets there", nul === 200 && (await sql`select 1 from tries where false`).length === 0 && (await sql`select 1 from "user" where email = 'nul@example.com'`).length === 0, String(nul))
  const email = `many-${Date.now()}@example.com`
  const statuses = await Promise.all(Array.from({ length: 10 }, () => call("signUp", { name: "Many", email, password: "correct horse" })))
  check("ten sign-ups at once with one address make one account, and no error",
    (await sql`select 1 from "user" where email = ${email}`).length === 1 && statuses.every((status) => status < 400), statuses.join(" "))
  // The count for everyone together goes up only for a guess that was within the count for one visitor.
  const scramble = (text) => createHmac("sha256", secret).update(text).digest("base64url")
  const from = { "x-real-ip": "203.0.113.9" }
  const checked = async () => (await sql`select count from tries where what = ${scramble(`sign-in to ${email}`)}`)[0]?.count ?? 0
  const guess = (i) => call("signIn", { email, password: `guess ${i}` }, from)
  const tries = await Promise.all(Array.from({ length: 40 }, (_, i) => guess(i)))
  const right = await call("signIn", { email, password: "correct horse" }, from)
  check("of forty guesses at once exactly ten are checked, and then the right one waits too",
    (await checked()) === 10 && right === 200 && tries.every((status) => status === 200), `${await checked()}, right one ${right}`)
  const network = await Promise.all(Array.from({ length: 30 }, (_, i) => call("signIn", { email, password: `guess ${i}` }, { "x-real-ip": `2001:db8:7:${i.toString(16)}::${i + 1}` })))
  check("thirty addresses of one IPv6 network count as one visitor", (await checked()) === 20 && network.every((status) => status === 200), String(await checked()))
}

const guestIn = async (browser, base) => {
  const guest = await person(browser, base)
  await visit(guest.page, "/sign-in")
  await guest.page.click("text=Try it as a guest")
  await guest.page.waitForSelector("header >> text=Guest")
  return guest
}

/** What holds in the demo, checked as a guest can. */
const guests = async (browser, base) => {
  const { context, page } = await person(browser, base)
  await page.goto("/sign-up")
  await page.waitForSelector("text=Try it as a guest")
  check("demo: nobody is asked for an email", (await page.locator("main input:not([type=hidden])").count()) === 0)
  check("demo: search engines stay out", (await (await context.request.get("/")).text()).includes("noindex"))
  await context.close()
  const [one, two] = await Promise.all([guestIn(browser, base), guestIn(browser, base)])
  const id = await post(one.page, { title: "A guest's job" })
  await one.page.goto("/")
  await one.page.waitForSelector("main li")
  const own = await titles(one.page)
  await two.page.goto("/")
  await two.page.waitForSelector("main li")
  const other = await titles(two.page)
  await two.page.goto(`/jobs/${id}`)
  await two.page.waitForSelector("text=Nothing here")
  const api = await (await one.context.request.get("/api/jobs")).json()
  check("demo: a guest sees their job, and no other guest does, on the pages or in /api/jobs",
    own.includes("A guest's job") && !other.includes("A guest's job") && api.every((job) => job.id !== id), JSON.stringify([own, other]))
  for (let i = 2; i <= 20; i++) await post(one.page, { title: `Job ${i}` })
  await visit(one.page, "/jobs/new")
  await fill(one.page, { ...JOB, title: "Job 21" })
  await submit(one.page)
  await one.page.waitForSelector("main [role=alert]")
  const refused = await one.page.locator("main [role=alert]").last().innerText()
  check("demo: the 21st job is refused", refused === "A guest can have 20 jobs. Delete one first.", refused)
  const problems = [...one.problems, ...two.problems]
  check("demo: the browser logs no problem", problems.length === 0, problems.slice(0, 2).join(" | "))
  return { one, two }
}

// ---- the live demo ----

const live = async (base) => {
  const browser = await openBrowser()
  try {
    const time = async () => {
      const at = performance.now()
      await (await fetch(base)).text()
      return Math.round(performance.now() - at)
    }
    const first = await time()
    const later = []
    for (let i = 0; i < 10; i++) later.push(await time())
    console.log(`INFO starter: the home page took ${first} ms the first time, then ${later.sort((a, b) => a - b)[5]} ms`)
    await anyone(browser, base)
    for (const { context, page } of Object.values(await guests(browser, base))) {
      await page.goto("/")
      await page.click("header >> text=Sign out")
      await page.waitForSelector("header >> text=Sign in")
      await context.close()
    }
  } catch (error) {
    check("it ran to its end", false, String(error).slice(0, 600))
  } finally {
    await browser.close()
  }
}

// ---- on this machine ----

const quiet = { NEXT_TELEMETRY_DISABLED: "1", NO_COLOR: "1" }
const sh = (command, args, cwd, settings = {}) =>
  execFileSync(command, args, { cwd, env: { ...process.env, ...quiet, ...settings }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
const shAsync = (command, args, cwd, settings = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...quiet, ...settings }, stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    child.stdout.on("data", (data) => (out += data))
    child.stderr.on("data", (data) => (out += data))
    child.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(out.slice(-4000)))))
  })

const local = async (admin) => {
  const work = mkdtempSync(join(tmpdir(), "seam-starter-"))
  const app = join(work, "app")
  const demo = join(work, "demo")
  const servers = []
  const pools = []
  const names = ["app", "demo"].map((name) => `seam_starter_${name}_${randomBytes(4).toString("hex")}`)
  let root
  try {
    // 1. Install, with this repo's seam in place of the published one. Only the
    // files git would commit are copied, so nobody's own settings come along.
    const example = join(repo, "examples/job-board")
    for (const file of sh("git", ["ls-files", "--cached", "--others", "--exclude-standard"], example).split("\n").filter(Boolean)) {
      mkdirSync(dirname(join(app, file)), { recursive: true })
      cpSync(join(example, file), join(app, file))
    }
    sh("npm", ["run", "build"], repo)
    const packed = sh("npm", ["pack", "--json", "--pack-destination", work], repo)
    const [{ filename }] = JSON.parse(packed.slice(packed.indexOf("[")))
    await shAsync("npm", ["install", "--no-audit", "--no-fund", join(work, filename)], app)
    check("it installs", true)

    // 2. Two empty databases.
    const { Pool } = createRequire(join(app, "package.json"))("pg")
    const open = (connectionString) => {
      const pool = new Pool({ connectionString, max: 2 })
      pool.on("error", () => {})
      pools.push(pool)
      const sql = async (parts, ...values) => (await pool.query(parts.reduce((text, part, i) => `${text}$${i}${part}`), values)).rows
      return Object.assign(sql, { run: (text) => pool.query(text) })
    }
    root = open(admin)
    const urls = names.map((name) => Object.assign(new URL(admin), { pathname: `/${name}` }).href)
    for (const name of names) await root.run(`create database ${name}`)
    const [sql, demoSql] = urls.map(open)
    const secret = randomBytes(32).toString("base64url")
    const settings = urls.map((DATABASE_URL, i) => ({ DATABASE_URL, BETTER_AUTH_SECRET: secret, ...(i === 1 ? { DEMO: "1" } : {}) }))
    const first = sh("npm", ["run", "migrate"], app, settings[0])
    const again = sh("npm", ["run", "migrate"], app, settings[0])
    sh("npm", ["run", "migrate"], app, settings[1])
    check("the tables are made once", first.includes("Ran sign_in, jobs, samples.") && again.includes("up to date"), first + again)
    const wants = sh(process.execPath, ["--input-type=module", "-e", `
      import { betterAuth } from "better-auth"
      import { getMigrations } from "better-auth/db/migration"
      import { anonymous } from "better-auth/plugins"
      import { Pool } from "pg"
      const database = new Pool({ connectionString: process.env.DATABASE_URL })
      const auth = betterAuth({ database, secret: process.env.BETTER_AUTH_SECRET, baseURL: "http://localhost", emailAndPassword: { enabled: true }, plugins: [anonymous()] })
      const { toBeAdded, toBeCreated } = await getMigrations(auth.options)
      console.log(JSON.stringify([toBeAdded, toBeCreated].map((list) => list.map((table) => table.table))))
      await database.end()`], app, settings[0])
    check("the sign-in tables are what Better Auth wants", wants.trim().endsWith("[[],[]]"), wants.slice(-300))

    // 3. What a person runs, then both builds.
    await shAsync("npm", ["run", "typecheck"], app)
    check("it typechecks", true)
    const tests = await shAsync("npm", ["test"], app)
    check("its own tests pass", /Tests\s+\d+ passed/.test(tests), tests.slice(-300))
    cpSync(app, demo, { recursive: true, filter: (path) => relative(app, path) !== ".next", verbatimSymlinks: true })
    await Promise.all([app, demo].map((dir, i) => shAsync("npm", ["run", "build"], dir, settings[i])))
    check("it builds", true)

    // 4. Serve both.
    const start = async (dir, settings, mode = "start") => {
      const port = 4300 + Math.floor(Math.random() * 600)
      const log = join(dir, `${mode}.log`)
      const child = spawn(join(dir, "node_modules/.bin/next"), [mode, "-p", String(port)], {
        cwd: dir, env: { ...process.env, ...quiet, ...settings }, stdio: ["ignore", "pipe", "pipe"], detached: true,
      })
      const sink = createWriteStream(log)
      child.stdout.pipe(sink)
      child.stderr.pipe(sink)
      servers.push(child)
      const base = `http://localhost:${port}`
      for (let i = 0; i < 120; i++) {
        // A route first, on purpose: then the app's services run on the routes' copy of Effect, and the pages have another.
        if (await fetch(`${base}/api/jobs`).then((r) => r.ok, () => false)) break
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
      return { base, log: () => readFileSync(log, "utf8") }
    }
    const [plain, guest] = await Promise.all([start(app, settings[0]), start(demo, settings[1])])

    // 5. Drive both.
    const browser = await openBrowser()
    const part = (name, run) => run.catch((error) => check(`${name} ran to its end`, false, String(error).split("\n").slice(0, 4).join(" ")))
    const demoOnServer = async () => {
      await byHand(browser, guest.base, true)
      const { one, two } = await guests(browser, guest.base)
      const people = await demoSql`select email from "user"`
      check("demo: no email is kept", people.length === 3 && people.every(({ email }) => email.endsWith(".invalid")), JSON.stringify(people))

      const ends = await demoSql`select "expiresAt" - now() <= interval '1 day' as soon from session`
      check("demo: a guest is signed out after a day", ends.length >= 2 && ends.every(({ soon }) => soon))

      // The other sign-in actions are still in the build. They have to refuse by themselves.
      const call = callers(guest.base, demo)
      const mallory = { name: "Mallory", email: "mallory@example.com", password: "correct horse" }
      const sent = [await call("signUp", mallory), await call("signIn", mallory)]
      const traces = await demoSql`select (select count(*)::int from "user" where email like 'mallory%') as users, (select count(*)::int from tries where what like '%mallory%') as tries`
      check("demo: an email sent past the page is refused, and not kept", String(sent) === "200,200" && traces[0].users === 0 && traces[0].tries === 0, JSON.stringify([sent, traces]))

      const cookie = await cookieOf(two.context)
      // The newest of those with no job. An earlier one went by hand.
      const [{ id: twoId }] = await demoSql`select id from "user" where id not in (select owner from jobs where owner is not null) order by "createdAt" desc`
      const rush = await Promise.all(Array.from({ length: 60 }, (_, i) => call("saveJob", { ...JOB, kind: "contract", title: `Rush ${i}` }, { cookie })))
      const [{ count }] = await demoSql`select count(*)::int as count from jobs where owner = ${twoId}`
      check("demo: sixty jobs at once stop at twenty", count === 20 && rush.every((status) => status < 400), `${count}, ${[...new Set(rush)]}`)
      await visit(two.page, "/sign-in")
      await two.page.click("text=Try it as a guest")
      await two.page.waitForURL("**/")
      await two.page.waitForSelector("header >> text=Guest")
      check("demo: a guest who starts again stays who they are", true)
      await visit(two.page, "/jobs/new")
      await fill(two.page, { ...JOB, title: "Too late" })
      await demoSql`delete from "user" where id = ${twoId}`
      await submit(two.page)
      await two.page.waitForSelector("main [role=alert]")
      check("demo: a guest who was forgotten keeps their text", (await formSays(two.page)).startsWith("You are signed out.") && (await two.page.inputValue("#title")) === "Too late", await formSays(two.page))

      const crowd = (ago) => demoSql`insert into "user" ("id", "name", "email", "emailVerified", "updatedAt", "createdAt", "isAnonymous")
        select ${ago} || n, 'Guest', ${ago} || n || '@crowd.invalid', false, now(), now() - ${ago}::interval, true from generate_series(1, 1000) as n`
      const from = { "x-real-ip": "203.0.113.50" }
      await crowd("10 minutes")
      const full = (await call("signInAsGuest", {}, from)) === 200
      await demoSql`update "user" set "createdAt" = now() - interval '2 hours' where email like '%@crowd.invalid'`
      const room = (await call("signInAsGuest", {}, from)) === 303
      check("demo: a crowd closes it for an hour at most", full && room, `${full} ${room}`)
      await demoSql`delete from "user" where email like '%@crowd.invalid'`

      const before = (await demoSql`select count(*)::int as count from "user"`)[0].count
      const flood = await Promise.all(Array.from({ length: 50 }, () => call("signInAsGuest", {}, { "x-real-ip": "203.0.113.5" })))
      const made = (await demoSql`select count(*)::int as count from "user"`)[0].count - before
      check("demo: one address can't make guests without end", made === 20 && flood.every((status) => status < 400), `${made} made, ${[...new Set(flood)]}`)

      const [{ id }] = await demoSql`select owner as id from jobs where title = 'Job 2'`
      await demoSql`update "user" set "createdAt" = now() - interval '25 hours' where id = ${id}`
      const late = await guestIn(browser, guest.base)
      let left = []
      for (let i = 0; i < 20; i++) {
        left = await demoSql`select 1 from jobs where owner = ${id}`
        if (left.length === 0) break
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      const samples = await demoSql`select 1 from jobs where owner is null`
      check("demo: a guest's jobs go after a day, and the samples stay", left.length === 0 && samples.length === 6, `${left.length} left, ${samples.length} samples`)
      check("demo: and another address still can", true)
      await Promise.all([one, two, late].map(({ context }) => context.close()))
    }
    try {
      // By itself, since it counts the jobs in the list.
      await part("a person by hand", byHand(browser, plain.base, false))
      await Promise.all([
        part("a visitor", anyone(browser, plain.base)),
        part("a member", members(browser, plain.base, sql)),
        part("a stranger", strangers(plain.base, app, sql, secret)),
        part("the demo", demoOnServer()),
      ])
      // Better Auth logs the sign-ups that came second when ten raced for one address.
      const logged = `${plain.log()}${guest.log()}`.split("\n").filter((line) => /error/i.test(line) && !/user_email_key|^ *severity:/.test(line))
      check("the servers log no errors", logged.length === 0, logged.slice(0, 3).join(" | "))

      // 6. A query that is stuck, then a database that goes away and comes back.
      const holder = await new Pool({ connectionString: urls[0], max: 1 }).connect()
      await holder.query("begin; lock table jobs in access exclusive mode")
      const stuckAt = performance.now()
      const stuck = (await fetch(`${plain.base}/api/jobs?q=stuck`)).status
      const waited = Math.round((performance.now() - stuckAt) / 1000)
      await holder.query("rollback")
      holder.release(true)
      const freed = (await fetch(`${plain.base}/api/jobs?q=freed`)).status
      check("a stuck query ends in an error after ten seconds, and the next one works", stuck === 500 && waited <= 13 && freed === 200, `${stuck} after ${waited} s, then ${freed}`)

      const writer = await person(browser, plain.base)
      await visit(writer.page, "/sign-up")
      await fill(writer.page, { name: "Wes", email: `wes-${Date.now()}@example.com`, password: "correct horse" })
      await submit(writer.page)
      await writer.page.waitForSelector("header >> text=Wes")
      await visit(writer.page, "/jobs/new")
      await fill(writer.page, { ...JOB, title: "Written for long" })
      const { page } = await person(browser, plain.base)
      await root.run(`alter database ${names[0]} allow_connections false`)
      await root`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${names[0]}`
      await submit(writer.page)
      await writer.page.waitForSelector("main [role=alert]")
      check("a job sent while the database is gone keeps its text", (await formSays(writer.page)).startsWith("Something is wrong on our side.") && (await writer.page.inputValue("#title")) === "Written for long", await formSays(writer.page))
      const comer = await person(browser, plain.base)
      await visit(comer.page, "/sign-up")
      await fill(comer.page, { name: "Cy", email: "cy@example.com", password: "correct horse" })
      await submit(comer.page)
      await comer.page.waitForSelector("main [role=alert]")
      check("so does a sign-up", (await formSays(comer.page)).startsWith("Something is wrong on our side.") && (await comer.page.inputValue("#email")) === "cy@example.com", await formSays(comer.page))
      await page.goto("/")
      await page.waitForSelector("text=Something went wrong")
      const seen = await page.innerText("body")
      const api = await fetch(`${plain.base}/api/jobs?q=new`)
      const said = await api.text()
      check("without its database, a page says sorry and the API answers JSON, with no detail",
        api.status === 500 && said === `{"error":"Something went wrong"}` && !/sql|postgres|terminat|accepting/i.test(seen), `${api.status} ${said} ${seen}`)
      await root.run(`alter database ${names[0]} allow_connections true`)
      await page.getByRole("button", { name: "Try again" }).click()
      await page.waitForSelector("main li")
      check("and when it is back, Try again works", true)
      await submit(writer.page)
      await writer.page.waitForSelector("h1 >> text=Written for long")
      check("and the kept job is sent", true)

      // 7. What a person sees while they build on it: every page, by address and by click.
      const dev = await start(app, settings[0], "dev")
      const maker = await person(browser, dev.base)
      const walk = async () => {
        await visit(maker.page, "/sign-up")
        await fill(maker.page, { name: "Mo", email: `mo-${Date.now()}@example.com`, password: "correct horse" })
        await submit(maker.page)
        await maker.page.waitForSelector("header >> text=Mo")
        const id = await post(maker.page, { title: "Dev job" })
        for (const path of ["/", `/jobs/${id}`, `/jobs/${id}/edit`, "/jobs/new", "/sign-in"]) {
          await maker.page.goto(path)
          await maker.page.waitForSelector("main h1, main li")
        }
        for (const [click, shows] of [["Job board", "main li"], ["Dev job", "main dl"], ["Edit", "main #title"], ["Post a job", "h1 >> text=Post a job"], ["Job board", "main li"], ["Night baker", "h1 >> text=Night baker"]]) {
          await maker.page.locator(`a:visible >> text=${click}`).first().click()
          await maker.page.waitForSelector(shows)
          // Next.js checks a page a moment after it shows.
          await maker.page.waitForTimeout(700)
        }
      }
      await part("a walk in next dev", walk())
      const shown = [...maker.problems, ...dev.log().split("\n").filter((line) => /error/i.test(line) && !/ƒ \w+\(/.test(line))]
      check("next dev shows no error on any page", shown.length === 0, shown.slice(0, 2).join(" | "))
    } finally {
      await browser.close()
    }
  } catch (error) {
    check("it ran to its end", false, String(error?.stderr || error?.stdout || error).slice(-1500))
  } finally {
    for (const child of servers) {
      try {
        process.kill(-child.pid, "SIGTERM")
      } catch {}
    }
    if (root !== undefined) for (const name of names) await root.run(`drop database if exists ${name} with (force)`).catch((error) => console.error(String(error)))
    await Promise.all(pools.map((pool) => pool.end()))
    if (process.argv.includes("--keep")) console.log(`INFO starter: kept ${work}`)
    else rmSync(work, { recursive: true, force: true })
  }
}

const liveAt = process.argv.indexOf("--live")
if (liveAt !== -1) await live(process.argv[liveAt + 1])
else if (process.env.STARTER_DATABASE === undefined) throw new Error("Set STARTER_DATABASE to a Postgres this may make databases in")
else await local(process.env.STARTER_DATABASE)
console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`)
process.exit(results.length > 0 && results.every(Boolean) ? 0 : 1)
