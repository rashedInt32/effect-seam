// A stand-in for shadcn's file, without its styles.
import { Select as Primitive } from "radix-ui"
import type { ComponentProps } from "react"

export const Select = (props: ComponentProps<typeof Primitive.Root>) => (
  <Primitive.Root {...props} />
)
export const SelectTrigger = Primitive.Trigger
export const SelectValue = Primitive.Value
export const SelectContent = (
  { children }: ComponentProps<typeof Primitive.Content>,
) => (
  <Primitive.Portal>
    <Primitive.Content>
      <Primitive.Viewport>{children}</Primitive.Viewport>
    </Primitive.Content>
  </Primitive.Portal>
)
export const SelectItem = (
  { children, ...props }: ComponentProps<typeof Primitive.Item>,
) => (
  <Primitive.Item {...props}>
    <Primitive.ItemText>{children}</Primitive.ItemText>
  </Primitive.Item>
)
