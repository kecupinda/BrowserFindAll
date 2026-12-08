# How browser find-in-page works — research notes

**Date:** 2026-12-08
**Browsers tested:** Microsoft Edge 158.0.4370.61 (Chromium) and Mozilla Firefox 161.0.1
**Extension compared:** Find All 1.0.5

Why this document: a user reported that the extension finds only part of a PDF and that the
browser's find finds text inside form fields, which the extension does not. The PDF case is
handled in 1.0.5 (viewers expose only what they have rendered, so PDFs are skipped). This is
a wider look at what the browser's own find actually searches, so we can decide what to
align with next.

> **Update in 1.0.6 and 1.0.7:** the P1 items from this document — searching text-field
> values and skipping `inert` content — the zero-width/soft-hyphen handling from P2, and
> searching select boxes are implemented; a field match is now shown selected in the
> field. The panel also docks right by default. The table below is the state measured on
> 1.0.5 and is kept as the baseline.

## Method

- `test/find-probe.html` puts one unique token into each interesting place: plain text,
  inline and block splits, form fields, hidden variants, shadow DOM, SVG, canvas, pseudo
  elements, attributes, `<details>`, contenteditable, invisible characters, frames, etc.
- `test/find-probe-frame.html` is loaded twice: once from the same origin (port 8765) and
  once from another origin (port 8766), to separate frame behaviour.
- The browser's engine was queried with `window.find(token, false, false, true, false,
  searchInFrames, false)` from the page. In Blink and Gecko this drives the same
  find-in-page engine the find bar uses for document text.
- The extension was measured by loading `dist/brave`, opening the panel with `Ctrl+F` and
  searching the same tokens one by one (the panel was cleared before each token so a stale
  count could not leak).
- Serve the fixtures with
  `python -m http.server 8765 --bind 127.0.0.1 --directory test` and a second one on port
  8766 for the cross-origin frame; open `http://127.0.0.1:8765/find-probe.html`.

### Caveats

- `window.find` searches only the document it is called on. The **find bar** additionally
  walks every frame (including cross-origin) and hands PDFs to the PDF viewer. That is why
  the frame and PDF rows below are marked separately.
- `window.find` does not expose the find bar's UI options, so case/diacritics behaviour was
  measured through matching results and cross-checked with the vendor documentation.
- Firefox's `searchInFrames` argument throws `Property access denied.` as soon as a
  cross-origin frame is involved; that is an API limitation, not the bar's behaviour.

## What the browser finds

| Case | Chromium | Firefox | Find All 1.0.5 |
|---|---|---|---|
| Plain text | yes | yes | yes |
| Case-insensitive by default | yes | yes | yes |
| Phrase split across inline elements | yes | yes | yes |
| Phrase spanning two separate blocks | no | no | no |
| Phrase across `<br>` with a space | no | no | no |
| Phrase across `display:block` spans | no | no | no |
| Page has two spaces, query has one | no (literal) | yes (collapses) | no (literal) |
| Diacritics ignored by default | yes | yes | yes (default on) |
| `<input>` value (attribute or JS) | **yes** | **no** | **no** |
| `<textarea>` value | **yes** | **no** | **no** |
| `<input>` placeholder | **yes** | **no** | **no** |
| `<select>` option text | no | no | no |
| `<input type=password>` | no | no | no |
| `<input type=hidden>` | no | no | no |
| `display:none` | no | no | no |
| `visibility:hidden` | no | no | no |
| `opacity:0` | **yes** | **yes** | **no** |
| Off-screen (`left:-9999px`) | yes | yes | yes |
| `height:0; overflow:hidden` | yes | yes | yes |
| `hidden` attribute | no | no | no |
| Open shadow DOM | **yes** | **yes** | **no** |
| Closed shadow DOM | **yes** | **yes** | **no** |
| SVG `<text>` | **yes** | **yes** | **no** |
| Canvas text | no | no | no |
| `::before` content | no | no | no |
| `text-transform` (source text) | yes | yes | yes |
| `<img alt>` | no | no | no |
| `title` attribute | no | no | no |
| Closed `<details>` content | **yes** | **yes** | yes |
| Open `<details>` content | yes | yes | yes |
| `contenteditable` | yes | yes | yes |
| NBSP matched by a normal space | yes | yes | yes |
| Zero-width space ignored | **yes** | **yes** | **no** |
| Soft hyphen (U+00AD) ignored | **yes** | **yes** | **no** |
| `<template>` content | no | no | no |
| `<noscript>` content | no | no | no |
| `<title>` element | no | no | no |
| `<button>` text | yes | yes | yes |
| `inert` content | **no** | **no** | **yes** |
| `aria-label`, `alt`, `title` text | no | no | no |
| `content-visibility:auto` off-screen | yes | yes | yes |

Frames and documents:

| Case | Chromium | Firefox | Find All 1.0.5 |
|---|---|---|---|
| Same-origin iframe text | find bar yes (`window.find` document-only) | find bar yes; `window.find(searchInFrames)` yes | yes |
| Cross-origin iframe text | find bar yes | find bar yes; API throws | no (cannot read the DOM) |
| PDF text | yes, through the PDF viewer | yes, through pdf.js | no, by design (1.0.5) |

