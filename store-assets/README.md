# Find All — store listing screenshots

Ready-to-upload **1280 × 800 PNG** screenshots in English, captured from the real
extension UI. They use the English interface and a fictional English article page.

| # | File | Headline | Use |
|---|------|----------|-----|
| 1 | `01-find-every-match.png` | Find every match. Instantly. | Hero / first screenshot |
| 2 | `02-see-it-in-context.png` | See it in context. | Hover highlight and block outline |
| 3 | `03-document-map.png` | A map of every match. | Minimap / document overview |
| 4 | `04-your-layout.png` | Search your way. | Right dock, layout and centering |
| 5 | `05-dark-theme.png` | Easy on the eyes. | Dark theme |
| 6 | `06-settings.png` | Make it yours. | Settings, with Floating selected |
| 7 | `07-floating-panel.png` | Put it where you want it. | Floating, draggable panel |

The Chrome Web Store allows up to five screenshots. A good set is **01, 02, 03, 04
and 07** (or 05 instead of 04 for the dark theme). Firefox AMO allows more, so all
seven fit there.

**Note:** “Center panel content” is enabled by default and only insets the content
of the top/bottom panel (the bar itself stays full width). Screenshot 06 shows it
together with the new **Floating** position, and 07 shows the floating panel itself.

## Captions

- **01** — Search the whole page and move through every result with context.
- **02** — Hover a result to highlight the match and outline its block on the page.
- **03** — See where every hit is and drag through the page at a glance.
- **04** — Dock the panel top, bottom, or to the side. Center it on wide screens.
- **05** — A panel that follows your system theme, day or night.
- **06** — Every detail is a click away.
- **07** — Drag the panel by its header, resize it from the corner, and it stays there.

## Regenerating

The source page and composition live in `test/`:

- `test/demo-en.html` — English demo article.
- `test/store-capture.mjs` — captures the raw extension screenshots (`test/store/raw`).
- `test/store/marketing.html` — caption layouts.
- `test/store-compose.mjs` — renders the 2× compositions (`test/store/marketing`).
- Downscale the 2× images to 1280 × 800 into `store-assets/`.

The extension UI is switched to English with `--lang=en-US`; the screenshots show
the actual product, not a mockup.
