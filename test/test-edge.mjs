import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9226;
const EXT = path.resolve('dist/brave');
const PROFILE = path.join(process.env.TEMP || '.', 'findall-edge-test-profile');
const URL = 'http://127.0.0.1:8765/demo.html';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(name, condition, detail) {
  if (condition) {
    console.log('PASS  ' + name);
  } else {
    failures++;
    console.log('FAIL  ' + name + (detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''));
  }
}

class Cdp {
  constructor(url) {
    this.url = url;
    this.seq = 0;
    this.pending = new Map();
    this.events = [];
  }
  async open() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        this.pending.delete(msg.id);
        if (msg.error) pending.reject(new Error(msg.error.message));
        else pending.resolve(msg.result);
      } else {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function waitForEndpoint() {
  for (let i = 0; i < 150; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (response.ok) return await response.json();
    } catch {}
    await sleep(150);
  }
  throw new Error('DevTools endpoint did not start');
}

function launch() {
  return spawn(EDGE, [
    '--headless=new',
    '--disable-gpu',
    '--lang=cs-CZ',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + PROFILE,
    '--disable-extensions-except=' + EXT,
    '--load-extension=' + EXT,
    '--window-size=1280,900',
    URL
  ], { stdio: 'ignore' });
}

async function main() {
  await rm(PROFILE, { recursive: true, force: true });
  const child = launch();
  let cdp;
  let optionsCdp;
  try {
    await waitForEndpoint();
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page' && t.url.includes('demo.html'));
    if (!page) throw new Error('Demo page target not found');

    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.enable');
    await sleep(900);

    let extensionContextId = null;
    let extensionId = null;
    for (const event of cdp.events) {
      if (event.method !== 'Runtime.executionContextCreated') continue;
      const context = event.params.context;
      if (context.origin && context.origin.startsWith('chrome-extension://')) {
        extensionContextId = context.id;
        extensionId = context.origin.split('://')[1];
      }
    }
    check('content script execution context found', !!extensionContextId, extensionId);

    async function extEval(expression, awaitPromise = false) {
      const result = await cdp.send('Runtime.evaluate', {
        expression,
        contextId: extensionContextId,
        returnByValue: true,
        awaitPromise,
        userGesture: true
      });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      }
      return result.result.value;
    }

    async function refreshExtensionContext(timeout = 6000) {
      // A navigation gives the isolated world a new context id; the cached one
      // from the first page then answers "Cannot find context with specified id".
      const previous = extensionContextId;
      const deadline = Date.now() + timeout;
      for (;;) {
        let id = null;
        for (const event of cdp.events) {
          if (event.method !== 'Runtime.executionContextCreated') continue;
          const context = event.params.context;
          if (context.origin && context.origin.startsWith('chrome-extension://')) id = context.id;
        }
        if (id && id !== previous) {
          extensionContextId = id;
          return id;
        }
        if (Date.now() >= deadline) return extensionContextId;
        await sleep(120);
      }
    }

    async function pageEval(expression) {
      const result = await cdp.send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true
      });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      }
      return result.result.value;
    }

    async function key(key, code, modifiers = 2) {
      const vk = key.length === 1
        ? key.toUpperCase().charCodeAt(0)
        : (key === 'Escape' ? 27 : 0);
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown', modifiers, key, code,
        windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk
      });
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp', modifiers, key, code,
        windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk
      });
    }

    async function setQuery(text) {
      await pageEval(`(() => {
        const root = document.getElementById('findall-panel-host').shadowRoot;
        const input = root.getElementById('query');
        input.value = ${JSON.stringify(text)};
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
    }

    async function getState() {
      return pageEval(`(() => {
        const host = document.getElementById('findall-panel-host');
        const root = host && host.shadowRoot;
        const results = root && root.getElementById('results');
        const rows = root ? [...root.querySelectorAll('.row')] : [];
        const rect = host ? host.getBoundingClientRect() : null;
        return {
          host: !!host,
          display: host ? host.style.display : null,
          panelPosition: root && root.getElementById('panel')?.dataset.position,
          rect: rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom } : null,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          clientWidth: document.documentElement.clientWidth,
          count: root && root.getElementById('count')?.textContent,
          countTitle: root && root.getElementById('count')?.title,
          emptyHidden: root && root.getElementById('empty')?.hidden,
          emptyTitle: root && root.getElementById('empty-title')?.textContent,
          rowCount: rows.length,
          rowTexts: rows.slice(0, 3).map((row) => row.textContent.trim()),
          preCount: root ? root.querySelectorAll('.row .pre').length : 0,
          postCount: root ? root.querySelectorAll('.row .post').length : 0,
          minimap: (() => {
            const rail = root && root.getElementById('minimap');
            const canvas = root && root.getElementById('minimap-canvas');
            const view = root && root.getElementById('minimap-view');
            return rail ? {
              hidden: rail.hidden,
              markers: rail.dataset.markers || '',
              active: rail.dataset.active || '',
              canvasWidth: canvas ? canvas.width : 0,
              canvasHeight: canvas ? canvas.height : 0,
              viewTop: view ? (parseFloat(view.style.top) || 0) : 0,
              viewHeight: view ? (parseFloat(view.style.height) || 0) : 0
            } : null;
          })(),
          scrollY: window.scrollY,
          scrollHeight: document.documentElement.scrollHeight
        };
      })()`);
    }

    async function waitUntil(fn, timeout = 6000) {
      const start = Date.now();
      let value;
      while (Date.now() - start < timeout) {
        value = await fn();
        if (value) return value;
        await sleep(120);
      }
      return value;
    }

    async function highlightSizes() {
      return extEval(`(() => {
        const sizes = {};
        for (const name of ['findall-all', 'findall-active', 'findall-hover']) {
          const hl = CSS.highlights.get(name);
          sizes[name] = hl ? hl.size : 0;
        }
        return sizes;
      })()`);
    }

    // --- open panel with Ctrl+F -------------------------------------
    await key('f', 'KeyF', 2);
    await waitUntil(async () => {
      const state = await getState();
      return state.host && state.display === 'block' ? state : null;
    });
    let state = await getState();
    check('Ctrl+F opened panel', state.host && state.display === 'block', state.display);
    check('panel docks right by default', state.panelPosition === 'right' &&
      Math.abs(state.rect.right - state.clientWidth) < 2 &&
      state.rect.width > 200 && state.rect.width < 700 &&
      state.rect.height > state.innerHeight - 2, state.rect);

    // The layout tests below use the bottom bar.
    await extEval(`chrome.storage.sync.set({ position: 'bottom', height: 300 })`, true);
    state = await waitUntil(async () => {
      const s = await getState();
      return s.panelPosition === 'bottom' && Math.abs(s.rect.height - 300) <= 2 ? s : null;
    }, 8000);
    check('panel docked at bottom with the default height', !!state &&
      state.rect.bottom <= state.innerHeight + 1 &&
      state.rect.bottom > state.innerHeight - 20 &&
      state.rect.width <= state.innerWidth + 1, state && state.rect);

    // --- landscape header is one row with the requested order ----------
    const header = await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, cy: (r.top + r.bottom) / 2 };
      };
      const toolbar = root.querySelector('.toolbar');
      const field = root.querySelector('.field');
      const toggles = [...root.querySelectorAll('.tg')].map(box);
      return {
        toolbarHeight: toolbar.getBoundingClientRect().height,
        field: box(field),
        toggles,
        firstToggle: toggles.length ? Math.min(...toggles.map((t) => t.left)) : null,
        lastToggleRight: toggles.length ? Math.max(...toggles.map((t) => t.right)) : null,
        prev: box(root.getElementById('prev')),
        next: box(root.getElementById('next')),
        refresh: box(root.getElementById('refresh')),
        settings: box(root.getElementById('settings')),
        close: box(root.getElementById('close'))
      };
    })()`);
    const headerCenters = [header.field, header.prev, header.next, header.refresh, header.settings, header.close]
      .map((item) => item.cy);
    const centerSpread = Math.max(...headerCenters) - Math.min(...headerCenters);
    check('landscape header fits on one row', header.toolbarHeight < 60 && centerSpread < 6, {
      toolbarHeight: header.toolbarHeight, centerSpread
    });
    check('landscape header order: toggles, field, prev, next, refresh, settings, close',
      header.firstToggle < header.field.left &&
      header.lastToggleRight <= header.field.left &&
      header.field.right <= header.prev.left + 1 &&
      header.prev.right <= header.next.left &&
      header.next.right <= header.refresh.left &&
      header.refresh.right <= header.settings.left &&
      header.settings.right <= header.close.left,
      {
        firstToggle: header.firstToggle,
        lastToggleRight: header.lastToggleRight,
        field: header.field,
        prev: header.prev,
        next: header.next,
        refresh: header.refresh,
        settings: header.settings,
        close: header.close
      });

    // --- optional centered layout ---------------------------------------
    const centeringGeometry = () => pageEval(`(() => {
      const host = document.getElementById('findall-panel-host');
      const root = host.shadowRoot;
      const panel = root.getElementById('panel');
      const results = root.getElementById('results').getBoundingClientRect();
      const firstToggle = root.querySelector('.tg').getBoundingClientRect();
      const close = root.getElementById('close').getBoundingClientRect();
      const hostRect = host.getBoundingClientRect();
      return {
        centered: panel.classList.contains('centered'),
        results: { left: results.left, right: results.right, width: results.width },
        firstToggleLeft: firstToggle.left,
        closeRight: close.right,
        host: { left: hostRect.left, right: hostRect.right, width: hostRect.width },
        innerWidth: window.innerWidth,
        clientWidth: document.documentElement.clientWidth
      };
    })()`);

    await extEval(`chrome.storage.sync.set({ centerContent: true })`, true);
    await waitUntil(async () => {
      const geometry = await centeringGeometry();
      return geometry.centered && Math.abs(geometry.results.width - 1100) < 4 ? geometry : null;
    }, 8000);
    const centered = await centeringGeometry();
    check('centered layout keeps the results at 1100 px',
      centered.centered && Math.abs(centered.results.width - 1100) < 4, centered.results);
    check('centered layout keeps the bar full width',
      Math.abs(centered.host.width - centered.clientWidth) < 2, centered.host);
    check('centered layout centers both toolbar and results',
      Math.abs(centered.firstToggleLeft - centered.results.left) < 3 &&
      Math.abs(centered.closeRight - centered.results.right) < 3 &&
      Math.abs((centered.results.left - centered.host.left) -
        (centered.host.right - centered.results.right)) < 3,
      centered);

    await extEval(`chrome.storage.sync.set({ centerContent: false })`, true);
    await waitUntil(async () => {
      const geometry = await centeringGeometry();
      return !geometry.centered ? geometry : null;
    }, 8000);
    const uncentered = await centeringGeometry();
    check('centered layout can be turned off',
      !uncentered.centered && uncentered.results.width > 1100, uncentered);
    check('without centering the panel spans the window',
      uncentered.host.width > uncentered.clientWidth - 3, uncentered);

    // --- floating panel: saved spot, drag and resize ---------------------
    await extEval(`chrome.storage.sync.set({
      position: 'floating', floatX: 120, floatY: 90, floatWidth: 520, floatHeight: 320
    })`, true);

    const floatingGeometry = () => pageEval(`(() => {
      const host = document.getElementById('findall-panel-host');
      const root = host.shadowRoot;
      const panel = root.getElementById('panel');
      const grip = root.querySelector('.float-grip');
      const rect = host.getBoundingClientRect();
      return {
        position: panel.dataset.position,
        layout: panel.dataset.layout,
        gripVisible: !!grip && getComputedStyle(grip).display !== 'none',
        rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
      };
    })()`);

    const floating = await waitUntil(async () => {
      const geometry = await floatingGeometry();
      return geometry.position === 'floating' ? geometry : null;
    }, 8000);
    check('floating panel uses its saved position', floating &&
      Math.abs(floating.rect.left - 120) < 2 && Math.abs(floating.rect.top - 90) < 2, floating && floating.rect);
    check('floating panel uses its saved size', floating &&
      Math.abs(floating.rect.width - 520) < 2 && Math.abs(floating.rect.height - 320) < 2,
      floating && floating.rect);
    check('floating panel shows the drag grip', !!floating && floating.gripVisible === true,
      floating && floating.gripVisible);
    check('floating panel reuses the landscape header', !!floating && floating.layout === 'landscape',
      floating && floating.layout);

    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const grip = root.querySelector('.float-grip');
      const rect = grip.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      grip.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, cancelable: true, composed: true, button: 0, clientX: x, clientY: y
      }));
      window.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, buttons: 1, clientX: x + 140, clientY: y + 60
      }));
      window.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, clientX: x + 140, clientY: y + 60
      }));
    })()`);
    await sleep(350);

    const dragged = await floatingGeometry();
    check('dragging the grip moves the floating panel',
      Math.abs(dragged.rect.left - 260) < 3 && Math.abs(dragged.rect.top - 150) < 3, dragged.rect);
    const dragStored = await extEval(`chrome.storage.sync.get({ floatX: null, floatY: null })`, true);
    check('drag position is persisted',
      Math.abs(Number(dragStored.floatX) - dragged.rect.left) < 3 &&
      Math.abs(Number(dragStored.floatY) - dragged.rect.top) < 3, dragStored);

    // --- the same lost-pointer trap while dragging the header -------------
    const lostDrag = await pageEval(`(() => {
      const host = document.getElementById('findall-panel-host');
      const root = host.shadowRoot;
      const grip = root.querySelector('.float-grip');
      const rect = grip.getBoundingClientRect();
      const box = () => {
        const r = host.getBoundingClientRect();
        return { left: Math.round(r.left), top: Math.round(r.top) };
      };
      const start = box();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      grip.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1,
        pointerId: 9, clientX: cx, clientY: cy
      }));
      window.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, buttons: 1, pointerId: 9, clientX: cx + 40, clientY: cy + 20
      }));
      const moved = box();
      // Released over an iframe: only a plain move with no button arrives.
      window.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, buttons: 0, pointerId: 9, clientX: cx + 250, clientY: cy + 120
      }));
      const released = box();
      window.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, buttons: 1, pointerId: 9, clientX: cx + 500, clientY: cy + 300
      }));
      return { start, moved, released, afterHover: box() };
    })()`);
    check('a lost release stops dragging the panel',
      Math.abs(lostDrag.moved.left - (lostDrag.start.left + 40)) <= 1 &&
      Math.abs(lostDrag.released.left - lostDrag.moved.left) <= 1,
      lostDrag);
    check('a move after the lost release does not keep dragging',
      Math.abs(lostDrag.afterHover.left - lostDrag.moved.left) <= 1 &&
      Math.abs(lostDrag.afterHover.top - lostDrag.moved.top) <= 1,
      lostDrag);

    await pageEval(`(() => {
      const host = document.getElementById('findall-panel-host');
      const root = host.shadowRoot;
      const resizer = root.getElementById('resizer');
      const rect = host.getBoundingClientRect();
      const x = rect.right - 6;
      const y = rect.bottom - 6;
      resizer.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, cancelable: true, composed: true, button: 0, clientX: x, clientY: y
      }));
      window.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, buttons: 1, clientX: x + 80, clientY: y + 50
      }));
      window.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, clientX: x + 80, clientY: y + 50
      }));
    })()`);
    await sleep(350);

    const resized = await floatingGeometry();
    check('the corner grip resizes the floating panel',
      Math.abs(resized.rect.width - (dragged.rect.width + 80)) < 4 &&
      Math.abs(resized.rect.height - (dragged.rect.height + 50)) < 4, resized.rect);
    const sizeStored = await extEval(`chrome.storage.sync.get({ floatWidth: 0, floatHeight: 0 })`, true);
    check('floating size is persisted',
      Math.abs(Number(sizeStored.floatWidth) - resized.rect.width) < 4 &&
      Math.abs(Number(sizeStored.floatHeight) - resized.rect.height) < 4, sizeStored);

    // --- a lost pointerup must not leave the resize armed -----------------
    const lostPointer = await pageEval(`(() => {
      const host = document.getElementById('findall-panel-host');
      const root = host.shadowRoot;
      const resizer = root.getElementById('resizer');
      const rect = host.getBoundingClientRect();
      const x = rect.right - 6;
      const y = rect.bottom - 6;
      const width = () => host.getBoundingClientRect().width;
      resizer.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1,
        pointerId: 7, clientX: x, clientY: y
      }));
      window.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, buttons: 1, pointerId: 7, clientX: x + 40, clientY: y + 20
      }));
      const during = width();
      // Released over an iframe: no pointerup ever reached the top window.
      window.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, buttons: 0, pointerId: 7, clientX: x + 200, clientY: y + 100
      }));
      const afterRelease = width();
      // Coming back to the panel with the button up must not resize either.
      window.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, buttons: 1, pointerId: 7, clientX: x + 400, clientY: y + 200
      }));
      return { base: rect.width, during, afterRelease, afterHover: width() };
    })()`);
    check('a release we never heard about stops the resize',
      lostPointer.during > lostPointer.base + 20 && lostPointer.afterRelease === lostPointer.during,
      lostPointer);
    check('a move after the lost release does not keep resizing',
      lostPointer.afterHover === lostPointer.during, lostPointer);

    // --- narrow floating panel: stable header -----------------------------
    const narrowGeometry = () => pageEval(`(() => {
      const host = document.getElementById('findall-panel-host');
      const root = host.shadowRoot;
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      };
      return {
        host: box(host),
        toolbar: box(root.querySelector('.toolbar')),
        field: box(root.querySelector('.field')),
        toggles: box(root.querySelector('.options-row')),
        prev: box(root.getElementById('prev')),
        next: box(root.getElementById('next')),
        close: box(root.getElementById('close'))
      };
    })()`);

    for (const width of [420, 300]) {
      await extEval(`chrome.storage.sync.set({
        floatX: 120, floatY: 90, floatWidth: ${width}, floatHeight: 340
      })`, true);
      const narrow = await waitUntil(async () => {
        const geometry = await narrowGeometry();
        return Math.abs((geometry.host.right - geometry.host.left) - width) < 2 ? geometry : null;
      }, 8000);
      check(`floating at ${width} px keeps the close button on the first row`,
        !!narrow && (narrow.close.top - narrow.toolbar.top) < 10 &&
        (narrow.host.right - narrow.close.right) < 16, narrow);
      check(`floating at ${width} px keeps prev and next on the same row`,
        !!narrow && Math.abs(narrow.prev.top - narrow.next.top) < 1, narrow);
      check(`floating at ${width} px moves the toggles below the field`,
        !!narrow && narrow.toggles.top >= narrow.field.bottom - 2, narrow);
    }

    await extEval(`chrome.storage.sync.set({
      position: 'bottom', centerContent: true, width: 460, height: 300, floatX: null, floatY: null
    })`, true);
    await waitUntil(async () => {
      const geometry = await floatingGeometry();
      return geometry.position === 'bottom' ? geometry : null;
    }, 8000);

    // --- real typing and keyboard isolation ---------------------------
    await pageEval(`(() => {
      window.__pageKeys = 0;
      window.addEventListener('keydown', () => { window.__pageKeys++; });
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.getElementById('query').focus();
    })()`);
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key: 'j', code: 'KeyJ',
      windowsVirtualKeyCode: 74, nativeVirtualKeyCode: 74,
      text: 'j', unmodifiedText: 'j'
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'j', code: 'KeyJ',
      windowsVirtualKeyCode: 74, nativeVirtualKeyCode: 74
    });
    await sleep(500);
    const typing = await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return { value: root.getElementById('query').value, pageKeys: window.__pageKeys };
    })()`);
    check('real typing reaches the search field', typing.value.includes('j'), typing.value);
    check('typing does not leak to page keyboard handlers', typing.pageKeys === 0, typing.pageKeys);

    // --- search -------------------------------------------------------
    await setQuery('hledaná fráze');
    await waitUntil(async () => {
      const s = await getState();
      return s.count === '16' ? s : null;
    });
    state = await getState();
    check('search found 16 occurrences', state.count === '16', { count: state.count, title: state.countTitle });
    check('results rendered', state.rowCount > 0, state.rowCount);
    check('context before/after rendered', state.preCount > 0 && state.postCount > 0,
      { pre: state.preCount, post: state.postCount });
    check('snippet contains match', (state.rowTexts[0] || '').includes('hledaná fráze'), state.rowTexts[0]);

    let sizes = await highlightSizes();
    check('all occurrences highlighted', sizes['findall-all'] === 16, sizes);

    // --- Enter jumps to first match -----------------------------------
    await key('Enter', 'Enter', 0);
    await waitUntil(async () => {
      const s = await getState();
      return s.count === '1/16' ? s : null;
    });
    state = await getState();
    sizes = await highlightSizes();
    check('Enter activates a match', /^1\/16$/.test(state.count || ''), state.count);
    check('active highlight present', sizes['findall-active'] === 1, sizes);

    // --- hover highlights phrase on page ------------------------------
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const row = root.querySelector('.row');
      row.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    })()`);
    await sleep(250);
    sizes = await highlightSizes();
    const overlay = await pageEval(`(() => {
      const host = document.getElementById('findall-overlay-host');
      const root = host && host.shadowRoot;
      return root ? {
        boxes: root.querySelectorAll('.box.hover').length,
        rings: root.querySelectorAll('.ring.hover').length
      } : null;
    })()`);
    check('hover highlights phrase on page', sizes['findall-hover'] === 1, sizes);
    check('hover draws boxes and block ring', overlay && overlay.boxes > 0 && overlay.rings > 0, overlay);

    // --- click last result scrolls page -------------------------------
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const list = root.getElementById('results');
      list.scrollTop = list.scrollHeight;
      list.dispatchEvent(new Event('scroll'));
    })()`);
    await waitUntil(() => pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return !!root.querySelector('.row[data-i="15"]');
    })()`));
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const row = root.querySelector('.row[data-i="15"]');
      row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await waitUntil(async () => {
      const s = await getState();
      return s.scrollY > 500 && s.count === '16/16' ? s : null;
    });
    state = await getState();
    sizes = await highlightSizes();
    check('clicking a result scrolls the page down', state.scrollY > 500, {
      scrollY: state.scrollY, scrollHeight: state.scrollHeight, count: state.count
    });
    check('clicked result becomes active', /\/16$/.test(state.count || ''), state.count);
    check('active highlight still present', sizes['findall-active'] === 1, sizes);

    await sleep(900);
    const activeRect = await extEval(`(() => {
      const highlight = CSS.highlights.get('findall-active');
      const range = highlight ? [...highlight][0] : null;
      if (!range) return null;
      const rect = range.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
    })()`);
    const panelRect = (await getState()).rect;
    check('active match is scrolled into the area above the panel',
      activeRect && activeRect.top >= 0 && activeRect.bottom <= panelRect.top + 2,
      { activeRect, panelTop: panelRect.top });

    // --- optional scroll on hover --------------------------------------
    await extEval(`chrome.storage.sync.set({ scrollOnHover: true, hoverScrollDelay: 0 })`, true);
    await sleep(1500);
    const beforeHoverScroll = (await getState()).scrollY;
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const list = root.getElementById('results');
      list.scrollTop = 0;
      list.dispatchEvent(new Event('scroll'));
    })()`);
    await waitUntil(() => pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return !!root.querySelector('.row[data-i="0"]');
    })()`));
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const list = root.getElementById('results');
      list.dispatchEvent(new PointerEvent('pointerleave'));
      root.querySelector('.row[data-i="0"]').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    })()`);
    await waitUntil(async () => {
      const s = await getState();
      return s.scrollY < beforeHoverScroll - 200 ? s : null;
    }, 6000);
    await sleep(900);
    state = await getState();
    check('hover scrolls to an off-screen result when enabled',
      state.scrollY < beforeHoverScroll - 200,
      { beforeHoverScroll, after: state.scrollY });
    const hoverScrolledRect = await extEval(`(() => {
      const highlight = CSS.highlights.get('findall-hover');
      const range = highlight ? [...highlight][0] : null;
      if (!range) return null;
      const rect = range.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom };
    })()`);
    check('hover-scrolled result is visible above the panel',
      hoverScrolledRect && hoverScrolledRect.top >= 0 &&
      hoverScrolledRect.bottom <= state.rect.top + 2,
      { hoverRect: hoverScrolledRect, panelTop: state.rect.top });
    await extEval(`chrome.storage.sync.set({ scrollOnHover: false })`, true);
    await sleep(300);

    // --- document minimap ----------------------------------------------
    await extEval(`chrome.storage.sync.set({ showMinimap: true })`, true);
    await waitUntil(async () => {
      const s = await getState();
      return s.minimap && s.minimap.hidden === false &&
        s.minimap.markers === '16' && s.minimap.canvasWidth > 0 ? s : null;
    }, 8000);
    state = await getState();
    check('document minimap shows all 16 matches',
      state.minimap && state.minimap.hidden === false &&
      state.minimap.markers === '16' && state.minimap.canvasWidth > 0 &&
      state.minimap.canvasHeight > 0,
      state.minimap);
    check('minimap viewport indicator is visible',
      state.minimap && state.minimap.viewHeight > 0, state.minimap);

    await key('Enter', 'Enter', 0);
    await waitUntil(async () => {
      const s = await getState();
      return s.minimap && s.minimap.active === '0' && s.count === '1/16' ? s : null;
    });
    state = await getState();
    check('minimap tracks the active result',
      state.minimap && state.minimap.active === '0', state.minimap);

    await pageEval(`window.scrollTo({ top: 0, behavior: 'auto' })`);
    await sleep(500);
    const topMapState = await getState();
    await pageEval(`window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' })`);
    await sleep(500);
    const bottomMapState = await getState();
    check('minimap viewport follows the page scroll',
      topMapState.minimap && bottomMapState.minimap &&
      bottomMapState.minimap.viewTop > topMapState.minimap.viewTop,
      { top: topMapState.minimap, bottom: bottomMapState.minimap });

    await pageEval(`window.scrollTo({ top: 0, behavior: 'auto' })`);
    await waitUntil(async () => {
      const s = await getState();
      return s.scrollY === 0 && s.minimap && s.minimap.viewTop < 10 ? s : null;
    }, 8000);
    await sleep(300);
    const beforeDrag = await getState();
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const rail = root.getElementById('minimap');
      const view = root.getElementById('minimap-view');
      const rect = rail.getBoundingClientRect();
      const x = rect.left + 6;
      const startY = rect.top + (parseFloat(view.style.top) || 0) + 3;
      rail.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, button: 0, buttons: 1, clientX: x, clientY: startY
      }));
      window.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, buttons: 1, clientX: x, clientY: startY + 80
      }));
      window.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, button: 0, buttons: 0, clientX: x, clientY: startY + 80
      }));
    })()`);
    await sleep(700);
    await waitUntil(async () => {
      const s = await getState();
      return s.scrollY > beforeDrag.scrollY + 200 &&
        s.minimap && s.minimap.viewTop > beforeDrag.minimap.viewTop + 20 ? s : null;
    }, 6000);
    const afterDrag = await getState();
    check('dragging the minimap scrolls the page',
      afterDrag.scrollY > beforeDrag.scrollY + 200,
      { before: beforeDrag.scrollY, after: afterDrag.scrollY });
    check('minimap thumb follows the drag',
      afterDrag.minimap && beforeDrag.minimap &&
      afterDrag.minimap.viewTop > beforeDrag.minimap.viewTop + 20,
      { before: beforeDrag.minimap, after: afterDrag.minimap });

    // Clicking the minimap (a completed click, not a drag) jumps to the spot.
    await pageEval(`window.scrollTo({ top: 0, behavior: 'auto' })`);
    await waitUntil(async () => {
      const s = await getState();
      return s.scrollY === 0 && s.minimap && s.minimap.viewTop < 10 ? s : null;
    }, 8000);
    await sleep(300);
    const beforeMapClick = (await getState()).scrollY;
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const rail = root.getElementById('minimap');
      const rect = rail.getBoundingClientRect();
      const x = rect.left + 5;
      const y = rect.top + rect.height * 0.9;
      rail.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, button: 0, buttons: 1, clientX: x, clientY: y
      }));
      window.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, button: 0, buttons: 0, clientX: x, clientY: y
      }));
      rail.dispatchEvent(new MouseEvent('click', {
        bubbles: true, clientX: x, clientY: y
      }));
    })()`);
    await waitUntil(async () => {
      const s = await getState();
      return s.scrollY > beforeMapClick + 200 ? s : null;
    }, 6000);
    state = await getState();
    check('clicking the minimap scrolls the document',
      state.scrollY > beforeMapClick + 200,
      { before: beforeMapClick, after: state.scrollY });

    await extEval(`chrome.storage.sync.set({ showMinimap: false })`, true);
    await waitUntil(async () => {
      const s = await getState();
      return s.minimap && s.minimap.hidden === true ? s : null;
    }, 6000);
    check('document minimap can be turned off',
      (await getState()).minimap.hidden === true);

    // --- scroll inside a nested scrollable box -------------------------
    await setQuery('Na konci boxu');
    await waitUntil(async () => {
      const s = await getState();
      return s.count === '1' ? s : null;
    });
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="0"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await waitUntil(() => pageEval(`document.getElementById('scrollBox').scrollTop > 0`));
    const nestedScroll = await pageEval(`document.getElementById('scrollBox').scrollTop`);
    check('clicking a result scrolls a nested scroll container', nestedScroll > 0, nestedScroll);

    // --- non-breaking space in the page text ---------------------------
    await setQuery('pevná mezera');
    await waitUntil(async () => {
      const s = await getState();
      return s.count === '1' ? s : null;
    });
    state = await getState();
    check('phrase with a non-breaking space is found', state.count === '1', state.count);

    // Restore the main query for the following tests.
    await setQuery('hledaná fráze');
    await waitUntil(async () => {
      const s = await getState();
      return s.count === '16' ? s : null;
    });

    // --- top dock keeps the match below the panel ----------------------
    await extEval(`chrome.storage.sync.set({ position: 'top' })`, true);
    await waitUntil(async () => {
      const s = await getState();
      return s.panelPosition === 'top' && s.rect.top === 0 ? s : null;
    });
    state = await getState();
    check('position setting switches panel to the top',
      state.panelPosition === 'top' && state.rect.top === 0 &&
      Math.abs(state.rect.height - 300) <= 2 && state.rect.width <= state.innerWidth + 1,
      state.rect);

    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="0"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await waitUntil(async () => {
      const s = await getState();
      return s.count === '1/16' ? s : null;
    });
    await sleep(900);
    const topActiveRect = await extEval(`(() => {
      const highlight = CSS.highlights.get('findall-active');
      const range = highlight ? [...highlight][0] : null;
      if (!range) return null;
      const rect = range.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom };
    })()`);
    const topPanelRect = (await getState()).rect;
    check('first match is scrolled below the top panel',
      topActiveRect && topActiveRect.top >= topPanelRect.bottom - 2,
      { activeRect: topActiveRect, panelBottom: topPanelRect.bottom });

    // --- position setting -> right dock --------------------------------
    await extEval(`chrome.storage.sync.set({ position: 'right' })`, true);
    await waitUntil(async () => {
      const s = await getState();
      return s.panelPosition === 'right' &&
        Math.abs(s.rect.right - s.innerWidth) < 30 &&
        Math.abs(s.rect.width - 460) <= 2 ? s : null;
    });
    state = await getState();
    check('position setting switches panel to the right',
      state.panelPosition === 'right' &&
      Math.abs(state.rect.right - state.innerWidth) < 30 &&
      Math.abs(state.rect.width - 460) <= 2,
      state.rect);
    const spacerAfterRight = await pageEval(`!!document.getElementById('findall-page-spacer')`);
    check('page spacer is removed for a side dock', spacerAfterRight === false, spacerAfterRight);

    // --- context toggle ------------------------------------------------
    await extEval(`chrome.storage.sync.set({ showContext: false })`, true);
    await waitUntil(() => pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return root.querySelectorAll('.row').length > 0 &&
        root.querySelectorAll('.row .pre').length === 0 &&
        root.querySelectorAll('.row .post').length === 0;
    })()`));
    state = await getState();
    check('turning context off removes before/after text',
      state.preCount === 0 && state.postCount === 0,
      { pre: state.preCount, post: state.postCount });
    await extEval(`chrome.storage.sync.set({ showContext: true })`, true);
    await sleep(350);

    // --- case sensitivity ----------------------------------------------
    await extEval(`chrome.storage.sync.set({ caseSensitive: true })`, true);
    await sleep(350);
    await setQuery('Hledaná fráze');
    await waitUntil(async () => {
      const s = await getState();
      return s.count === '' && s.emptyHidden === false && s.rowCount === 0 ? s : null;
    });
    state = await getState();
    check('case sensitive search finds nothing for wrong case',
      state.count === '' && state.emptyHidden === false && state.rowCount === 0, state);

    await extEval(`chrome.storage.sync.set({ caseSensitive: false })`, true);
    await waitUntil(async () => {
      const s = await getState();
      return s.count === '16' ? s : null;
    });
    state = await getState();
    check('case insensitive search finds 16 again', state.count === '16', state.count);

    // --- regex ----------------------------------------------------------
    await extEval(`chrome.storage.sync.set({ regex: true })`, true);
    await sleep(350);
    await setQuery('hledaná\\s+fráze');
    await waitUntil(async () => {
      const s = await getState();
      return s.count === '16' ? s : null;
    });
    state = await getState();
    check('regex search finds 16', state.count === '16', state.count);
    const wholeWordDisabled = await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return root.querySelector('[data-setting="wholeWord"]').disabled;
    })()`);
    check('whole word disabled in regex mode', wholeWordDisabled === true, wholeWordDisabled);
    await extEval(`chrome.storage.sync.set({ regex: false })`, true);
    await sleep(350);

    // --- close with Escape ---------------------------------------------
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const input = root.getElementById('query');
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
    })()`);
    await waitUntil(async () => {
      const s = await getState();
      return s.display === 'none' ? s : null;
    });
    state = await getState();
    sizes = await highlightSizes();
    check('Escape closes the panel', state.display === 'none', state.display);
    check('closing clears page highlights',
      sizes['findall-all'] === 0 && sizes['findall-active'] === 0 && sizes['findall-hover'] === 0, sizes);

    // --- Escape closes the panel while the page has the focus -------------
    await key('f', 'KeyF', 2);
    await waitUntil(async () => {
      const s = await getState();
      return s.display === 'block' ? s : null;
    });
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      if (root.activeElement && typeof root.activeElement.blur === 'function') root.activeElement.blur();
      if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
    })()`);
    await key('Escape', 'Escape', 0);
    const pageEscaped = await waitUntil(async () => {
      const s = await getState();
      return s.display === 'none' ? s : null;
    });
    check('Escape closes the panel while the page has the focus',
      !!pageEscaped && pageEscaped.display === 'none', pageEscaped && pageEscaped.display);

    // --- opening with the page selection pre-filled ---------------------
    await pageEval(`(() => {
      const paragraph = document.querySelector('main p');
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    })()`);
    await key('f', 'KeyF', 2);
    await waitUntil(async () => {
      const s = await pageEval(`(() => {
        const host = document.getElementById('findall-panel-host');
        const root = host && host.shadowRoot;
        return host && host.style.display === 'block' && root ? root.getElementById('query').value : '';
      })()`);
      return s && s.includes('Na této stránce') ? s : null;
    });
    const prefilled = await pageEval(`document.getElementById('findall-panel-host').shadowRoot.getElementById('query').value`);
    check('opening with a page selection pre-fills the query',
      typeof prefilled === 'string' && prefilled.includes('Na této stránce'), prefilled);
    await pageEval(`document.getElementById('findall-panel-host').shadowRoot.getElementById('query').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }))`);
    await waitUntil(async () => {
      const s = await getState();
      return s.display === 'none' ? s : null;
    });

    // --- Ctrl+F on a page that swallows it, and inside a sub-frame --------
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/frame-test.html' });
    await sleep(1500);
    await refreshExtensionContext();

    await key('f', 'KeyF', 2);
    const swallowState = await waitUntil(async () => {
      const s = await getState();
      return s.display === 'block' ? s : null;
    });
    check('Ctrl+F wins over a page that swallows it',
      !!swallowState && swallowState.display === 'block', swallowState && swallowState.display);

    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.getElementById('query').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
    })()`);
    await waitUntil(async () => {
      const s = await getState();
      return s.display === 'none' ? s : null;
    });

    const frameCancelled = await pageEval(`(() => {
      const frame = document.getElementById('inner');
      const doc = frame && frame.contentDocument;
      if (!doc) return 'no-document';
      const event = new KeyboardEvent('keydown', {
        key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true
      });
      return doc.dispatchEvent(event) ? 'not-cancelled' : 'cancelled';
    })()`);
    check('Ctrl+F inside a sub-frame is cancelled', frameCancelled === 'cancelled', frameCancelled);

    const frameState = await waitUntil(async () => {
      const s = await getState();
      return s.display === 'block' ? s : null;
    }, 6000);
    check('Ctrl+F inside a sub-frame opens the panel in the top frame',
      !!frameState && frameState.display === 'block', frameState && frameState.display);

    const frameEscape = await pageEval(`(() => {
      const frame = document.getElementById('inner');
      const doc = frame && frame.contentDocument;
      if (!doc) return 'no-document';
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return 'sent';
    })()`);
    const closedByFrame = await waitUntil(async () => {
      const s = await getState();
      return s.display === 'none' ? s : null;
    }, 6000);
    check('Escape inside a sub-frame closes the panel',
      frameEscape === 'sent' && !!closedByFrame,
      { frameEscape, display: closedByFrame && closedByFrame.display });

    // --- searching inside a same-origin iframe ---------------------------
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/demo-frames.html' });
    await sleep(1600);
    await refreshExtensionContext();

    await key('f', 'KeyF', 2);
    await waitUntil(async () => {
      const s = await getState();
      return s.display === 'block' ? s : null;
    });
    await setQuery('hledaná fráze');
    const framesState = await waitUntil(async () => {
      const s = await getState();
      return s.count === '3' ? s : null;
    }, 8000);
    check('finds matches inside a same-origin iframe',
      !!framesState && framesState.count === '3', framesState && framesState.count);

    const frameHighlights = await pageEval(`(() => {
      const frame = document.getElementById('inner');
      const win = frame && frame.contentWindow;
      const reg = win && win.CSS && win.CSS.highlights;
      const all = reg ? reg.get('findall-all') : null;
      return { supported: !!reg, count: all ? all.size : 0 };
    })()`);
    check('highlights the frame matches inside the frame',
      frameHighlights.supported && frameHighlights.count === 2, frameHighlights);

    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="2"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await sleep(1000);

    const frameActive = await pageEval(`(() => {
      const frame = document.getElementById('inner');
      const win = frame && frame.contentWindow;
      const reg = win && win.CSS && win.CSS.highlights;
      const active = reg ? reg.get('findall-active') : null;
      return { active: active ? active.size : 0, scrollTop: win ? win.scrollY : -1 };
    })()`);
    check('clicking a frame result highlights and scrolls inside the frame',
      frameActive.active === 1 && frameActive.scrollTop > 100, frameActive);

    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="2"]').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    })()`);
    await sleep(500);
    const hoverBoxes = await pageEval(`(() => {
      const overlay = document.getElementById('findall-overlay-host');
      const root = overlay && overlay.shadowRoot;
      const frame = document.getElementById('inner').getBoundingClientRect();
      const boxes = root ? [...root.querySelectorAll('.box.hover')] : [];
      let outside = 0;
      for (const box of boxes) {
        const rect = box.getBoundingClientRect();
        if (rect.top < frame.top - 3 || rect.bottom > frame.bottom + 3) outside++;
      }
      return { count: boxes.length, outside, frameTop: frame.top, frameBottom: frame.bottom };
    })()`);
    check('hover overlay for a frame match lands inside the frame',
      hoverBoxes.count > 0 && hoverBoxes.outside === 0, hoverBoxes);

    // --- removing a frame must not leave highlights behind ---------------
    await pageEval(`(() => {
      window.__innerWin = document.getElementById('inner').contentWindow;
      document.getElementById('inner').remove();
    })()`);
    await sleep(1000);
    await pageEval(`document.getElementById('findall-panel-host').shadowRoot.getElementById('query')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }))`);
    await sleep(400);
    const staleHighlights = await pageEval(`(() => {
      const win = window.__innerWin;
      const reg = win && win.CSS && win.CSS.highlights;
      return reg ? reg.size : -1;
    })()`);
    check('closing the panel clears highlights in a frame that was removed',
      staleHighlights === 0, staleHighlights);

    // --- a long page of stacked iframes must jump instantly --------------
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/demo-frames-long.html' });
    await sleep(1800);
    await refreshExtensionContext();

    await key('f', 'KeyF', 2);
    await waitUntil(async () => {
      const s = await getState();
      return s.display === 'block' ? s : null;
    });
    await setQuery('hluboký cíl');
    const longState = await waitUntil(async () => {
      const s = await getState();
      return s.count === '12' ? s : null;
    }, 10000);
    check('finds the match in every stacked frame',
      !!longState && longState.count === '12', longState && longState.count);

    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="11"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await sleep(220);

    const jump = await pageEval(`(() => ({
      y: window.scrollY,
      max: document.documentElement.scrollHeight - window.innerHeight
    }))()`);
    check('long jumps across stacked frames scroll without animation',
      jump.y > 3000 && jump.y > jump.max * 0.6, jump);

    // --- the smooth scrolling setting -------------------------------------
    await extEval(`chrome.storage.sync.set({ smoothScroll: 'never' })`, true);
    await sleep(350);
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="2"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await sleep(180);
    const neverA = await pageEval('window.scrollY');
    await sleep(160);
    const neverB = await pageEval('window.scrollY');
    check('smooth scrolling can be turned off',
      Math.abs(neverB - neverA) < 2 && neverA > 500, { neverA, neverB });

    await extEval(`chrome.storage.sync.set({ smoothScroll: 'always' })`, true);
    await sleep(350);
    const alwaysSetting = await extEval(`chrome.storage.sync.get({ smoothScroll: 'smart' })`, true);
    check('smooth scrolling setting accepts "always"',
      alwaysSetting.smoothScroll === 'always', alwaysSetting);

    await extEval(`chrome.storage.sync.set({ smoothScroll: 'smart' })`, true);
    await sleep(250);

    // --- many matches: virtualised rows, limits, invalid regex, keyboard --
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/demo-many.html' });
    await sleep(1200);
    await refreshExtensionContext();
    await extEval(`chrome.storage.sync.set({
      position: 'bottom', height: 300, showMinimap: false, maxMatches: 5000,
      smoothScroll: 'smart', regex: false, caseSensitive: false, wholeWord: false
    })`, true);
    await sleep(300);

    await key('f', 'KeyF', 2);
    await waitUntil(async () => {
      const s = await getState();
      return s.display === 'block' ? s : null;
    });
    await setQuery('hledaná fráze');
    await waitUntil(async () => {
      const s = await getState();
      return s.count === '101' ? s : null;
    }, 8000);

    const rowPresent = (index) => pageEval(`(() => !!document.getElementById('findall-panel-host')
      .shadowRoot.querySelector('.row[data-i="${index}"]'))()`);
    check('small panel does not render rows that are out of view',
      (await rowPresent(25)) === false);

    await extEval(`chrome.storage.sync.set({ height: 800 })`, true);
    const grew = await waitUntil(async () => (await rowPresent(25)) === true, 6000);
    check('growing the panel renders the newly visible rows', grew === true, grew);
    await extEval(`chrome.storage.sync.set({ height: 300 })`, true);
    await sleep(300);

    await extEval(`chrome.storage.sync.set({ maxMatches: 100 })`, true);
    const capped = await waitUntil(async () => {
      const s = await getState();
      return s.count === '100+' ? s : null;
    }, 8000);
    check('a truncated list shows the plus suffix',
      !!capped && capped.count === '100+', capped && capped.count);

    await extEval(`chrome.storage.sync.set({ maxMatches: 101 })`, true);
    const exact = await waitUntil(async () => {
      const s = await getState();
      return s.count === '101' ? s : null;
    }, 8000);
    check('hitting the limit exactly does not fake a plus',
      !!exact && exact.count === '101', exact && exact.count);
    await extEval(`chrome.storage.sync.set({ maxMatches: 5000 })`, true);

    await extEval(`chrome.storage.sync.set({ regex: true })`, true);
    await sleep(300);
    await setQuery('(');
    const invalid = await waitUntil(async () => {
      const s = await pageEval(`(() => {
        const root = document.getElementById('findall-panel-host').shadowRoot;
        return {
          count: root.getElementById('count').textContent,
          invalid: root.querySelector('.field').classList.contains('invalid'),
          empty: root.getElementById('empty').hidden === false
        };
      })()`);
      return s.invalid ? s : null;
    }, 6000);
    check('an invalid regex is reported instead of silently failing',
      !!invalid && invalid.invalid && invalid.count === '!' && invalid.empty, invalid);
    await extEval(`chrome.storage.sync.set({ regex: false })`, true);
    await sleep(250);

    const keyboard = await (async () => {
      await setQuery('hledaná fráze');
      await waitUntil(async () => {
        const s = await getState();
        return s.count === '101' ? s : null;
      }, 8000);
      await pageEval(`(() => {
        const root = document.getElementById('findall-panel-host').shadowRoot;
        const list = root.getElementById('results');
        list.focus();
        list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true }));
      })()`);
      await sleep(300);
      return pageEval(`(() => {
        const root = document.getElementById('findall-panel-host').shadowRoot;
        const list = root.getElementById('results');
        const active = list.getAttribute('aria-activedescendant');
        return { active, hasRow: !!(active && root.getElementById(active)) };
      })()`);
    })();
    check('arrow keys move the selection while the list has focus',
      keyboard.hasRow === true, keyboard);

    // --- scrolling to the first match while typing -----------------------
    await extEval(`chrome.storage.sync.set({ scrollOnType: true, smoothScroll: 'never' })`, true);
    await pageEval(`window.scrollTo({ top: 0, behavior: 'instant' })`);
    await setQuery('Odstavec 100');
    const revealed = await waitUntil(async () => {
      const s = await getState();
      return s.scrollY > 800 ? s : null;
    }, 6000);
    check('typing scrolls to the first match without Enter', !!revealed, revealed && revealed.scrollY);

    // The first match is deep down; it must also land in the visible area,
    // not merely move the scroll position somewhere.
    const firstMatchVisible = await pageEval(`(() => {
      const host = document.getElementById('findall-panel-host').getBoundingClientRect();
      const p = [...document.querySelectorAll('p')].find((el) => el.textContent.startsWith('Odstavec 100:'));
      const r = p ? p.getBoundingClientRect() : null;
      return {
        top: r ? Math.round(r.top) : null,
        inView: !!r && r.top >= 0 && r.bottom <= window.innerHeight,
        abovePanel: !!r && r.bottom <= host.top + 1
      };
    })()`);
    check('the scroll-on-type target is really on screen',
      firstMatchVisible.inView === true && firstMatchVisible.abovePanel === true, firstMatchVisible);

    await extEval(`chrome.storage.sync.set({ scrollOnType: false })`, true);
    await pageEval(`window.scrollTo({ top: 0, behavior: 'instant' })`);
    await setQuery('Odstavec 100:');
    await waitUntil(async () => (await getState()).count === '1', 6000);
    await sleep(500);
    const scrollOff = await getState();
    check('scroll-on-type can be turned off', scrollOff.scrollY < 40, scrollOff.scrollY);
    await extEval(`chrome.storage.sync.set({ scrollOnType: true, smoothScroll: 'smart' })`, true);

    // Restore the query the next block relies on.
    await setQuery('hledaná fráze');
    await waitUntil(async () => (await getState()).count === '101', 8000);

    // --- diacritics-insensitive search -----------------------------------
    await extEval(`chrome.storage.sync.set({ ignoreDiacritics: true, highlightAll: true })`, true);
    await sleep(300);
    // Start from an empty list: a stale count from the previous query would
    // make the wait below pass before the accented search even runs.
    await setQuery('');
    await waitUntil(async () => (await getState()).count === '', 4000);
    await setQuery('hledana fraze');
    const plainQuery = await waitUntil(async () => {
      const s = await getState();
      return s.count === '101' ? s : null;
    }, 8000);
    check('search ignores diacritics', !!plainQuery, plainQuery && plainQuery.count);

    const accented = await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const mark = root.querySelector('.row[data-i="0"] .m');
      const ranges = CSS.highlights.get('findall-all');
      const list = ranges ? [...ranges] : [];
      return {
        mark: mark ? mark.textContent : null,
        count: list.length,
        first: list.length ? list[0].toString() : null,
        allAccented: list.length === 101 && list.every((r) => /[áčďéěíňóřšťúůýž]/i.test(r.toString()))
      };
    })()`);
    check('the result and the highlight keep the accented page text',
      accented.mark === 'hledaná fráze' && accented.first === 'hledaná fráze' &&
      accented.allAccented === true, accented);

    await extEval(`chrome.storage.sync.set({ ignoreDiacritics: false })`, true);
    const strictMatch = await waitUntil(async () => {
      const s = await getState();
      return s.count === '' && s.emptyHidden === false ? s : null;
    }, 6000);
    check('diacritics can be matched exactly again', !!strictMatch, strictMatch && strictMatch.count);

    await extEval(`chrome.storage.sync.set({ ignoreDiacritics: true })`, true);
    await sleep(300);

    // --- leading/trailing spaces in the query ----------------------------
    await extEval(`chrome.storage.sync.set({ trimWhitespace: true })`, true);
    await sleep(300);
    await setQuery('  hledaná fráze  ');
    const trimOn = await waitUntil(async () => {
      const s = await getState();
      return s.count === '101' ? s : null;
    }, 8000);
    check('leading and trailing query spaces are ignored', !!trimOn, trimOn && trimOn.count);

    await extEval(`chrome.storage.sync.set({ trimWhitespace: false })`, true);
    const trimOff = await waitUntil(async () => {
      const s = await getState();
      return s.count === '' && s.emptyHidden === false ? s : null;
    }, 6000);
    check('with the setting off the query spaces are matched', !!trimOff,
      trimOff && trimOff.count);

    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('[data-setting="trimWhitespace"]').click();
    })()`);
    const trimBack = await waitUntil(async () => {
      const s = await getState();
      return s.count === '101' ? s : null;
    }, 8000);
    check('the panel toggle turns space trimming back on', !!trimBack,
      trimBack && trimBack.count);
    const trimPressed = await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return root.querySelector('[data-setting="trimWhitespace"]').getAttribute('aria-pressed');
    })()`);
    check('the panel toggle reflects the setting', trimPressed === 'true', trimPressed);

    // --- floating panel must not hide the match it scrolls to ------------
    await extEval(`chrome.storage.sync.set({
      position: 'floating', floatX: 380, floatY: 220, floatWidth: 500, floatHeight: 300
    })`, true);
    await sleep(400);
    await pageEval(`window.scrollTo({ top: 0, behavior: 'instant' })`);
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const list = root.getElementById('results');
      list.scrollTop = 40 * 26;
      list.dispatchEvent(new Event('scroll'));
    })()`);
    // Re-rendering the virtual list is deferred to an animation frame, which
    // headless can throttle; wait for the row instead of guessing a delay.
    const row40 = await waitUntil(async () => pageEval(`(() => !!document
      .getElementById('findall-panel-host').shadowRoot.querySelector('.row[data-i="40"]'))()`), 8000);
    check('scrolling the result list renders the rows there', row40 === true, row40);
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="40"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await sleep(700);
    const behindPanel = await pageEval(`(() => {
      const panel = document.getElementById('findall-panel-host').getBoundingClientRect();
      const active = CSS.highlights.get('findall-active');
      const range = active ? [...active][0] : null;
      if (!range) return { ok: false, reason: 'no-active' };
      const r = range.getBoundingClientRect();
      const hit = r.left < panel.right && r.right > panel.left &&
        r.top < panel.bottom && r.bottom > panel.top;
      return { ok: !hit, rect: { top: Math.round(r.top), bottom: Math.round(r.bottom) },
        panel: { top: Math.round(panel.top), bottom: Math.round(panel.bottom) } };
    })()`);
    check('a floating panel does not cover the match it scrolled to',
      behindPanel.ok === true, behindPanel);
    await extEval(`chrome.storage.sync.set({
      position: 'right', width: 460, height: 300, floatX: null, floatY: null
    })`, true);
    await sleep(300);

    // --- form fields and invisible characters ----------------------------
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/form-fields.html' });
    await sleep(1200);
    await refreshExtensionContext();
    await extEval(`chrome.storage.sync.set({
      position: 'bottom', height: 400, showMinimap: false, maxMatches: 5000,
      smoothScroll: 'never', scrollOnType: false, ignoreDiacritics: true
    })`, true);
    await sleep(300);
    await key('f', 'KeyF', 2);
    await waitUntil(async () => {
      const s = await getState();
      return s.display === 'block' ? s : null;
    });

    const resultFor = async (text, expected = '1') => {
      await setQuery('');
      await waitUntil(async () => (await getState()).count === '', 4000);
      await setQuery(text);
      return waitUntil(async () => {
        const s = await getState();
        return s.count === expected ? s : null;
      }, 8000);
    };
    const noResultFor = async (text) => {
      await setQuery('');
      await waitUntil(async () => (await getState()).count === '', 4000);
      await setQuery(text);
      return waitUntil(async () => {
        const s = await pageEval(`(() => {
          const root = document.getElementById('findall-panel-host').shadowRoot;
          return {
            count: root.getElementById('count').textContent,
            hint: root.getElementById('empty-hint').textContent,
            hidden: root.getElementById('empty').hidden
          };
        })()`);
        return s.count === '' && s.hidden === false &&
          s.hint.includes(text) ? s : null;
      }, 8000);
    };

    const inputResult = await resultFor('forminput-token');
    check('a text input value is searched', !!inputResult, inputResult && inputResult.count);
    check('an input match is labelled as an input',
      !!inputResult && /input$/.test(inputResult.rowTexts[0] || ''), inputResult && inputResult.rowTexts);

    const areaResult = await resultFor('formtextarea-token');
    check('a textarea value is searched', !!areaResult, areaResult && areaResult.count);
    check('a textarea match is labelled as a textarea',
      !!areaResult && /textarea$/.test(areaResult.rowTexts[0] || ''), areaResult && areaResult.rowTexts);

    check('a value set from script is searched', !!(await resultFor('formjsval-token')));
    check('a search input value is searched', !!(await resultFor('formsearch-token')));
    check('an email input value is searched', !!(await resultFor('formemail-token')));
    check('a number input value is searched', !!(await resultFor('4242')));
    check('an accented input value is found without diacritics',
      !!(await resultFor('parez-input-token')));

    check('a password value is not searched', !!(await noResultFor('formpassword-token')));
    check('a hidden input value is not searched', !!(await noResultFor('formhidden-token')));
    check('a placeholder is not searched', !!(await noResultFor('formplaceholder-token')));
    check('a hidden option of a combo box is not searched',
      !!(await noResultFor('comboother-token')));
    check('a hidden option is not searched',
      !!(await noResultFor('formselect-hidden-token')));
    check('an input inside display:none is not searched',
      !!(await noResultFor('formdisplaynone-token')));
    check('text inside inert is not searched', !!(await noResultFor('forminerttext-token')));
    check('an input inside inert is not searched', !!(await noResultFor('forminert-token')));

    const comboResult = await resultFor('comboexplorer-token');
    check('the selected option of a combo box is searched', !!comboResult,
      comboResult && comboResult.count);
    check('a select match is labelled as an option',
      !!comboResult && /option$/.test(comboResult.rowTexts[0] || ''),
      comboResult && comboResult.rowTexts);
    const shownOption = await resultFor('formselect-shown-token');
    check('the visible option of a select is searched', !!shownOption,
      shownOption && shownOption.count);
    check('a list box searches all of its options',
      !!(await resultFor('listboxone-token')) && !!(await resultFor('listboxthree-token')));

    // Yellow boxes mark matches inside a field (::highlight cannot).
    await extEval(`chrome.storage.sync.set({ highlightAll: true })`, true);
    await resultFor('forminput-token');
    await sleep(400);
    const fieldBoxes = await pageEval(`(() => {
      const overlay = document.getElementById('findall-overlay-host');
      const root = overlay && overlay.shadowRoot;
      const boxes = root ? [...root.querySelectorAll('.box.match')] : [];
      const input = document.getElementById('text1');
      const r = input.getBoundingClientRect();
      return {
        count: boxes.length,
        boxes: boxes.map((b) => {
          const rect = b.getBoundingClientRect();
          return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
        }),
        input: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
      };
    })()`);
    check('matches inside an input are marked with overlay boxes',
      fieldBoxes.count >= 1 && fieldBoxes.boxes.every((b) =>
        b.left >= fieldBoxes.input.left - 1 && b.right <= fieldBoxes.input.right + 1 &&
        b.top >= fieldBoxes.input.top - 1 && b.bottom <= fieldBoxes.input.bottom + 1),
      fieldBoxes);

    await resultFor('textarea-line2-token');
    await sleep(400);
    const line2Box = await pageEval(`(() => {
      const overlay = document.getElementById('findall-overlay-host');
      const root = overlay && overlay.shadowRoot;
      const boxes = root ? [...root.querySelectorAll('.box.match')] : [];
      const area = document.getElementById('area2');
      const r = area.getBoundingClientRect();
      return {
        count: boxes.length,
        tops: boxes.map((b) => b.getBoundingClientRect().top),
        areaTop: r.top,
        areaBottom: r.bottom
      };
    })()`);
    check('a wrapped textarea match is marked on its own line',
      line2Box.count >= 1 && line2Box.tops.every((t) =>
        t > line2Box.areaTop + 5 && t < line2Box.areaBottom), line2Box);

    await extEval(`chrome.storage.sync.set({ highlightAll: false })`, true);
    await sleep(400);
    const noFieldBoxes = await pageEval(`(() => {
      const overlay = document.getElementById('findall-overlay-host');
      const root = overlay && overlay.shadowRoot;
      return root ? root.querySelectorAll('.box.match').length : 0;
    })()`);
    check('turning highlight all off removes the field marks', noFieldBoxes === 0, noFieldBoxes);
    await extEval(`chrome.storage.sync.set({ highlightAll: true })`, true);

    check('a soft hyphen is ignored when matching',
      !!(await resultFor('softhyphen-token')));
    check('a zero-width space is ignored when matching',
      !!(await resultFor('zerowidth-token')));

    // Editing a page field changes its value without a DOM mutation.
    await resultFor('formjsval-token');
    await pageEval(`(() => {
      const input = document.getElementById('jsval');
      input.value = 'formjsval-renamed';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const reindexed = await waitUntil(async () => {
      const s = await getState();
      return s.count === '' ? s : null;
    }, 6000);
    check('editing a field refreshes the index', !!reindexed, reindexed && reindexed.count);

    // Activating a field result focuses the field and shows the match there.
    await resultFor('formfar-token', '2');
    const beforeJump = (await getState()).scrollY;
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="0"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await sleep(700);
    const fieldJump = await pageEval(`(() => {
      const input = document.getElementById('far1');
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const rect = input.getBoundingClientRect();
      return {
        scrollY: window.scrollY,
        start: input.selectionStart,
        end: input.selectionEnd,
        inputFocused: document.activeElement === input,
        queryFocused: root.activeElement === root.getElementById('query'),
        marked: input.hasAttribute('data-findall-match'),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        innerHeight: window.innerHeight
      };
    })()`);
    check('activating a field result selects the match',
      fieldJump.start === 0 && fieldJump.end === 'formfar-token'.length, fieldJump);
    check('activating a field result focuses the field so the selection shows',
      fieldJump.inputFocused === true && fieldJump.queryFocused === false &&
      fieldJump.marked === true, fieldJump);
    check('activating a field result scrolls the field into view',
      fieldJump.scrollY > beforeJump + 200 && fieldJump.top >= 0 &&
      fieldJump.bottom <= fieldJump.innerHeight, fieldJump);

    // Enter and the arrows keep walking the list while a field result is focused.
    await key('Enter', 'Enter', 0);
    await sleep(500);
    const afterEnter = await pageEval(`(() => ({
      focused: document.activeElement ? document.activeElement.id : null,
      count: document.getElementById('findall-panel-host').shadowRoot
        .getElementById('count').textContent
    }))()`);
    check('Enter moves to the next input result',
      afterEnter.focused === 'far2' && afterEnter.count === '2/2', afterEnter);

    await key('ArrowUp', 'ArrowUp', 0);
    await sleep(500);
    const afterArrow = await pageEval(`(() => ({
      focused: document.activeElement ? document.activeElement.id : null,
      count: document.getElementById('findall-panel-host').shadowRoot
        .getElementById('count').textContent
    }))()`);
    check('ArrowUp moves back to the previous input result',
      afterArrow.focused === 'far1' && afterArrow.count === '1/2', afterArrow);

    // Once the user types, Enter must keep its native meaning.
    await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: 'x', unmodifiedText: 'x' });
    await sleep(450);
    await key('Enter', 'Enter', 0);
    await sleep(400);
    const afterTyping = await pageEval(`(() => ({
      focused: document.activeElement ? document.activeElement.id : null,
      count: document.getElementById('findall-panel-host').shadowRoot
        .getElementById('count').textContent
    }))()`);
    check('after typing, Enter no longer steps the results',
      afterTyping.focused === 'far1' && afterTyping.count === '1/2', afterTyping);

    // A select result focuses the combo box.
    await resultFor('comboexplorer-token');
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="0"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await sleep(500);
    const comboFocus = await pageEval(`(() => ({
      focused: document.activeElement ? document.activeElement.id : null
    }))()`);
    check('activating a select result focuses the combo box',
      comboFocus.focused === 'combo1', comboFocus);

    // --- PDF: a viewer exposes only part of the file, so leave it alone ----
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/demo-pdfviewer.html' });
    await sleep(1200);
    await refreshExtensionContext();
    await extEval(`chrome.storage.sync.set({
      position: 'bottom', height: 300, showMinimap: false, maxMatches: 5000,
      smoothScroll: 'never', scrollOnType: false, ignoreDiacritics: true
    })`, true);
    await sleep(300);

    await key('f', 'KeyF', 2);
    await waitUntil(async () => {
      const s = await getState();
      return s.display === 'block' ? s : null;
    });
    await setQuery('hledaná fráze');
    const withoutPdf = await waitUntil(async () => {
      const s = await getState();
      return s.count === '1' ? s : null;
    }, 8000);
    check('a PDF.js frame is left out of the index', !!withoutPdf, withoutPdf && withoutPdf.count);

    await setQuery('v PDF');
    await waitUntil(async () => {
      const s = await getState();
      return s.count === '' && s.emptyHidden === false ? s : null;
    }, 6000);
    const pdfHint = await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return {
        title: root.getElementById('empty-title').textContent,
        hint: root.getElementById('empty-hint').textContent
      };
    })()`);
    check('the empty state mentions the skipped PDF', /PDF/.test(pdfHint.hint), pdfHint);

    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.getElementById('close').click();
    })()`);
    await sleep(300);
    const pdfFrameCancelled = await pageEval(`(() => {
      const frame = document.getElementById('pdfFrame');
      const doc = frame && frame.contentDocument;
      if (!doc) return 'no-document';
      const event = new KeyboardEvent('keydown', {
        key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true
      });
      return doc.dispatchEvent(event) ? 'not-cancelled' : 'cancelled';
    })()`);
    check('Ctrl+F inside a PDF frame is left to the viewer',
      pdfFrameCancelled === 'not-cancelled', pdfFrameCancelled);
    await sleep(700);
    const pdfFrameState = await getState();
    check('Ctrl+F inside a PDF frame does not open the panel',
      pdfFrameState.display !== 'block', pdfFrameState.display);

    // --- a whole page that is a PDF viewer -------------------------------
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/demo-pdfpage.html' });
    await sleep(1200);
    await refreshExtensionContext();
    const pdfPageCtrlF = await pageEval(`(() => {
      const event = new KeyboardEvent('keydown', {
        key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true
      });
      document.dispatchEvent(event);
      const host = document.getElementById('findall-panel-host');
      return {
        cancelled: event.defaultPrevented,
        shown: !!host && host.style.display === 'block'
      };
    })()`);
    check('Ctrl+F on a PDF viewer page is left to the viewer',
      pdfPageCtrlF.cancelled === false && pdfPageCtrlF.shown === false, pdfPageCtrlF);

    await extEval(`chrome.runtime.sendMessage({ type: 'FINDALL_CTRL_F_IN_FRAME' })`, true);
    const pdfPanel = await waitUntil(async () => {
      const s = await getState();
      return s.display === 'block' ? s : null;
    }, 6000);
    const pdfMessage = await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return {
        title: root.getElementById('empty-title').textContent,
        hint: root.getElementById('empty-hint').textContent
      };
    })()`);
    check('the panel explains that PDFs are not searched',
      !!pdfPanel && /PDF/.test(pdfMessage.title) && pdfMessage.hint.length > 20, pdfMessage);

    // --- a PDF opened directly by the browser ----------------------------
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/demo-doc.pdf' });
    await sleep(2500);
    const realPdf = await pageEval(`(() => {
      const event = new KeyboardEvent('keydown', {
        key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true
      });
      document.dispatchEvent(event);
      const host = document.getElementById('findall-panel-host');
      return {
        contentType: document.contentType,
        cancelled: event.defaultPrevented,
        shown: !!host && host.style.display === 'block'
      };
    })()`);
    check('the browser renders the file as a PDF and keeps Ctrl+F',
      realPdf.contentType === 'application/pdf' && realPdf.cancelled === false &&
      realPdf.shown === false, realPdf);

    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/demo.html' });
    await sleep(1200);
    await refreshExtensionContext();

    await extEval(`chrome.storage.sync.set({
      position: 'right', width: 460, height: 300, smoothScroll: 'smart', scrollOnType: true
    })`, true);
    await sleep(300);

    // --- options page ---------------------------------------------------
    await extEval(`chrome.storage.sync.set({ showMinimap: true, centerContent: true })`, true);
    await sleep(800);
    await extEval(`chrome.runtime.sendMessage({ type: 'FINDALL_OPEN_OPTIONS' })`, true);
    let optionsTarget = null;
    for (let i = 0; i < 40; i++) {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      optionsTarget = list.find((t) => t.type === 'page' && t.url.includes('/options.html'));
      if (optionsTarget) break;
      await sleep(150);
    }
    check('options page opened', !!optionsTarget, optionsTarget && optionsTarget.url);

    if (optionsTarget) {
      optionsCdp = new Cdp(optionsTarget.webSocketDebuggerUrl);
      await optionsCdp.open();
      await optionsCdp.send('Runtime.enable');
      await sleep(700);
      const optionsState = await (async () => {
        const r = await optionsCdp.send('Runtime.evaluate', {
          expression: `(() => ({
            title: document.title,
            hasForm: !!document.getElementById('positionGroup'),
            positions: [...document.querySelectorAll('input[name="position"]')].map((i) => i.value),
            position: document.querySelector('input[name="position"]:checked')?.value,
            width: document.getElementById('width')?.value,
            height: document.getElementById('height')?.value,
            context: document.getElementById('contextChars')?.value,
            intercept: document.getElementById('interceptCtrlF')?.checked,
            showMinimap: document.getElementById('showMinimap')?.checked,
            centerContent: document.getElementById('centerContent')?.checked,
            smoothScroll: document.getElementById('smoothScroll')?.value,
            scrollOnType: document.getElementById('scrollOnType')?.checked,
            ignoreDiacritics: document.getElementById('ignoreDiacritics')?.checked,
            trimWhitespace: document.getElementById('trimWhitespace')?.checked,
            centerRowVisible: (() => {
              const row = document.getElementById('centerContentRow');
              return !!row && getComputedStyle(row).display !== 'none';
            })(),
            hoverScrollDelay: document.getElementById('hoverScrollDelay')?.value
          }))()`,
          returnByValue: true
        });
        return r.result.value;
      })();
      check('options page loads', optionsState.title.includes('Find All') && optionsState.hasForm, optionsState);
      check('options page reflects stored position', optionsState.position === 'right', optionsState);
      check('options page offers the floating position',
        Array.isArray(optionsState.positions) && optionsState.positions.includes('floating'),
        optionsState.positions);
      check('options page reflects stored width', optionsState.width === '460', optionsState);
      check('options page reflects minimap setting', optionsState.showMinimap === true, optionsState);
      check('options page reflects centered layout', optionsState.centerContent === true, optionsState);
      check('options page reflects smooth scrolling', optionsState.smoothScroll === 'smart', optionsState.smoothScroll);
      check('centered option is hidden for side docks', optionsState.centerRowVisible === false,
        optionsState.centerRowVisible);

      const centerVisibility = await optionsCdp.send('Runtime.evaluate', {
        expression: `(() => {
          const visible = (id) => {
            const el = document.getElementById(id);
            return !!el && getComputedStyle(el).display !== 'none';
          };
          const state = () => ({
            center: visible('centerContentRow'),
            width: visible('widthField'),
            height: visible('heightField')
          });
          const pick = (value) => document.querySelector('input[name="position"][value="' + value + '"]').click();
          const before = state();
          pick('bottom');
          const atBottom = state();
          pick('floating');
          const atFloating = state();
          pick('right');
          return { before, atBottom, atFloating, afterRight: state() };
        })()`,
        returnByValue: true
      });
      const centerVis = centerVisibility.result.value;
      check('centered option follows the top/bottom dock',
        centerVis.before.center === false && centerVis.atBottom.center === true &&
        centerVis.atFloating.center === false && centerVis.afterRight.center === false, centerVis);
      check('only the relevant size slider is shown',
        centerVis.before.width === true && centerVis.before.height === false &&
        centerVis.atBottom.height === true && centerVis.atBottom.width === false &&
        centerVis.atFloating.width === true && centerVis.atFloating.height === true,
        centerVis);
      check('options page reflects hover scroll delay', optionsState.hoverScrollDelay === '0', optionsState);
      check('options page reflects scroll-on-type', optionsState.scrollOnType === true, optionsState);
      check('options page reflects diacritics setting', optionsState.ignoreDiacritics === true, optionsState);
      check('options page reflects space trimming', optionsState.trimWhitespace === true, optionsState);

      // With no stored value the checkboxes must fall back to the defaults (on).
      await extEval(`chrome.storage.sync.remove(['scrollOnType', 'ignoreDiacritics', 'trimWhitespace'])`, true);
      try { await optionsCdp.send('Page.enable'); } catch (e) { /* ignore */ }
      await optionsCdp.send('Page.reload');
      await sleep(1200);
      let defaultsChecked = null;
      for (let i = 0; i < 20; i++) {
        const r = await optionsCdp.send('Runtime.evaluate', {
          expression: `({ scroll: document.getElementById('scrollOnType')?.checked,
            diacritics: document.getElementById('ignoreDiacritics')?.checked,
            trim: document.getElementById('trimWhitespace')?.checked })`,
          returnByValue: true
        });
        defaultsChecked = r.result.value;
        if (defaultsChecked && defaultsChecked.scroll === true &&
            defaultsChecked.diacritics === true && defaultsChecked.trim === true) break;
        await sleep(150);
      }
      check('scroll-on-type is enabled by default',
        !!defaultsChecked && defaultsChecked.scroll === true, defaultsChecked);
      check('ignoring diacritics is enabled by default',
        !!defaultsChecked && defaultsChecked.diacritics === true, defaultsChecked);
      check('trimming query spaces is enabled by default',
        !!defaultsChecked && defaultsChecked.trim === true, defaultsChecked);
    }

    // --- console errors -------------------------------------------------
    function collectErrors(client) {
      return client.events.filter((event) => {
        if (event.method === 'Runtime.exceptionThrown') return true;
        if (event.method === 'Log.entryAdded' && event.params.entry.level === 'error') {
          const text = event.params.entry.text || '';
          const url = event.params.entry.url || '';
          // Ignore favicon 404s and the intentionally blocked test navigation.
          if (/favicon\.ico/.test(url)) return false;
          if (/invalid/.test(url) || /invalid/.test(text)) return false;
          return true;
        }
        return false;
      });
    }
    const errors = collectErrors(cdp).concat(optionsCdp ? collectErrors(optionsCdp) : []);
    check('no uncaught errors or console errors', errors.length === 0,
      errors.slice(0, 5).map((e) => e.params.exceptionDetails?.text || e.params.entry?.text));

    console.log('');
    console.log(failures === 0 ? 'ALL TESTS PASSED' : failures + ' TEST(S) FAILED');
  } finally {
    if (cdp) cdp.close();
    if (optionsCdp) optionsCdp.close();
    child.kill();
    await sleep(500);
  }
  if (failures) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
