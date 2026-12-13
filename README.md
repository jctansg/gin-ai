# Gin AI

Gin Rummy in the browser — you against a built-in AI. Ten cards each, first to
100 wins. Draw from the stock or take the top discard, then throw one card away.
Knock at ten deadwood or less, or go gin with no deadwood at all. The defender
lays off cards and undercuts when their deadwood ends lower.

**Live:** https://jctansg.github.io/gin-ai/

No build step, no framework, no backend. The built-in AI needs no key; an
optional OpenAI-compatible model can play in its place. The folder is deployed
as-is.

The Discard and Knock buttons sit centred under your hand and stretch wide.

---

## Features

- **Built-in AI** — an exact bitmask meld search, a discard that minimises
  deadwood, knocks chosen by hand size and stock left, and lay-offs after a
  knock. It plays the same rules you do, offline.
- **Connect your AI (BYOK)** — bring your own OpenAI-compatible endpoint and
  model. The key stays in your browser and is sent only to that endpoint.
  **Every model move is checked** against the cards it actually holds; an
  illegal or failed reply falls back to the built-in engine.
- **Full scoring** — knock, undercut, gin (25 plus the defender's deadwood), a
  drawn round when the stock empties, and a match to 100.
- **Alternating starter** — the starter changes each round, as in standard gin.
  A round ends as soon as the stock runs out after the AI's discard.
- **Automatic melds** — runs and sets are found for you; deadwood is counted as
  aces 1 and picture cards 10.
- **Twelve languages** — separate page per language (`index.html` is English,
  then `zh`, `hi`, `es`, `fr`, `id`, `pt`, `ru`, `ar`, `ja`, `ko`, `vn`), a
  language selector in the top bar, and a share button. The active dictionary
  is chosen from the page filename, then `<html lang>`.
- **Fluid table** — cards fill the row on a wide window and stay on one row on a
  phone.
- **PWA** — installable manifest, SVG icon, offline service worker and a
  1200×630 social image.
- **Private by default** — no backend, no tracking, no network play.

---

## Files

```
gin-ai/
├── index.html            English page, head metadata and markup
├── zh.html hi.html es.html fr.html id.html pt.html ru.html ar.html
│   ja.html ko.html vn.html   the other eleven language pages
├── app.js                game rules, meld search, scoring, rendering,
│                         wiring, plus the BYOK model bridge, AI settings,
│                         share, language and contact dialogs (merged)
├── i18n.js               language list, per-language head metadata and the
│                         string dictionaries (t() and applyStaticI18n())
├── style.css             all styling, top bar to responsive breakpoints
├── icon.svg              manifest icon
├── manifest.webmanifest  install metadata
├── sw.js                 offline app-shell cache (network-first)
├── og-image.png          social preview
└── README.md
```

`app.js` is an ES module: rules, meld analysis and lay-offs, scoring, state
and dealing, the built-in AI, rendering and wiring, plus the optional model
bridge and page chrome (AI settings, share, language menu, contact). It
imports `t()` and `applyStaticI18n()` from `i18n.js`.
The model code lives in the "Optional model opponent" section at the end of
`app.js`. Functions are documented with JSDoc, and the non-obvious logic —
the bitmask meld search, lay-off loop, knock thresholds and model validation —
has comments explaining why it works, not just what it does. The test hook
`window.__GIN` exposes `start`, `next`, `select`, `discard`, `analyze`, `layOff`,
`scoreRound` and `state`.

---

## Logo

`icon.svg` is a rounded brown tile with a cream playing card and a serif **G**.
The tile shape works as a maskable app icon and picks up the card-back/table
brown used across the page; the inset card says "card game" without relying on
language. The **G** stands for Gin and uses the same Georgia serif as the page
headings. No rank or suit is drawn, so the mark does not favour a particular
card. The same artwork is inlined in the header, embedded as the data-URI
favicon in every HTML page and linked as the manifest icon, so the mark is
consistent in the page, the tab, the launcher and the install prompt.

## Run locally

Any static server works:

```bash
python3 -m http.server 8000
# then open http://localhost:8000/gin-ai/
```

The original single-file copy still lives at `/aikit/ginrummy.html` — a
standalone page with the same game, no external files.
