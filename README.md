# Find All – in-page search panel

**English** · [Čeština](README.cs.md)

A **Brave / Chrome** and **Firefox** extension that finds every occurrence of a phrase
on the page and lists them in a panel modelled on the VS Code search panel.

The interface is **localized in Czech and English** – the language follows the browser
UI language automatically.

## Features

- Finds **every occurrence** of the phrase in the page text, including phrases split
  across inline elements (e.g. `searched <strong>phrase</strong>`).
- **Accents do not matter**: typing `parez` also finds `pařez` (can be turned off).
- Searches the **values of text fields** (`input` and `textarea`) and the **displayed
  options of select boxes** as well (the browser's own find searches neither selects nor,
  in Firefox, fields), and ignores soft hyphens and zero-width characters when matching.
- Matches inside fields are marked with the same **yellow highlight** as page matches
  (drawn over the field), and the active one is selected in the field.
- **Leading and trailing spaces in the query are ignored** by default, so a phrase pasted
  with extra spaces still finds its text; the ␣ button in the panel toggles it.
- Searches **same-origin iframes** too: their matches join the same result list and are
  highlighted inside the frame.
- Lists the results with the **match number**, the **text before** and **after** it and
  the type of block it belongs to (paragraph, list item, table cell…).
- **Clicking a result** scrolls the page to it – even when the match sits deep down or
  inside a scrollable box.
- **While you type**, the page jumps to the first match (on by default), so no Enter is
  needed just to see where the matches are.
- **Hovering a result** highlights the phrase on the page and outlines the whole
  surrounding block (paragraph, cell, list item…), so it is not lost in a wall of text.
- Optionally, hovering a result can **scroll to the match** when it is not visible.
  The delay is configurable in milliseconds (0 = instantly).
- Optional **document map** (minimap) in the panel: a schematic thumbnail of the whole
  page with markers for every match and a prominent blue frame around the visible part.
  Click the map to jump, click a marker to go to that match, drag the frame (or anywhere
  on the map) to scroll the page smoothly.
- Optional **centered content** for wide monitors (enabled by default): the top/bottom
  panel keeps the full window width and only its content is limited to 1100 px and
  centered. Use the **floating** mode when you do not want a full-width bar.
- All matches are highlighted **yellow** on the page, the current one **orange**.
- Moving between results: **Enter / Shift+Enter**, **F3 / Shift+F3**, arrow keys.
- Optionally **takes over Ctrl+F** (can be disabled in the settings), including when the
  focus is inside an embedded frame.
- The panel can be docked **bottom, top, right or left**, or left **floating** like a
  window: drag it by its header, drop it anywhere and resize it from the bottom-right
  corner. It docks **right by default** and opens at a comfortable 680 × 400 when
  floating, wrapping its header into two rows when you make it narrow.
- In the top/bottom panel the whole header sits on **one row** (search toggles, field,
  navigation, settings, close); the side panel keeps two rows.
- Toggles right in the panel: match case, whole words, regular expression, show context,
  highlight all matches.
- Light / dark theme, or theme following the system.
- The panel is pre-filled with the text currently selected on the page.

## Installation

First build the `dist/` folder (it is not committed to the repository):

```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

### Brave (and Chrome/Edge)

1. Open `brave://extensions` (or `chrome://extensions` in Chrome).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick the `dist/brave` folder.
4. The extension appears in the toolbar; click its icon to open or close the panel.

Alternatively install the packed ZIP from `dist/find-all-panel-brave-v1.0.7.zip`
(unpack it and load it as an unpacked extension).

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Pick `dist/firefox/manifest.json` or `dist/find-all-panel-firefox-v1.0.7.xpi`.