Find bar options:

| Option | Chromium | Firefox | Find All |
|---|---|---|---|
| Match case | yes (menu) | yes | yes |
| Match whole words | no | yes | yes |
| Match diacritics | no (accent-insensitive) | yes, opt-in | yes, opt-out (`ignoreDiacritics`) |
| Highlight all | always on | toggle | toggle |
| Regular expressions | no | no | yes (extra) |

## Findings

1. **Form fields are a Chromium-only behaviour.** Chromium's find searches the value of
   `<input>` and `<textarea>` (including values set from script) and the placeholder.
   Firefox deliberately does not: Bugzilla 58305 ("Find in page ignores text fields") has
   been open since 2000. So the gap reported by the user exists only in Brave/Chrome/Edge.
2. **Both engines search shadow DOM, including closed roots.** A content script can only
   reach *open* roots; closed roots are unreachable by definition. Even a perfect extension
   cannot fully match here.
3. **Both engines search SVG text**, ignore `inert` content, and ignore zero-width spaces
   and soft hyphens when matching. The extension currently does the opposite in all four
   cases.
4. **Invisible but laid-out text is found** (`opacity:0`, off-screen, zero height). Only
   `display:none`, `visibility:hidden`, the `hidden` attribute and `inert` are excluded.
   The extension is stricter than the browsers: it also drops `opacity:0`.
5. **Whitespace matching is literal in Chromium** and collapsing in Firefox. The extension
   behaves like Chromium, which is fine for a Chromium-first product.
6. **Neither engine matches across separate blocks or `<br>` + space**, nor in canvas,
   pseudo-elements, `alt`/`title`/`aria-label`, `<template>`, `<noscript>` or `<title>`.
   The extension already matches that behaviour.
7. **The find bar, unlike `window.find`, searches every frame, including cross-origin, and
   delegates PDFs to the viewer.** This is the remaining structural gap of an in-page
   extension; the PDF part is intentional, the cross-origin part would need a postMessage
   RPC layer.

## Recommendations

Ordered by user value versus effort.

| Priority | Change | Why | Effort | Risk |
|---|---|---|---|---|
| P1 | **Search text-like `<input>` and `<textarea>` values** (Chrome parity) | The reported gap; fields often hold the text people look for | Medium | Medium: values are not DOM text, so there is no CSS highlight; navigate by focusing the field and selecting the match, and listen for `input` to refresh the index |
| P1 | **Skip `inert` content** | Both browsers exclude it; currently we list matches from hidden dialogs/menus | Small | Low |
| P2 | **Ignore zero-width and soft-hyphen characters** | Both browsers match `softhyphen` to `soft­hyphen`; text copied from Word/PDF is full of them | Small | Low — reuse the existing normalised-text offset map |
| P2 | **Index SVG `<text>`** | Both browsers find it; diagrams and charts are otherwise silent | Small–medium | Medium: block detection and highlights need testing in SVG |
| P3 | **Walk open shadow roots** | Both browsers find them, design systems use them heavily | Medium–large | Medium: the index assumes one document per block; open roots are reachable but need a root-aware block model |
| P3 | **Cross-origin frame bridge** | The find bar sees those frames | Large | High: postMessage protocol, per-frame scripts, performance with dozens of frames, review surface |
| — | Closed shadow DOM | Browsers see it; content scripts cannot | Not feasible | — |
| — | Canvas, `::before`, `alt`, `title`, `aria-label`, `<select>` options, password fields | Browsers do not find them either | No change | — |

A note on `opacity:0`: the browsers find it, we intentionally do not. Matching the browsers
would surface hidden menus and off-canvas UI as results. Keep the current stricter behaviour
unless someone reports a real page where it hurts.

## Reproduce

```powershell
# two servers: the cross-origin iframe comes from the second port
python -m http.server 8765 --bind 127.0.0.1 --directory test
python -m http.server 8766 --bind 127.0.0.1 --directory test
```

Open `http://127.0.0.1:8765/find-probe.html`, then in the find bar (or the console) search
the tokens from the table, e.g. `input-token`, `shadowopen-token`, `svg-token`,
`zero​width-token` (the page contains a zero-width space), `parez-token` (the page contains
`pařez-token`).

For the extension, load `dist/brave`, press `Ctrl+F` and search the same tokens.

## Sources

- Chromium, *Find in Page* — <https://www.chromium.org/user-experience/find-in-page/>
- Mozilla, *Find in page ignores text fields* (Bugzilla 58305) —
  <https://bugzilla.mozilla.org/show_bug.cgi?id=58305>
- Mozilla Support, *How to search the contents of the current page* (find bar options:
  Match case, Match diacritics, Whole words) —
  <https://support.mozilla.org/en-US/kb/search-contents-current-page-text-or-links>
- MDN, *Window.find()* (non-standard, document-only) —
  <https://developer.mozilla.org/en-US/docs/Web/API/Window/find>
