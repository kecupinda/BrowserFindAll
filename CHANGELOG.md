# Changelog

All notable changes to **Find All**. The version here is the extension version in
`manifests/`; the same ZIP/XPI is what goes to the Chrome Web Store and AMO.

## Unreleased

### Added

- Matches inside text fields are now marked with **yellow boxes drawn over the field**, so
  every occurrence is visible, like the browser's own find; the active one is additionally
  selected in the field.
- **Ignore leading and trailing spaces in the query** (`trimWhitespace`, on by default):
  a phrase pasted with extra spaces still finds its text. Spaces inside the phrase are
  kept. There is a ␣ toggle in the panel and a checkbox in the settings.

## 1.0.7 – 2026-12-08

### Added

- **Select boxes are searched**: the displayed option of a combo box (the selected one)
  and every option of a list box (`size > 1` or `multiple`). The browser's own find does
  not search them at all.
- A match inside a text field is now **visibly marked**: activating the result focuses the
  field, selects the match and colours the selection like the active page highlight.
- While a field result is focused, **Enter and the arrow keys keep walking the results**;
  as soon as you type in the field, Enter returns to its native meaning.

### Changed

- Activating a field result leaves the focus in the field so the selection is painted and
  you can type right away; `Ctrl+F` brings the focus back to the panel. Paragraph matches
  keep the previous behaviour.

## 1.0.6 – 2026-12-08

### Added

- The **values of text fields** are searched, matching Chromium's own find: text-like
  `<input>` types (`text`, `search`, `url`, `tel`, `email`, `number`) and `<textarea>`,
  including values filled in by script. Activating such a result scrolls the field into
  view and selects the match in it; the panel keeps the focus, so Enter and the arrow
  keys keep walking the list. The match cannot be painted yellow (the Highlight API has
  no access to field text). Password and hidden fields, placeholders and `<select>`
  options are not searched.
- **Soft hyphens and zero-width characters are ignored** when matching, like the
  browsers do. Text copied from Word or a PDF, which is full of them, now finds its
  words.

### Changed

- The panel docks **right by default** (was bottom). Existing saved positions are kept.

### Fixed

- **`inert` content is no longer searched.** The browsers exclude it too, so hidden
  dialogs and menus stop showing up as matches.

## 1.0.5 – 2026-12-07

### Changed

- **PDF files are no longer searched.** A PDF viewer either keeps the text out of the
  page (the browser's built-in viewer) or exposes only the pages it has rendered
  (PDF.js), so the result list could show a random slice of the document as "all
  matches". PDF documents are now recognised and skipped instead of being reported
  partially.
- Embedded PDF frames are left out of the index. When the searched phrase only existed
  inside one, the empty state says that embedded PDF content is skipped.
- `Ctrl+F` inside a PDF viewer is left to the viewer's own find, which searches the
  whole file. On a PDF opened directly in the browser, `Ctrl+F` stays with the
  browser's PDF viewer.
- Opening the panel on a PDF page shows a short explanation instead of an empty result
  list.

## 1.0.4 – 2026-12-04

### Added

- **Ignore diacritics** (on by default): typing `parez` also finds `pařez`, `cesky`
  finds `česky` and vice versa. Results, context and highlights still show the real
  accented text. Can be turned off in the settings for exact matching.
- **Scroll to the first match while typing** (on by default): the page jumps to the
  first match as soon as one is found, so Enter is no longer needed just to see where
  the matches are.

### Fixed

- Resizing or dragging the floating panel no longer stops when the pointer crosses an
  embedded frame, and a release that never arrived can no longer leave the panel
  resizing or dragging on a plain hover. The same trap was fixed for the document map.
- The virtualised result list re-renders even when animation frames are paused (for
  example in a background tab), and a delayed re-render no longer clears a hover that
  started after the scroll.

## 1.0.3 – 2026-12-02

### Added

- Search inside **same-origin iframes**: their matches join the same result list, are
  highlighted inside the frame and clicking one scrolls straight to it. `Ctrl+F` and
  `Escape` now also work when the focus is inside a frame.
- **Smooth scrolling** setting – short distances only (default, up to two screens),
  always, or never. `prefers-reduced-motion` always wins.
- Floating panel improvements: header wraps into two rows when narrow, the close
  button stays on the first row, position and size are remembered, and the header grip
  shows where to drag.

### Fixed

- Long jumps no longer animate across many screens; on long pages the jump is instant.
- In a narrow panel the matched word always stays visible (only the context is
  trimmed).
- The result list renders after the panel is resized or re-docked instead of showing
  empty space.
- The panel waits for the stored settings before it opens, so the first open uses the
  real toggles and pre-fill.
- A floating panel no longer covers the match it scrolls to.
- Closing the panel clears its highlights even in a frame that was removed from the
  page.
- Results follow the visual order of the frames instead of the order of the `iframe`
  tags in the HTML.
- The `+` suffix is shown only when the limit really cut the list short.
- The “highlight all” toggle is disabled where the CSS Custom Highlight API is missing.
- The result list responds to arrow keys and exposes `aria-activedescendant`.
- Mutation observers for removed frames are dropped and busy pages back off re-indexing.
- A floating resize remembers its computed position.
- The page spacer is inserted inside `<body>`; README and privacy policy wording
  corrected.
- `color-mix` replaced with `rgba()` for Chrome 105.
- Czech plural forms (1 znak, 3 znaky, 5 znaků).
- The settings page no longer flashes a Czech title and shows `⌘` on macOS.
- `Escape` in a frame is relayed with `postMessage` instead of waking the background
  service worker.

## 1.0.2 – 2026-12-02

### Added

- **Floating, movable panel**: drag it by its header, resize it from the bottom-right
  corner, and it remembers both position and size.

## 1.0.1 – 2026-11-27

### Fixed

- `Ctrl+F` is captured before the browser's find bar opens (document start, window
  capture, frame relay).
- `Escape` closes the panel when the focus is on the page.

### Added

- Privacy policy published; the English README became the default, with Czech kept as
  `README.cs.md`.

## 1.0.0 – 2026-11-23

- First public version: in-page search panel with a result list, context snippets,
  yellow highlighting of all matches, hover highlighting with a block outline,
  click-to-scroll, a schematic document map, Czech and English interface.
