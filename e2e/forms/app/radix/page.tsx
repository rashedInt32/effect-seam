"use client"

// The parts shadcn's Radix components wrap. They pass these props straight through.
import { useActionForm } from "effect-seam/client"
import { Checkbox, RadioGroup, Select, Switch } from "radix-ui"
import { signUp } from "../actions"
import { Result } from "../Result"

export default function Page() {
  const form = useActionForm(signUp)
  return (
    <form key={form.key} {...form.props}>
      <input id="email" {...form.field("email")} />
      <p id="email-error">{form.error("email")}</p>
      <input id="age" {...form.field("age", 18)} />
      <p id="age-error">{form.error("age")}</p>
      <textarea id="bio" {...form.field("bio")} />
      <Select.Root {...form.field("plan", "free")}>
        <Select.Trigger data-testid="plan" aria-invalid={!!form.error("plan")}>
          <Select.Value />
        </Select.Trigger>
        <Select.Portal>
          <Select.Content>
            <Select.Viewport>
              {["free", "pro", "team"].map((value) => (
                <Select.Item key={value} value={value}>
                  <Select.ItemText>{value}</Select.ItemText>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
      <RadioGroup.Root {...form.field("size", "s")}>
        {["s", "m", "l"].map((value) => <RadioGroup.Item key={value} data-testid={`size-${value}`} value={value}>{value}</RadioGroup.Item>)}
      </RadioGroup.Root>
      <Checkbox.Root data-testid="news" {...form.checkbox("news", { checked: true })}>news</Checkbox.Root>
      {["a", "b", "c"].map((value) => (
        <Checkbox.Root key={value} data-testid={`tag-${value}`} {...form.checkbox("tags", { value })}>{value}</Checkbox.Root>
      ))}
      <Switch.Root data-testid="dark" {...form.checkbox("dark")}>dark</Switch.Root>
      <input id="password" type="password" autoComplete="new-password" {...form.field("password")} />
      <input id="answer" {...form.field("answer")} />
      <input id="avatar" type="file" name="avatar" />
      <button id="go" disabled={form.pending}>Sign up</button>
      <Result state={form.state} whole={form.error("")} />
    </form>
  )
}
