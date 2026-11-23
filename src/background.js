/*
 * Find All - background service worker / event page.
 *
 * Keeps the browser UI (toolbar button, keyboard shortcut, options page)
 * connected with the panel that lives in the page's content script.
 */

'use strict';

const api = (typeof browser !== 'undefined' && browser && browser.runtime) ? browser : chrome;

async function togglePanelInTab(tab) {
  if (!tab || typeof tab.id !== 'number') return;
  try {
    await api.tabs.sendMessage(tab.id, { type: 'FINDALL_TOGGLE' });
  } catch (e) {
    // No content script in this tab (browser pages, store pages, PDF viewer...).
  }
}

async function togglePanelInActiveTab() {
  try {
    const tabs = await api.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs.length) await togglePanelInTab(tabs[0]);
  } catch (e) {
    // Ignore.
  }
}

try {
  api.action.onClicked.addListener((tab) => {
    togglePanelInTab(tab);
  });
} catch (e) {
  // Ignore.
}

try {
  api.commands.onCommand.addListener((command) => {
    if (command === 'toggle-find-panel') togglePanelInActiveTab();
  });
} catch (e) {
  // Ignore.
}

try {
  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;
    if (message.type === 'FINDALL_OPEN_OPTIONS') {
      try {
        api.runtime.openOptionsPage();
      } catch (e) {
        // Ignore.
      }
      if (typeof sendResponse === 'function') sendResponse({ ok: true });
      return false;
    }
    return false;
  });
} catch (e) {
  // Ignore.
}

try {
  api.runtime.onInstalled.addListener((details) => {
    if (details && details.reason === 'install') {
      try {
        api.runtime.openOptionsPage();
      } catch (e) {
        // Ignore.
      }
    }
  });
} catch (e) {
  // Ignore.
}
