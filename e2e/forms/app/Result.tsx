import type { ActionForm } from "effect-seam/client"

type Any = ActionForm<string, { readonly _tag: string }>

/** What the browser got, as text a check can read. */
export function Result({ state, whole }: { readonly state: Any["state"]; readonly whole: string | undefined }) {
  return (
    <>
      <p id="whole">{whole}</p>
      <output id="result">
        {state._tag === "Success" ? `Success:${state.value}` : state._tag === "Failure" ? `Failure:${state.error._tag}` : "Idle"}
      </output>
    </>
  )
}
