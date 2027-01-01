"use client"

import { useActionForm } from "effect-seam/client"
import Link from "next/link"
import { signUp } from "../actions"
import { Result } from "../Result"

export default function Page() {
  const form = useActionForm(signUp)
  return (
    <>
      <Link id="away" href="/edit">Away</Link>
      <form key={form.key} {...form.props}>
        <input id="email" {...form.field("email")} />
        <p id="email-error">{form.error("email")}</p>
        <input id="age" {...form.field("age", 18)} />
        <p id="age-error">{form.error("age")}</p>
        <textarea id="bio" {...form.field("bio")} />
        <select data-testid="plan" {...form.field("plan", "free")}>
          <option>free</option>
          <option>pro</option>
          <option>team</option>
        </select>
        {["s", "m", "l"].map((value) => (
          <input key={value} data-testid={`size-${value}`} type="radio" {...form.checkbox("size", { value, checked: value === "s" })} />
        ))}
        <input data-testid="news" type="checkbox" {...form.checkbox("news", { checked: true })} />
        {["a", "b", "c"].map((value) => <input key={value} data-testid={`tag-${value}`} type="checkbox" {...form.checkbox("tags", { value })} />)}
        <input data-testid="dark" type="checkbox" {...form.checkbox("dark")} />
        <select data-testid="topics" multiple {...form.field("topics", ["a", "b"])}>
          <option>a</option>
          <option>b</option>
        </select>
        <input data-testid="tokenMails" type="checkbox" {...form.checkbox("tokenMails", { checked: true })} />
        <input id="password" type="password" autoComplete="new-password" {...form.field("password")} />
        <input id="answer" {...form.field("answer")} />
        <input id="avatar" type="file" name="avatar" />
        <input id="undeclared" name="undeclared" />
        <button id="go" disabled={form.pending}>Sign up</button>
        <button id="via" name="via" value="second">Sign up another way</button>
        <Result state={form.state} whole={form.error("")} />
      </form>
    </>
  )
}
