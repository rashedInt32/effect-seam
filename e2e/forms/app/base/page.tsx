"use client"

// The parts shadcn's Base UI components wrap. They pass these props straight through.
import { Checkbox } from "@base-ui/react/checkbox"
import { Input } from "@base-ui/react/input"
import { Radio } from "@base-ui/react/radio"
import { RadioGroup } from "@base-ui/react/radio-group"
import { Select } from "@base-ui/react/select"
import { Switch } from "@base-ui/react/switch"
import { useActionForm } from "effect-seam/client"
import { signUp } from "../actions"
import { Result } from "../Result"

const box = { display: "inline-block", width: 16, height: 16, border: "1px solid" }

export default function Page() {
  const form = useActionForm(signUp)
  return (
    <form key={form.key} {...form.props}>
      <Input id="email" {...form.field("email")} />
      <p id="email-error">{form.error("email")}</p>
      <Input id="age" {...form.field("age", 18)} />
      <p id="age-error">{form.error("age")}</p>
      <textarea id="bio" {...form.field("bio")} />
      <Select.Root {...form.field("plan", "free")}>
        <Select.Trigger data-testid="plan" aria-invalid={!!form.error("plan")}>
          <Select.Value />
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner>
            <Select.Popup>
              {["free", "pro", "team"].map((value) => (
                <Select.Item key={value} value={value}>
                  <Select.ItemText>{value}</Select.ItemText>
                </Select.Item>
              ))}
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
      <RadioGroup {...form.field("size", "s")}>
        {["s", "m", "l"].map((value) => <Radio.Root key={value} data-testid={`size-${value}`} value={value} style={box} />)}
      </RadioGroup>
      <Checkbox.Root data-testid="news" style={box} {...form.checkbox("news", { checked: true })} />
      {["a", "b", "c"].map((value) => (
        <Checkbox.Root key={value} data-testid={`tag-${value}`} style={box} {...form.checkbox("tags", { value })} />
      ))}
      <Switch.Root data-testid="dark" style={box} {...form.checkbox("dark")} />
      <input id="password" type="password" autoComplete="new-password" {...form.field("password")} />
      <input id="answer" {...form.field("answer")} />
      <input id="avatar" type="file" name="avatar" />
      <button id="go" disabled={form.pending}>Sign up</button>
      <Result state={form.state} whole={form.error("")} />
    </form>
  )
}
