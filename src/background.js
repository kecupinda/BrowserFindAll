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

async function sendToTopFrame(tabId, message) {
  if (typeof tabId !== 'number') return;
  try {
    const result = api.tabs.sendMessage(tabId, message, { frameId: 0 });
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch (e) {
    // No content script in the top frame (XML pages, PDF viewer...).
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
    if (message.type === 'FINDALL_CTRL_F_IN_FRAME') {
      // A sub-frame has the focus and saw Ctrl+F; open the panel in the top frame.
      sendToTopFrame(sender && sender.tab ? sender.tab.id : null, { type: 'FINDALL_OPEN' });
      return false;
    }
    if (message.type === 'FINDALL_CLOSE_REQUEST') {
      // Escape inside a sub-frame dismisses the panel that lives in the top frame.
      sendToTopFrame(sender && sender.tab ? sender.tab.id : null, { type: 'FINDALL_CLOSE' });
      return false;
    }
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
