// The forms scenario of run.mjs: useActionForm and Form.invalid in a real
// browser, on plain HTML, Radix and Base UI fields. SPEC criteria 50 to 52.
//
// It drives the Chrome that is installed, which GitHub's runners have too.
// SEAM_E2E_CHROME names another browser's executable.
import { chromium } from "playwright-core"

const KINDS = ["native", "radix", "base"]
const AVATAR = { name: "me-and-my-cat.png", mimeType: "image/png", buffer: Buffer.from("x") }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const fields = (page, kind) => {
  const native = kind === "native"
  const at = (id) => page.getByTestId(id)
  const on = async (id) => native ? at(id).isChecked() : (await at(id).getAttribute("aria-checked")) === "true"
  const which = async (prefix, all) => (await Promise.all(all.map(async (v) => (await on(`${prefix}-${v}`)) ? v : ""))).join("")
  return {
    /** What a person sees in the form. */
    shown: async () => ({
      email: await page.inputValue("#email"),
      age: await page.inputValue("#age"),
      bio: await page.inputValue("#bio"),
      plan: native ? await at("plan").inputValue() : (await at("plan").innerText()).trim(),
      size: await which("size", ["s", "m", "l"]),
      news: await on("news"),
      tags: await which("tag", ["a", "b", "c"]),
      dark: await on("dark"),
      password: await page.inputValue("#password"),
      answer: await page.inputValue("#answer"),
      avatar: await page.locator("#avatar").evaluate((input) => input.files[0]?.name ?? null),
    }),
    plan: async (value) => {
      if (native) return at("plan").selectOption(value)
      await at("plan").click()
      await page.getByRole("option", { name: value }).click()
    },
  }
}

/** Waits until the form is React's. Dev hydrates late. */
const started = (page) =>
  page.waitForFunction(() => Object.keys(document.querySelector("form") ?? {}).some((key) => key.startsWith("__reactProps")))

/** What the server read, in the shape `shown` has. It never sends a password or the answer. */
const asShown = (read) => ({ ...read, age: String(read.age), tags: (read.tags ?? []).join("") })
const readable = ({ answer: _answer, ...shown }) => shown

/** Submits, and waits until the action answered and the button works again. */
const submit = async (page, starts, button = "#go") => {
  await page.click(button)
  await page.waitForFunction(
    ([starts]) => document.querySelector("#result").textContent.startsWith(starts) && !document.querySelector("#go").disabled,
    [starts],
  )
  // A reset or a late effect would show by now.
  await page.waitForTimeout(100)
}
const readBack = async (page) => JSON.parse((await page.innerText("#result")).slice("Success:".length))
const focusedId = (page) => page.evaluate(() => document.activeElement.dataset.testid || document.activeElement.id || document.activeElement.tagName)

