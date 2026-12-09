// Checks the Side by side page: the three versions behave the same.
import { describe, expect, it } from "@effect/vitest"
import { SeamTest } from "effect-seam/testing"
import EffectPage from "./job-effect"
import NextPage from "./job-next"
import SeamPage from "./job-seam"

const props = (id: string) => ({ params: Promise.resolve({ id }) })
const text = (node: unknown) =>
  (node as { props: { children: Array<string> } }).props.children.join("")
// Next's notFound() throws an error whose digest ends in 404.
const notFound = { digest: expect.stringMatching(/404$/) }

describe("the side by side job page", () => {
  it("renders a known job the same way in all three", async () => {
    expect(text(await NextPage(props("1")))).toBe("Resize image is done")
    expect(text(await EffectPage(props("1")))).toBe("Resize image is done")
    const seam = await SeamTest.page(SeamPage, { params: { id: "1" } })
    expect(seam._tag === "Rendered" && text(seam.node)).toBe(
      "Resize image is done",
    )
  })

  it("answers 404 for an unknown job in all three", async () => {
    await expect(NextPage(props("9"))).rejects.toMatchObject(notFound)
    await expect(EffectPage(props("9"))).rejects.toMatchObject(notFound)
    expect(await SeamTest.page(SeamPage, { params: { id: "9" } }))
      .toMatchObject({ _tag: "Navigated", navigation: { kind: "notFound" } })
  })
})