> Firefox Release does not allow permanent installation of unsigned add-ons. A temporary
> add-on lasts until the browser restarts. For a permanent install the add-on has to be
> signed (e.g. through [AMO](https://addons.mozilla.org/developers/) and `web-ext sign`),
> or you need Firefox Developer Edition / Nightly with signature checks disabled.

The Firefox manifest declares
`browser_specific_settings.gecko.data_collection_permissions` with `required: ["none"]` –
the extension neither collects nor sends any data. AMO requires this for new submissions.

## Usage

| Shortcut | Action |
| --- | --- |
| `Ctrl` + `F` | Open the search panel (can be disabled in the settings) |
| `Ctrl` + `Shift` + `F` | Open / close the panel |
| `Enter` | Next match |
| `Shift` + `Enter` | Previous match |
| `F3` / `Shift` + `F3` | Next / previous match |
| `Esc` | Close the panel, even when the page has the focus |

The panel also has these buttons:

- `Aa` – match case
- `words` – whole words only
- `.*` – regular expression
- `context` – show the text before and after the match
- `all` – highlight all matches on the page
- sliders icon – settings
- arrow-in-circle icon – search the page again (useful on dynamic pages)

## Settings

The settings open from the icon in the panel or from the extension menu.

- **Panel position** – bottom / top / right / left / floating; **right** is the default.
  The floating panel can be dragged by its header and resized from the bottom-right
  corner; position and size are remembered.
- **Panel height / width** – default size; you can also change it by dragging the edge.
- **Center panel content** – enabled by default, shown only for the top and bottom
  positions. The panel keeps the full window width; only its content is limited to
  1100 px and centered. Side and floating panels are unaffected.
- **Smooth scrolling** – *short distances only* (default, up to two screens), *always*
  or *never*. On long pages the animation feels slow, so distant targets jump straight
  there.
- **Scroll to the first match while typing** – on by default; Enter and the arrow keys
  then step through the matches.
- **Context length** – how many characters before and after the match are shown.
- **Show context**, **Highlight all matches**.
- **Ignore diacritics** – on by default: `parez` also finds `pařez`, `cesky` finds
  `česky`. Turn it off for exact matching.
- **Ignore leading and trailing spaces in the query** – on by default; a phrase pasted
  with extra spaces still finds its text. The ␣ button in the panel toggles it too.
- **Take over Ctrl+F** – disable it if you want the native browser search (then open the
  panel with `Ctrl+Shift+F` or the toolbar icon).
- **Pre-fill selected text**.
- **Scroll to the match on hover** – when a result is not visible, hovering it scrolls
  there. Off by default.
- **Hover scroll delay** – in milliseconds; `0` means instantly, a higher value prevents
  jumping while moving quickly through the list.
- **Show document map** – turns on the vertical thumbnail with match markers.
- **Maximum number of matches** – protection against extremely long pages (default 1000).
- **Theme** – system / light / dark.

## How it works

1. When searching, the page DOM is walked and an index is built from the visible text
   nodes, grouped by block (paragraph, list item, table cell…). That is why a phrase split
   across several elements is still found.
2. The query is matched as a regular expression (optionally case-insensitive, whole words
   only or a user-supplied regex).
3. Page highlighting uses the **CSS Custom Highlight API** (`::highlight`), so the page
   text is never rewritten and the page cannot break. The extension only adds its own
   panel element (and, for top/bottom docks, a hidden spacer).
4. The panel lives in a **shadow DOM**, so page styles do not affect it.
5. When the panel opens at the bottom/top, an invisible spacer is inserted into the
   document so that even the last match can be scrolled above the panel instead of
   staying hidden underneath it.
6. The document map is schematic: the thumbnail is drawn from the text blocks of the page,
   match markers and the visible-part frame are drawn on top. Clicking the map or a marker
   scrolls the page accordingly.

## Limitations

- Only the page and its **same-origin frames** are searched. Frames from another origin
  cannot be read by the browser and are skipped.
- Text in **closed shadow DOM**, in `canvas` and in **PDF files** is not searched. A PDF
  viewer either hides the text completely or exposes only the pages it has rendered, so
  the extension shows a short explanation, skips embedded PDFs and leaves `Ctrl+F` to
  the viewer's own find, which covers the whole file.
- Text in hidden elements (`display:none`, `visibility:hidden`, the `hidden` attribute,
  `inert`), scripts and similar is skipped – just like the native search.
- A match inside a **text field** cannot use `::highlight` (field text is not a text
  node), so yellow boxes are drawn over the field instead; the active match is selected
  in the field, and Enter and the arrow keys keep walking the list until you start typing.
  A select box can only be focused, not text-selected. Password and hidden fields and
  placeholders are not searched.
- A phrase spanning two separate blocks (e.g. two paragraphs) is not found; inside one
  block (even across inline elements) it is.
- The side panel **overlays** the page (like a sidebar). If that bothers you, use the
  bottom panel or make the panel smaller / close it.
- The document map is a **schematic thumbnail** built from text blocks, not a real
  screenshot. It does not show images or the exact graphic layout.
- In older Firefox versions without the CSS Custom Highlight API (before 140) hover and
  click highlighting works through overlay boxes, but the persistent yellow highlight of
  all matches is not shown and the “all” toggle is disabled with a tooltip.
- On pages that handle `Ctrl+F` themselves (e.g. Google Docs) it may be better to turn
  the `Ctrl+F` takeover off in the settings.

## Project structure

```
src/                 extension sources
  content.js         panel, text index, search, highlighting
  page.css           styles for ::highlight on the page
  background.js      toolbar, keyboard shortcut, opening the settings
  frames.js          Ctrl+F relay for sub-frames (panel lives in the top frame)
  options.html/css/js settings page
  icons/             icons
  _locales/cs/       Czech strings (messages.json)
  _locales/en/       English strings (messages.json)
manifests/
  chrome.json        Brave/Chrome manifest (MV3, service worker)
  firefox.json       Firefox manifest (MV3, background scripts)
dist/                build output (brave/, firefox/, ZIPs, XPI)
test/                demo pages and automated tests
build.ps1            builds dist/ and the ZIPs
CHANGELOG.md         release history
```

## Development and build

```powershell
# build dist\brave, dist\firefox and the ZIPs
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

Never edit files in `dist/`; after changing `src/` or `manifests/` run the build (or
reload the extension in the browser).

### Automated tests

The tests use the demo page `test/demo.html` and start the browsers in the background.

```powershell
# local HTTP server (in one window)
python -m http.server 8765 --bind 127.0.0.1 --directory test

# Brave/Chrome compatible test in Microsoft Edge (Chromium) over CDP
node test/test-edge.mjs

# Firefox test over Marionette (requires Firefox installed)
node test/test-firefox.mjs

# static check of the translations (cs/en key parity, used keys)
node test/test-i18n.mjs

# runtime localization test in Edge for cs-CZ and en-US
node test/test-i18n-browser.mjs
```

The tests cover opening the panel, match count, context, highlighting, hover, click and
scrolling, the document map, dragging in the map, the hover-scroll delay, the centered
layout, switching settings, the dark theme, opening the options page and localization into
Czech and English. They require Node.js 22+ (for the global `WebSocket`).

## Permissions

The extension uses:

- `storage` – to save the settings,
- access to all pages (`<all_urls>`) – so the panel can run on any page and can take over
  `Ctrl+F`.

No data is sent anywhere; everything runs locally in the browser. The full privacy policy
is in [PRIVACY.md](PRIVACY.md).

## Changelog

What changed in each release is in [CHANGELOG.md](CHANGELOG.md).

## License

[Mozilla Public License 2.0](LICENSE) – the source code may be used, modified and
distributed freely, including commercially; modified files must stay under MPL 2.0.
