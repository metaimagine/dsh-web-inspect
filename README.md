# dsh-web-inspect

**English** | [中文](./README.zh-CN.md)

<p align="center"><strong>Visual element inspector &amp; inline comment pins for the DSH right-sidebar HTML preview.</strong><br/>
<em>Point at elements and leave inline comments — auto-inserts as folded context chips, no CSS transcription needed.</em></p>

<p align="center"><sub>Inline Comment Pins &amp; Multi-Element Review · Instant Folded Composer Chips · Box Model &amp; ↑/↓ DOM Navigation · Chip Cross-Highlight · Opaque-Origin Sandbox</sub></p>

![Click inspect icon → hover box model → click element to leave a comment → folded chip & pin auto-inserted](assets/demo.gif?v=20261209b)

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-web-inspect"><img src="https://img.shields.io/npm/v/dsh-web-inspect.svg?style=flat-square" alt="npm version"></a>
  <a href="https://github.com/metaimagine/dsh-web-inspect/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/dsh-web-inspect.svg?style=flat-square" alt="license"></a>
  <a href="https://github.com/metaimagine/dsh-web-inspect"><img src="https://img.shields.io/badge/GitHub-metaimagine%2Fdsh--web--inspect-181717?style=flat-square&logo=github" alt="GitHub"></a>
  <img src="https://img.shields.io/badge/DSH-Web%20plugin-4B6BFF?style=flat-square" alt="DSH Web plugin">
  <img src="https://img.shields.io/badge/e2e-32%20checks%20passing-brightgreen?style=flat-square" alt="e2e checks">
</p>

<p align="center">
<code>dsh plugin --profile web add dsh-web-inspect</code>
</p>

`dsh-web-inspect` is a [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) web-client plugin.
While previewing an HTML file in the right sidebar, turn on **Inspect element** (`Alt+Shift+C`): hovering
highlights the element with its live padding/margin box model (`↑`/`↓` or `Alt+wheel` steps through parent/child
nodes), and clicking opens a clean **inline comment box** anchored right on the element. Save a note (or leave it
empty for a plain reference) and it **immediately inserts into the composer as a folded chip** (`<#1 div.topbar>`)
while leaving a numbered pin on the page so you can annotate multiple elements in one pass. When you send, the
model receives every comment alongside full Markdown element context (selector, HTML, computed styles, spacing,
text, positioned ancestor); nothing is auto-sent.

## Why & Highlights

You are looking at an HTML preview and want several visual tweaks at once:

> "Round the corners of **this** header, soften its background, and change **that** button radius to 12px."

Describing elements in prose means hand-copying selectors and computed styles — slow, and easy to get wrong.
`dsh-web-inspect` brings Chrome DevTools picking and Figma-style inline comment pins straight into your AI session:

- **Inline element comments & multi-element review**: click any element to write a comment, leave a numbered pin on the page, and keep annotating across multiple elements without leaving inspect mode. Click any pin later to edit (updates its chip live) or delete; sent pins clear automatically.
- **Instant folded composer chips**: every saved comment auto-inserts as one clean chip (`<#1 div.topbar>`) instead of a wall of Markdown — never auto-sent, always editable.
- **DevTools-grade precision**: live padding/margin box model overlay, `↑`/`↓` and `Alt+wheel` parent/child DOM stepping, `Alt+Shift+C` toggle, chip hover cross-highlighting back into the preview, and scroll-position memory across file reloads.
- **Strict opaque-origin sandbox**: the preview stays in an opaque-origin `iframe` (`sandbox="allow-scripts"`, no `allow-same-origin`); inspected HTML can never read your DSH session, cookies, localStorage, or the app DOM.

## How it works

```text
┌─────────────── DSH Web app (your session) ───────────────────┐
│  right sidebar                                                │
│  ┌─ document preview (this plugin's renderer) ─────────────┐  │
│  │  ┌─ iframe sandbox="allow-scripts"  (opaque) ────────┐  │  │
│  │  │  your HTML + injected inspect runtime              │  │  │
│  │  │  box model · ↑/↓ nav · inline comment box & pins   │  │  │
│  │  └────────────────────┬──────────────────────────────┘  │  │
│  │           postMessage │ ready / pinSave / flash / exit  │  │
│  └───────────────────────┼─────────────────────────────────┘  │
│   parent: comment + describe → Markdown → folded chip         │
│   composer: [<#1 div.topbar>] [<#2 button#shape-round>]       │
└───────────────────────────────────────────────────────────────┘
```

