import { defineConfig } from "vitepress"

export default defineConfig({
  title: "seam",
  description: "Write Next.js App Router pages, actions and routes as Effect v4 programs.",
  cleanUrls: true,
  sitemap: { hostname: "https://effect-seam.pages.dev" },
  srcExclude: ["snippets/**", "README.md"],
  head: [
    ["meta", { name: "theme-color", content: "#6a4cf0" }],
    ["link", { rel: "icon", type: "image/svg+xml", href: "/logo.svg" }],
  ],
  themeConfig: {
    logo: "/logo.svg",
    nav: [
      { text: "Guide", link: "/guide/what-is-seam" },
      { text: "Reference", link: "/reference/api" },
      { text: "Agent skill", link: "/guide/agent-skill" },
    ],
    socialLinks: [
      { icon: "github", link: "https://github.com/rashedInt32/effect-seam" },
      { icon: "npm", link: "https://www.npmjs.com/package/effect-seam" },
    ],
    sidebar: [
      {
        text: "Start here",
        items: [
          { text: "What is seam?", link: "/guide/what-is-seam" },
          { text: "Side by side", link: "/guide/side-by-side" },
          { text: "Getting started", link: "/guide/getting-started" },
          { text: "How it works", link: "/guide/how-it-works" },
          { text: "Moving an app to seam", link: "/guide/moving" },
          { text: "Why I built it", link: "/guide/why" },
        ],
      },
      {
        text: "Entry points",
        items: [
          { text: "Pages and layouts", link: "/guide/pages" },
          { text: "Server actions", link: "/guide/actions" },
          { text: "Forms", link: "/guide/forms" },
          { text: "Route handlers", link: "/guide/routes" },
          { text: "HttpApi", link: "/guide/http-api" },
        ],
      },
      {
        text: "Working with seam",
        items: [
          { text: "Headers and cookies", link: "/guide/request" },
          { text: "Guards and sign-in", link: "/guide/guards" },
          { text: "Redirects and errors", link: "/guide/errors" },
          { text: "Tracing and error reports", link: "/guide/observability" },
          { text: "The app runtime", link: "/guide/runtime" },
          { text: "Testing", link: "/guide/testing" },
          { text: "Coding agents", link: "/guide/agent-skill" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "API", link: "/reference/api" },
          { text: "Gotchas and FAQ", link: "/reference/faq" },
          { text: "Messages from seam", link: "/reference/messages" },
          { text: "Status and support", link: "/reference/status" },
        ],
      },
    ],
    outline: [2, 3],
    search: { provider: "local" },
    footer: { message: "MIT licensed. Stitched with care for Effect and Next.js." },
  },
})
