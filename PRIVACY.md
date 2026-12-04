# Privacy Policy — Find All

Last updated: 24 November 2026

Find All is a browser extension for Brave, Chrome, Firefox and other Chromium-based
browsers that adds a VS Code-style search panel to the page you are reading.

## Summary

**Find All does not collect, store, transmit or sell any personal data.** Everything the
extension does happens locally in your browser.

## What the extension does not do

- No analytics, telemetry or crash reporting.
- No user accounts and no sign-in.
- No network requests to the developer or to any third party.
- No advertising, tracking or profiling.
- No selling or sharing of data with anyone.

## Data the extension stores

The extension saves only your own preferences, using the browser's built-in storage API:
panel position and size, theme, context length, the search toggles (match case, whole
words, regular expression, highlight all), diacritics sensitivity, the Ctrl+F takeover,
pre-filling the selected text, the scroll-on-type and hover-scroll options with the hover
delay, minimap visibility, centered layout, smooth scrolling and the maximum number of
matches.

On Chrome and Brave these preferences may be synced across your devices through your own
browser account (`chrome.storage.sync`). That sync is handled by the browser and your
account provider; the developer of this extension has no access to it. Where sync is not
available, the extension falls back to local storage in the browser profile.

## Page content

To find matches, the extension reads the visible text of the page in the active tab. That
text is used only to build a local index of the matches for the phrase you typed. It is
never stored, never sent anywhere and disappears when the page is closed or the panel is
dismissed. Highlighting is done with the CSS Custom Highlight API, which does not modify the
page content; the extension only adds its own panel element to the page.

## Permissions and why they are needed

| Permission | Purpose |
| --- | --- |
| `storage` | Save the preferences listed above. |
| Host permission (`<all_urls>`) | Run the search panel on any page the user chooses to search, read that page's visible text, and let the panel replace the browser's own Ctrl+F. |

## Third parties

None. The extension includes no third-party services, no remote scripts and no remote
configuration.

## Children's privacy

The extension is not directed at children and collects no data from anyone.

## Changes to this policy

If this policy ever changes, the new version will be published in this file in the project
repository, and the "Last updated" date above will be refreshed.

## Contact

Questions about this policy can be raised in the project's issue tracker:
<https://github.com/kecupinda/BrowserFindAll/issues>

## Source code

The full source code is public and licensed under the Mozilla Public License 2.0:
<https://github.com/kecupinda/BrowserFindAll>