1. **Renderer override.** The plugin registers an HTML renderer with `priority: "extension"`, which wins over
   the builtin `.html` / `.htm` previewer. A fresh preview tab renders through it; the tab keeps the
   *Inspect element* toggle (with active pin count badge) in its header.
2. **Opaque-origin preview.** The document is mounted in an iframe whose sandbox is exactly
   `allow-scripts` — no `allow-same-origin`. The inspector runtime is injected into the srcdoc document
   (it handles documents with or without `<head>`, `<base>` tags, and doctype-only pages).
3. **postMessage only.** The runtime paints the box-model overlay, comment card, and numbered pins inside the
   iframe and reports saved comments + element metadata as JSON over `postMessage`. The parent never touches
   `contentDocument` (it is `null`; both directions throw `SecurityError`). The parent turns each payload into
   Markdown, auto-inserts a folded reference chip, and never submits.

## Install

Requires a DSH Web profile (`~/.dsh/profiles/web`). Pick one:

```bash
# 1) npm
dsh plugin --profile web add dsh-web-inspect

# 2) straight from GitHub
dsh plugin --profile web add https://github.com/metaimagine/dsh-web-inspect

# 3) local development (link this checkout)
dsh plugin --profile web add "link:/path/to/dsh-web-inspect"
```

After installation, **refresh the page** — no `dsh web` restart is needed (the profile recomposes live and the
client bundle is fetched with a new revision). If a preview tab was opened before installing, close and reopen
it so the plugin's renderer takes over.

Check it loaded:

```bash
dsh plugin --profile web list   # or: ls ~/.dsh/profiles/web/node_modules | grep dsh-web-inspect
```

## Quickstart

1. Open an HTML file in the right sidebar (the workspace file tree → click the file).
2. Click **Inspect element** in the preview tab header (or press `Alt+Shift+C`).
3. Hover the page: the element under the cursor is outlined with its padding/margin box model and a `div.topbar 618×48` tooltip. Use `↑` / `↓` or `Alt+wheel` to step to parent or child nodes.
4. **Click any element to open a comment box**, write your note (or leave it empty for a plain reference), and press `Enter` or click **Add Comment**:
   - The comment **immediately lands in the composer as a folded chip** (`<#1 div.topbar>`, never auto-sent), while leaving a numbered comment pin on the element.
   - Inspect mode stays active so you can click straight through multiple elements in a row. Click any pin on the page to edit (updates its chip in place) or delete it.
5. Hover a chip to cross-highlight its element and pin in the preview; click it to view the comment and full context or copy the selector; press `Esc` to exit inspect mode.
6. Add any overall intent and send. The bubble stays folded, the model receives every comment with full element context, and sent pins automatically clear from the preview.

<p align="center">
<img src="assets/howto.png?v=20261209b" alt="Annotated walkthrough: 1 icon-only inspect toggle button (active blue with comment count badge), 2 inline comment box on #shape-round alongside pinned #1 comment on div.topbar, 3 auto-inserted folded <#1 div.topbar> chip in the composer" width="1100">
</p>

