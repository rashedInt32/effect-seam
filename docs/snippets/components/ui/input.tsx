// A stand-in for shadcn's file, without its styles.
import type { ComponentProps } from "react"

export const Input = (props: ComponentProps<"input">) => <input {...props} />
