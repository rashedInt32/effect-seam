import { withBase } from "vitepress"
import DefaultTheme from "vitepress/theme"
import { h } from "vue"
import "./custom.css"

export default {
  extends: DefaultTheme,
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      // A quiet link under the hero buttons, for readers who want the comparison first.
      "home-hero-actions-after": () =>
        h("p", { class: "seam-hero-compare" }, [
          h("a", { href: withBase("/guide/side-by-side") }, "Or see Next.js, Effect and seam side by side →"),
        ]),
    }),
}