const withScript = async ({ open, base, kind, say }) => {
  const { page, problems } = await open()
  const { plan, shown } = fields(page, kind)
  await page.goto(`${base}/${kind}`)
  await started(page)
  const fresh = await shown()
  await page.fill("#email", "busy@x")
  await page.fill("#age", "abc")
  await page.fill("#bio", "one two")
  await plan("pro")
  for (const id of ["size-m", "news", "tag-a", "tag-c", "dark"]) await page.getByTestId(id).click()
  await page.fill("#password", "hunter22")
  await page.fill("#answer", "blue42")
  await page.setInputFiles("#avatar", AVATAR)

  const keeps = async (what, tag) => {
    const before = await shown()
    await submit(page, `Failure:${tag}`)
    const after = await shown()
    say("50", `${kind}: ${what} keeps every field`, same(before, after), same(before, after) ? "" : JSON.stringify([before, after]))
  }
  await keeps("bad input", "InvalidInput")
  say("50", `${kind}: and shows its message`, (await page.innerText("#age-error")) === "Must be a number", await page.innerText("#age-error"))
  say("51", `${kind}: the focus goes to the wrong field`, (await focusedId(page)) === "age", await focusedId(page))
  await page.fill("#age", "41")
  await keeps("a declared error, as a second failure,", "Busy")
  say("51", `${kind}: with no wrong field, the focus stays on the button`, (await focusedId(page)) === "go", await focusedId(page))
  await page.fill("#email", "taken@x")
  await keeps("Form.invalid", "InvalidInput")
  say("50", `${kind}: and its message is on the field it names`, (await page.innerText("#email-error")) === "Already taken")
  await page.fill("#email", "size@x")
  await submit(page, "Failure:InvalidInput")
  say("51", `${kind}: the focus goes into a wrong group`, /^size-[sm]$/.test(await focusedId(page)), await focusedId(page))
  await page.fill("#email", "closed@x")
  await submit(page, "Failure:InvalidInput")
  say("50", `${kind}: a message for the whole form shows`, (await page.innerText("#whole")) === "Closed today")

  await page.fill("#email", "ok@x")
  const full = readable(await shown())
  await submit(page, "Success:")
  const read = asShown(await readBack(page))
  say("50", `${kind}: what is sent is what was shown`, same(Object.keys(full).map((key) => read[key]), Object.values(full)), JSON.stringify(read))
  say("51", `${kind}: a success clears the form`, same(await shown(), fresh), JSON.stringify(await shown()))
  say("51", `${kind}: and the focus is on the button again`, (await focusedId(page)) === "go", await focusedId(page))

  await page.fill("#email", "again@x")
  const second = readable(await shown())
  await page.click("#go")
  await page.waitForFunction(() => document.querySelector("#result").textContent.includes("again@x"))
  const readAgain = { password: "", ...asShown(await readBack(page)) }
  say("51", `${kind}: after that, what is sent is still what is shown`, same(Object.keys(second).map((key) => readAgain[key]), Object.values(second)),
    JSON.stringify([second, readAgain]))
  if (kind === "native") {
    await page.fill("#email", "via@x")
    await page.click("#via")
    await page.waitForFunction(() => document.querySelector("#result").textContent.includes("via@x"))
    say("50", "native: the pressed button sends its name and value", (await readBack(page)).via === "second")
  }
  say("50", `${kind}: the browser logs no problem`, problems.length === 0, problems.join(" | "))
}

/** Types into the fields that work before JavaScript does, in every library: the text ones. */
const typeText = async (page) => {
  await page.fill("#email", "someone@x")
  await page.fill("#age", "abc")
  await page.fill("#bio", "three four")
  await page.fill("#password", "hunter22")
  await page.fill("#answer", "blue42")
  await page.setInputFiles("#avatar", AVATAR)
}
const text = async (page) => [await page.inputValue("#email"), await page.inputValue("#age"), await page.inputValue("#bio")]
const TYPED = ["someone@x", "abc", "three four"]

const withoutScript = async ({ open, base, kind, say }) => {
  const { page } = await open({ javaScriptEnabled: false })
  await page.goto(`${base}/${kind}`)
  await typeText(page)
  if (kind === "native") {
    await page.fill("#undeclared", "nobody-asked")
    await page.getByTestId("plan").selectOption("team")
    await page.getByTestId("topics").selectOption([])
    for (const id of ["size-l", "news", "tag-b", "tag-c"]) await page.getByTestId(id).click()
  }
  const [answer] = await Promise.all([page.waitForResponse((r) => r.request().method() === "POST"), page.click("#go")])
  const html = await answer.text()
  await page.waitForLoadState()
  const back = await text(page)
  say("52", `${kind}: without JavaScript the text comes back`, same(back, TYPED), JSON.stringify(back))
  say("52", `${kind}: with its message`, (await page.innerText("#age-error")) === "Must be a number")
  if (kind === "native") {
    const { news, plan, size, tags } = await fields(page, kind).shown()
    say("52", "native: and so do the select, the radio and the boxes", same([plan, size, news, tags], ["team", "l", false, "bc"]), JSON.stringify([plan, size, news, tags]))
    const topics = await page.getByTestId("topics").evaluate((select) => select.selectedOptions.length)
    say("52", "native: a list with nothing chosen comes back so, and a box whose text stays on the server as it started",
      topics === 0 && (await page.getByTestId("tokenMails").isChecked()), `${topics} chosen`)
  }
  const leaked = ["hunter22", "blue42", "nobody-asked", AVATAR.name].filter((secret) => html.includes(secret))
  say("52", `${kind}: the page holds no password, redacted value, undeclared field or file name`, html.includes("three four") && leaked.length === 0, leaked.join(", "))
}

/** Opens a page whose JavaScript does not load until `unblock`, as on a slow connection. */
const openWithoutStart = async (open, url) => {
  const { page, problems } = await open()
  const scripts = /\/_next\/static\/.*\.js/
  await page.route(scripts, (route) => route.abort())
  await page.goto(url)
  const unblock = async () => {
    await page.unroute(scripts)
    problems.length = 0
  }
  return { page, problems, unblock }
}

