// A stand-in for shadcn's file, without its styles.
import type { ComponentProps } from "react"

export const Button = (props: ComponentProps<"button">) => <button {...props} />
