/*
 * Find All - Ctrl+F relay for sub-frames.
 *
 * The panel only exists in the top frame. When the focus sits inside a
 * sub-frame (ads, embedded widgets, editors), the top frame never sees the key
 * event and the browser opens its own find bar instead. This script runs in
 * every frame, swallows Ctrl+F there and asks the panel in the top frame to
 * open, so the first key press behaves the same everywhere.
 */
(() => {
  'use strict';

  if (window.top === window) return;

  const hasBrowserApi = typeof browser !== 'undefined' && browser && browser.runtime;
  const api = hasBrowserApi ? browser : chrome;

  let intercept = true;

  function applyStored(stored) {
    if (stored && typeof stored.interceptCtrlF === 'boolean') {
      intercept = stored.interceptCtrlF;
    }
  }

  function readSettings() {
    try {
      if (hasBrowserApi) {
        api.storage.sync.get({ interceptCtrlF: true }).then(applyStored, () => {});
      } else {
        api.storage.sync.get({ interceptCtrlF: true }, applyStored);
      }
    } catch (e) {
      // Ignore; interception stays on by default.
    }
  }

  function onKeyDown(event) {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      // The panel lives in the top frame; let Escape in a sub-frame dismiss it.
      // postMessage keeps this out of the background service worker, and the
      // key is not cancelled so the page keeps its own Escape behaviour.
      try {
        window.top.postMessage({ type: 'FINDALL_CLOSE_REQUEST' }, '*');
      } catch (e) {
        // Ignore.
      }
      return;
    }
    if (!intercept) return;
    // PDF viewers own Ctrl+F and can search the whole file; relaying the key to
    // our panel would only see the pages they happen to have rendered.
    if (isPdfFrame()) return;
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const key = event.key;
    if (key !== 'f' && key !== 'F') return;
    event.preventDefault();
    event.stopPropagation();
    try {
      api.runtime.sendMessage({ type: 'FINDALL_CTRL_F_IN_FRAME' });
    } catch (e) {
      // Ignore; the browser keeps its own behaviour.
    }
  }

  function isPdfFrame() {
    try {
      if (document.contentType === 'application/pdf') return true;
      if (document.querySelector('#viewer.pdfViewer, #viewerContainer .pdfViewer, .pdfViewer .page')) {
        return true;
      }
    } catch (e) {
      // Ignore.
    }
    return false;
  }

  try {
    api.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync' && area !== 'local') return;
      const change = changes.interceptCtrlF;
      if (change && typeof change.newValue === 'boolean') intercept = change.newValue;
    });
  } catch (e) {
    // Ignore.
  }

  readSettings();
  window.addEventListener('keydown', onKeyDown, true);
})();