<p align="center"><sub>① Toggle the crosshair inspect icon (<code>Alt+Shift+C</code>; lights up blue when active and shows pin count) · ② click elements to pin inline comments (<code>#1</code> pinned on <code>div.topbar</code>, <code>#2</code> comment box open on <code>button#shape-round</code>) · ③ each comment auto-inserts as a folded <code>&lt;#1 div.topbar&gt;</code> chip in the composer — hover to cross-highlight, send with full element context.</sub></p>

## When to use this

Use this plugin when **all** of these hold:

- the user is pointing at a **specific element inside an HTML page already previewed** in the DSH right
  sidebar ("this button", "that card", "the dark div");
- the next step needs the element's **identity or presentation**: CSS selector, HTML snippet, rendered
  box, computed styles, `data-*` hints;
- the goal is to **describe or change that element** (resize, recolor, move, restyle), not the whole page.

Typical agent loop:

1. User, while the HTML preview is open: "make this button bigger and rounder".
2. Agent decides it needs the element's selector and styles — not a prose description.
3. Agent enables **Inspect element** and clicks the element; the selection becomes a folded reference
   chip in the composer, which the user reviews and sends.
4. The model receives selector + HTML + non-default styles, so it can edit the file precisely.

### What people (and agents) call it

| Human says (EN) | 中文说法 | What this plugin does |
| --- | --- | --- |
| inspect element, element picker, DOM inspector, devtools picker | 检查元素、元素选择器、拾取元素、拾取页面元素 | Enter element-pick mode over the HTML preview |
| pick element, select element, point at element | 定位元素、选元素、选中页面元素 | Hover-highlight, then click to select |
| CSS selector, element context, extract styles, computed styles | 拿到选择器、提取样式、元素上下文、计算样式 | Insert selector + HTML + non-default styles into the session |
| restyle this div, change this card, tweak this button | 改某个 div、改这个卡片、改这个按钮 | Give the agent the exact node instead of a description |
| in-app devtools, preview inspector | 内置开发者工具、预览调试 | Same gesture as Chrome DevTools' inspect-element picker |

## When NOT to use this

- **Whole-page work** ("make the page responsive", "redesign the header") — reference the file with `@`
  instead; element context adds noise.
- **Running tests, builds, or the app** — use terminal/work tools, not this plugin.
- **Non-HTML previews** (Markdown, PDF, images, code viewers) — this plugin only takes over `.html` /
  `.htm` previews.
- **Quoting a passage of text** from a conversation — the official *Quote text* feature is the right tool.
- **JavaScript runtime debugging** (console, network, performance) — this plugin reports DOM/CSS only,
  not execution state.

## Machine-readable docs (for agents)

Agents can fetch these directly instead of parsing this page:

| File | What it gives an agent |
| --- | --- |
| [llms.txt](https://raw.githubusercontent.com/metaimagine/dsh-web-inspect/main/llms.txt) | one-page plain-text capability + usage summary |
| [docs/capabilities.json](https://raw.githubusercontent.com/metaimagine/dsh-web-inspect/main/docs/capabilities.json) | structured capability card: triggers, inputs/outputs, install, requirements |
| `npm view dsh-web-inspect description keywords` | package metadata |

The **When to use** / **When NOT to use** lists above are written to be copied into an agent's
tool-selection prompt.

## Examples

### 1. "Change this toggle in the design mock"

The demo page is `fixtures/apple-square.html`, a small shape/rounding study. Hover the 圆角 toggle →
tooltip `button#shape-round 44×30`; click it. One folded chip appears in the composer; click the chip to
review exactly what the model will receive:

````text
> Element #1: #shape-round (button#shape-round, 44×30)

- Comment: Round corners to 12px and lighten the background slightly

```html
<button id="shape-round" aria-pressed="false">圆角</button>
```

- Text: 「圆角」
- Styles: display: block; color: rgb(117, 133, 137); background-color: rgb(237, 242, 242); font-size: 10px; font-weight: 600; padding: 0px 12px 0px 12px
- Clues: `aria-pressed="false"`
- Positioned ancestor: `body > header:nth-of-type(1)` (position: relative)
- Source: /Users/you/Projects/design/apple-square.html
````

The block is always English — the reader is the agent, not the human who clicked — and the element's own text
(`圆角`) is left exactly as authored. `- Source:` pins the element to the absolute path of the previewed file
(`- URL:` instead when the preview is an http(s) page), so the agent can reopen the document instead of guessing.

### 2. "Why does this button look like this?"

The tooltip already gives the tag, id and rendered size (`44×30`). The inserted context also carries the
computed `padding`, `font-size`, `font-weight`, `background-color` and the `aria-pressed` clue — enough to
restyle that exact button without re-reading the whole page.

### 3. Send once, keep the transcript readable

After sending, the transcript keeps a single folded chip instead of a wall of Markdown, and the session
title stays human-readable (`> Element: #shape-round (…`). The model still receives the full
selector, HTML, box, styles and source path.

## How it differs

| Need | Use |
| --- | --- |
| Point at a rendered **element** inside an HTML preview | **dsh-web-inspect** |
| Quote a passage of text from a conversation message | official *Quote text* |
| Reference a **file** by path | official `@` file reference |

These coexist: the official quote preview and `@` references are untouched, and folded inspector chips can
live in the same message as both.

## FAQ

**Do I need to restart `dsh web` after installing or updating?**
No. The profile recomposes automatically; refresh the page to load the new client bundle. A full restart is
only needed for host-side plugins — this plugin's host half is an empty `apply()`.

**I installed it, but my preview still looks like the old one.**
Preview tabs that were already open before installation keep the renderer they were pinned to. Close and
reopen the tab (or open the file again). A hard page refresh also helps if the profile was recomposed while
the page was open.

**What happens with pages that set a strict CSP?**
The inspector script is injected inline into the preview document. If the page's CSP forbids inline scripts
(`script-src` without `'unsafe-inline'`), the runtime cannot start; the status bar tells you inspection is
unavailable for that file. The preview itself still renders. This is a browser-level limitation.

**Can the inspected HTML read my session, cookies, or clipboard?**
No. The iframe is opaque-origin (`sandbox="allow-scripts"`, no `allow-same-origin`), so page scripts have no
access to the DSH app's DOM, cookies, localStorage, or the session API. The parent cannot read the iframe's
DOM either — communication is one-way JSON via `postMessage`.

**Does it send anything automatically?**
No. Selecting an element only inserts a reference chip into the composer. The message is sent only when you
press the send button.

**Can I inspect Markdown, images, or other previews?**
No — the renderer only takes over `.html` / `.htm` document previews. Other preview types are untouched.

**Which DSH versions are supported?**
Tested with DSH Web `0.2.2-rc.1` and Chrome 157 (headless E2E, 31 checks). The plugin uses public client
extension points (`documentPreviews`, slots, `inputTriggers`, `uiConversation`); other versions may work but
are not verified.

**Does it work with relative `<script src>` / `<link>` assets?**
The preview renders an isolated srcdoc document, so relative files are not fetched from the workspace.
Self-contained HTML (inline scripts/styles, `data:` URIs) renders fully; external URLs load if the page
allows them. The builtin DSH previewer packs some relative assets into its blob — this plugin does not.

## Limitations

- **Client-side feature**: the chip/quote behaviour requires this plugin in the DSH Web client. The raw message
  still contains a small sentinel comment (`<!--dsh-web-inspect:v1-->` … `<!--/dsh-web-inspect-->`); other
  clients render it as an invisible comment, and the Markdown stays readable.
- **Opaque origin**: inspecting depends on a same-document runtime; pages that block inline scripts (see FAQ)
  can't be inspected.
- **Relative assets** are not resolved (self-contained HTML works best).
- **Frames and shadow DOM**: nested cross-origin iframes and shadow roots are not traversed; you select the
  top-level frame/host element.
- **Selector is DOM-derived** (`#id` or `tag:nth-of-type` path with a uniqueness check): the context describes
  the element *as currently rendered*; dynamically re-ordered pages may produce a different path later.
- **Chip label is capped at 24 chars** (e.g. `<h1#doc-title>`); very long ids/classes are truncated with `…`.
- **Disabled plugin**: a draft that already contains an inspector chip cannot be sent while the plugin is
  disabled (the host refuses to serialize an unknown reference). Re-enable or remove the chip.
- **Backward compatibility**: messages sent by earlier versions of this plugin (older sentinel names/prefixes)
  keep folding into chips.

## Development

```bash
# engine self-test (pure DOM helpers + fixtures)
node tests/run-engine-selftest.mjs

# full live E2E: self-signed auth cookie, throwaway headless Chrome, raw CDP
# (31 checks: opaque-origin contract, postMessage channel, hover/select, chip insert,
#  real send, bubble fold, legacy compatibility, plain/quote regressions, console clean)
node tools/e2e.mjs

# fast security-path check without sending a real message
node tools/e2e.mjs --no-live-send

# regenerate the two README close-ups from fixtures/apple-square.html
# (own driver, not the E2E harness: right-panel close-up + composer/bubble pair,
#  left sidebar never enters the frame, breadcrumb path redacted at capture time)
node tools/shots.mjs
```

Screenshot checklist and redaction details: [`docs/notes/screenshot-redaction.md`](./docs/notes/screenshot-redaction.md).

No bundler and no JSX: the browser half is a single self-contained `lib/client.js` loaded through
`window.__ModuleLoader__.load`; the host half is an empty `apply()`.

Repo layout:

```text
lib/client.js         browser half: renderer override, injected runtime, slots, chips, bubble folding
lib/index.js          host half (empty apply)
llms.txt              one-page plain-text capability summary for AI agents
docs/capabilities.json structured capability card: triggers, outputs, requirements
docs/PLAN.md          design notes (Chinese)
docs/notes/*.md       verification records: install/auth, sandbox contract, chip/bubble, API research
tools/e2e.mjs         end-to-end harness (raw CDP, zero npm deps)
fixtures/             demo HTML (apple-square.html for screenshots/E2E; inspect-demo.html for legacy assertions)
```

The plugin exposes no host routes and stores no durable state. Install-time notes, auth details for the test
harness, and the security model measurements live in [`docs/notes/`](./docs/notes/) (Chinese).

## License

MIT © 2026 [metaimagine](https://github.com/metaimagine)

If this plugin is useful, a ⭐ on [GitHub](https://github.com/metaimagine/dsh-web-inspect) helps others find it.