/** The first submit wins the race with JavaScript. The page it gives then starts, and fails once more. */
const beforeScript = async ({ open, base, kind, say }) => {
  const { page, problems, unblock } = await openWithoutStart(open, `${base}/${kind}`)
  const fresh = await text(page)
  await typeText(page)
  await unblock()
  await Promise.all([page.waitForNavigation(), page.click("#go")])
  await started(page)
  const back = await text(page)
  // Radix and Base UI fill in their hidden fields once they start, so now only the age is wrong.
  await page.fill("#age", "ab")
  await submit(page, "Failure:InvalidInput")
  const again = await text(page)
  say("52", `${kind}: sent before JavaScript started, the text survives that and the next failure`,
    same(back, TYPED) && same(again, ["someone@x", "ab", "three four"]), JSON.stringify([back, again]))
  await page.fill("#age", "7")
  await submit(page, "Success:")
  say("52", `${kind}: and a success clears it for good`, same(await text(page), fresh), JSON.stringify(await text(page)))
  say("52", `${kind}: with no hydration problem`, problems.length === 0, problems.join(" | "))
}

const baseForm = async ({ open, base, say }) => {
  const { page, problems } = await open()
  await page.goto(`${base}/base-form`)
  await started(page)
  await page.fill("#email", "a@x")
  await page.fill("#age", "abc")
  await submit(page, "Failure:InvalidInput")
  const shown = await page.innerText("#age-error")
  await page.fill("#age", "12")
  await page.click("#render")
  await page.waitForTimeout(100)
  const left = await page.locator("#age-error").count()
  say("50", "Base UI's Form shows our errors, and a fixed one stays gone when the page renders again",
    shown === "Must be a number" && left === 0 && problems.length === 0, JSON.stringify([shown, left, problems]))
}

const edit = async ({ open, base, say }) => {
  const { page } = await open()
  await page.goto(`${base}/edit`)
  await started(page)
  await page.fill("#title", "New title")
  await submit(page, "Success:")
  say("51", "a form without the key keeps its text after a success", (await page.inputValue("#title")) === "New title", await page.inputValue("#title"))
}

/** An edit form that failed before JavaScript started. What it came back with is the person's text from then on. */
const editBeforeScript = async ({ open, base, say }) => {
  const { page, unblock } = await openWithoutStart(open, `${base}/edit`)
  await page.fill("#title", "bad")
  await page.fill("#body", "New body")
  await page.fill("#out", "New out")
  await unblock()
  await Promise.all([page.waitForNavigation(), page.click("#go")])
  await started(page)
  await page.fill("#title", "New title")
  await submit(page, "Success:")
  const shown = [await page.inputValue("#body"), await page.inputValue("#out")]
  await submit(page, "Success:")
  const { body, out } = await readBack(page)
  say("52", "an edit form sent before JavaScript started keeps the fields nobody touched again, in it and outside it",
    same(shown, ["New body", "New out"]) && same([body, out], shown), JSON.stringify([shown, body, out]))
}

const dialog = async ({ open, base, say }) => {
  const { page, problems } = await open()
  await page.goto(`${base}/dialog`)
  await started(page)
  await page.click("#open")
  await page.click("#add")
  await page.waitForTimeout(500)
  await page.keyboard.press("Escape")
  await page.click("#count")
  await page.waitForFunction(() => document.querySelector("#notes").textContent !== "")
  const notes = await page.innerText("#notes")
  const outer = await page.innerText("#result")
  say("50", "a plain form in a dialog inside the form posts, and the form around it does not", Number(notes) > 0 && outer === "Idle" && problems.length === 0,
    JSON.stringify([notes, outer, problems]))
}

/** The form starts over while the person has moved on to another field. */
const movedOn = async ({ open, base, say }) => {
  const { page } = await open()
  await page.goto(`${base}/native`)
  await started(page)
  await page.fill("#email", "slow@x")
  await page.click("#go")
  await page.click("#bio")
  await page.keyboard.type("next")
  await page.waitForFunction(() => document.querySelector("#result").textContent.startsWith("Success:"))
  await page.waitForTimeout(100)
  say("51", "the focus stays with a person who went on to another field", (await focusedId(page)) === "bio", await focusedId(page))
  await page.fill("#email", "slow@x")
  await page.click("#go")
  await page.click("#bio")
  await page.evaluate(() => document.activeElement.blur())
  await page.waitForFunction(() => document.querySelector("#email").value === "")
  await page.waitForTimeout(100)
  say("51", "and is not brought back to one who left the form", (await focusedId(page)) === "BODY", await focusedId(page))
}

