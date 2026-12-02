import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9236;
const EXT = path.resolve('dist/brave');
const PROFILE = path.join(process.env.TEMP || '.', 'findall-store-profile');
const OUT = path.resolve('test/store/raw');
const URL = 'http://127.0.0.1:8765/demo-en.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(url) { this.url = url; this.seq = 0; this.pending = new Map(); this.events = []; }
  async open() {
    this.ws = new WebSocket(this.url);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
      } else this.events.push(msg);
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

async function waitForEndpoint(port) {
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) return;
    } catch {}
    await sleep(150);
  }
  throw new Error('DevTools endpoint did not start');
}

async function main() {
  await mkdir(OUT, { recursive: true });
  await rm(PROFILE, { recursive: true, force: true });
  const child = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--lang=en-US', '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROFILE,
    '--disable-extensions-except=' + EXT, '--load-extension=' + EXT,
    '--window-size=1280,800', URL
  ], { stdio: 'ignore' });

  let cdp, optionsCdp;
  try {
    await waitForEndpoint(PORT);
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page' && t.url.includes('demo-en.html'));
    if (!page) throw new Error('demo-en page not found');

    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 800, deviceScaleFactor: 1, mobile: false
    });
    await sleep(1200);

    let contextId = null;
    for (const event of cdp.events) {
      if (event.method !== 'Runtime.executionContextCreated') continue;
      const context = event.params.context;
      if (context.origin && context.origin.startsWith('chrome-extension://')) contextId = context.id;
    }
    if (!contextId) throw new Error('extension context not found');

    const extEval = async (expression, awaitPromise = false) => {
      const result = await cdp.send('Runtime.evaluate', {
        expression, contextId, returnByValue: true, awaitPromise, userGesture: true
      });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const pageEval = async (expression) => {
      const result = await cdp.send('Runtime.evaluate', {
        expression, returnByValue: true, awaitPromise: true, userGesture: true
      });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const waitFor = async (fn, timeout = 12000) => {
      const start = Date.now();
      let value;
      while (Date.now() - start < timeout) {
        value = await fn();
        if (value) return value;
        await sleep(150);
      }
      return value;
    };
    const shot = async (name) => {
      const result = await cdp.send('Page.captureScreenshot', {
        format: 'png', fromSurface: true, captureBeyondViewport: false
      });
      await writeFile(path.join(OUT, name), Buffer.from(result.data, 'base64'));
      console.log('raw', name);
    };

    const setSettings = async (settings) => {
      await extEval(`chrome.storage.sync.set(${JSON.stringify(settings)})`, true);
      await sleep(900);
    };

    const openSearch = async () => {
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown', modifiers: 2, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, nativeVirtualKeyCode: 70
      });
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp', modifiers: 2, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, nativeVirtualKeyCode: 70
      });
      await waitFor(() => pageEval(`!!document.getElementById('findall-panel-host')`));
      await pageEval(`(() => {
        const root = document.getElementById('findall-panel-host').shadowRoot;
        const input = root.getElementById('query');
        input.value = 'design system';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await waitFor(() => pageEval(`(() => {
        const root = document.getElementById('findall-panel-host').shadowRoot;
        const count = root.getElementById('count').textContent;
        return count && count !== '0' && root.querySelectorAll('.row').length > 0;
      })()`), 15000);
    };

    const clearHover = async () => {
      await pageEval(`(() => {
        const root = document.getElementById('findall-panel-host').shadowRoot;
        root.getElementById('results').dispatchEvent(new PointerEvent('pointerleave'));
      })()`);
      await sleep(250);
    };

    const clickRow = async (index) => {
      const exists = await waitFor(() => pageEval(`(() => {
        const root = document.getElementById('findall-panel-host').shadowRoot;
        return !!root.querySelector('.row[data-i="${index}"]');
      })()`));
      if (!exists) throw new Error('row ' + index + ' not rendered');
      await pageEval(`(() => {
        const root = document.getElementById('findall-panel-host').shadowRoot;
        root.querySelector('.row[data-i="${index}"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      })()`);
      await sleep(1200);
    };

    const hoverRow = async (index) => {
      await pageEval(`(() => {
        const root = document.getElementById('findall-panel-host').shadowRoot;
        const row = root.querySelector('.row[data-i="${index}"]');
        if (row) row.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
      })()`);
      await sleep(500);
    };

    await openSearch();
    const count = await pageEval(`document.getElementById('findall-panel-host').shadowRoot.getElementById('count').textContent`);
    console.log('matches:', count);

    // 1) Hero: bright bottom panel with results and page highlights.
    await setSettings({
      position: 'bottom', height: 300, width: 460, showMinimap: false,
      centerContent: false, theme: 'auto', scrollOnHover: false
    });
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await clearHover();
    await clickRow(4);
    await shot('01-hero.png');

    // 2) Hover: the same result highlighted in the page, with its block outlined.
    await hoverRow(4);
    await shot('02-hover.png');

    // 3) Document map: bottom panel with the minimap and viewport thumb.
    await clearHover();
    await setSettings({ showMinimap: true, position: 'bottom', height: 300, centerContent: false });
    await waitFor(() => pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const rail = root.getElementById('minimap');
      return rail && !rail.hidden && rail.dataset.markers && rail.dataset.markers !== '0';
    })()`), 12000);
    await pageEval(`window.scrollTo({ top: Math.round(document.documentElement.scrollHeight * 0.42), behavior: 'auto' })`);
    await sleep(700);
    await shot('03-minimap.png');

    // 4) Right dock: page on the left, search panel and map on the right.
    await setSettings({ position: 'right', width: 460, showMinimap: true, centerContent: true });
    await waitFor(() => pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return root.getElementById('panel').dataset.position === 'right';
    })()`));
    await pageEval(`window.scrollTo({ top: Math.round(document.documentElement.scrollHeight * 0.14), behavior: 'auto' })`);
    await clearHover();
    await sleep(700);
    await shot('04-layout.png');

    // 5) Dark theme: dark page and panel, with auto theme following the system.
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await setSettings({ position: 'bottom', height: 300, showMinimap: true, theme: 'auto', centerContent: false });
    await pageEval(`window.scrollTo({ top: Math.round(document.documentElement.scrollHeight * 0.55), behavior: 'auto' })`);
    await sleep(900);
    await clearHover();
    await shot('05-dark.png');

    // 6) Floating panel: the same results in a movable, resizable window.
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await setSettings({
      position: 'floating', floatX: 560, floatY: 170, floatWidth: 680, floatHeight: 400,
      showMinimap: true, theme: 'auto', centerContent: false
    });
    await waitFor(() => pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return root.getElementById('panel').dataset.position === 'floating';
    })()`));
    await pageEval(`window.scrollTo({ top: Math.round(document.documentElement.scrollHeight * 0.18), behavior: 'auto' })`);
    await clearHover();
    await sleep(800);
    await shot('07-floating.png');

    // 7) Options page, captured separately.
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await setSettings({
      showMinimap: false, position: 'bottom', theme: 'auto', centerContent: true,
      width: 460, height: 300
    });
    await extEval(`chrome.runtime.sendMessage({ type: 'FINDALL_OPEN_OPTIONS' })`, true);
    let optionsTarget = null;
    for (let i = 0; i < 50; i++) {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      optionsTarget = list.find((t) => t.type === 'page' && t.url.includes('options.html'));
      if (optionsTarget) break;
      await sleep(150);
    }
    if (!optionsTarget) throw new Error('options page not found');
    optionsCdp = new Cdp(optionsTarget.webSocketDebuggerUrl);
    await optionsCdp.open();
    await optionsCdp.send('Runtime.enable');
    await optionsCdp.send('Page.enable');
    await optionsCdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 800, deviceScaleFactor: 1, mobile: false
    });
    await optionsCdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await sleep(900);
    const optionsShot = await optionsCdp.send('Page.captureScreenshot', {
      format: 'png', fromSurface: true, captureBeyondViewport: false
    });
    await writeFile(path.join(OUT, '06-settings.png'), Buffer.from(optionsShot.data, 'base64'));
    console.log('raw 06-settings.png');

    cdp.ws.close();
    optionsCdp.ws.close();
  } finally {
    if (cdp) cdp.close();
    if (optionsCdp) optionsCdp.close();
    try { child.kill(); } catch {}
    await sleep(500);
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