/** The button that was pressed gets the focus back, whatever came between, was disabled or started over. */
const sameButton = (name) => async ({ open, base, say }) => {
  const { page } = await open()
  await page.goto(`${base}/${name}`)
  await started(page)
  const after = []
  for (const [title, answer] of [["closed", "Failure:"], ["fine", "Success:"], ["fine again", "Success:"]]) {
    await page.fill("#title", title)
    await page.click("#go")
    await page.waitForFunction(([answer]) => document.querySelector("#result").textContent.startsWith(answer) && !document.querySelector("#go").matches(":disabled"), [answer])
    await page.waitForTimeout(150)
    after.push(await focusedId(page))
  }
  say("51", `/${name}: after a failure and after a success the focus is on the button that was pressed`, same(after, ["go", "go", "go"]), after.join(", "))
}

const wentElsewhere = async ({ open, base, say }) => {
  const { page } = await open()
  await page.goto(`${base}/edit`)
  await started(page)
  for (const [field, where] of [["#search", "out of the form"], ["#body", "to another field"]]) {
    await page.fill("#title", "slow bad")
    await page.fill(field, "")
    await page.click("#go")
    await page.click(field)
    await page.keyboard.type("hello world", { delay: 90 })
    await page.waitForFunction(() => document.querySelector("#result").textContent.startsWith("Failure:"))
    const typed = await page.inputValue(field)
    say("51", `a failure does not take the focus from a person who went ${where}`, typed === "hello world", typed)
  }
}

/** Next.js keeps a page you leave, and runs its effects again when you come back. */
const comeBack = async ({ open, base, say }) => {
  const visit = async (when, title, settle) => {
    const { page } = await open()
    await page.goto(`${base}/edit`)
    await started(page)
    await page.fill("#title", title)
    await page.click("#go")
    await settle(page)
    await page.click("#away")
    await page.waitForFunction(() => document.querySelector("#email")?.checkVisibility())
    await page.waitForTimeout(900)
    await page.goBack()
    await page.waitForFunction(() => document.querySelector("#title")?.checkVisibility())
    await page.waitForTimeout(200)
    const focused = await focusedId(page)
    say("51", `coming back to a page does not move the focus, when the answer came ${when}`, focused !== "title", focused)
  }
  await visit("before", "bad", (page) => page.waitForFunction(() => document.querySelector("#result").textContent.startsWith("Failure:")))
  await visit("while away", "slow bad", () => Promise.resolve())
}

/** Runs every check against one server. `check` is run.mjs's. */
export const driveForms = async (base, check, kinds = KINDS) => {
  const browser = await chromium.launch(
    process.env.SEAM_E2E_CHROME === undefined ? { channel: "chrome" } : { executablePath: process.env.SEAM_E2E_CHROME },
  )
  const open = async (options = {}) => {
    const context = await browser.newContext(options)
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    const problems = []
    page.on("console", (message) => {
      const noise = message.location().url.endsWith("favicon.ico") || message.text().startsWith("[DOM]")
      if ((message.type() === "error" || message.type() === "warning") && !noise) problems.push(message.text().slice(0, 300))
    })
    page.on("pageerror", (error) => problems.push(String(error).slice(0, 300)))
    return { page, problems }
  }
  const part = async (name, run, kind) => {
    try {
      await run({ open, base, kind, say: check })
    } catch (error) {
      check("50", `${name}${kind === undefined ? "" : ` ${kind}`}: ran to its end`, false, String(error).split("\n").slice(0, 3).join(" "))
    }
  }
  try {
    await Promise.all([
      ...kinds.flatMap((kind) => [part("with JavaScript", withScript, kind), part("without JavaScript", withoutScript, kind), part("before JavaScript", beforeScript, kind)]),
      part("Base UI's Form", baseForm),
      part("an edit form", edit),
      part("an edit form before JavaScript", editBeforeScript),
      part("a dialog", dialog),
      part("moving on", movedOn),
      part("coming back", comeBack),
      part("going elsewhere", wentElsewhere),
      part("a shifted button", sameButton("shift")),
      part("a disabled fieldset", sameButton("fieldset")),
    ])
  } finally {
    await browser.close()
  }
}
