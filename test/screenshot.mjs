import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9227;
const EXT = path.resolve('dist/brave');
const PROFILE = path.join(process.env.TEMP || '.', 'findall-edge-shot-profile');
const URL = 'http://127.0.0.1:8765/demo.html';
const OUT = path.resolve('test/shots');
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
}

async function main() {
  await rm(PROFILE, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  const child = spawn(EDGE, ['--headless=new', '--disable-gpu', '--lang=cs-CZ', '--no-first-run',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROFILE,
    '--disable-extensions-except=' + EXT, '--load-extension=' + EXT,
    '--window-size=1280,900', URL], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 150; i++) {
      try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch {}
      await sleep(150);
    }
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page' && t.url.includes('demo.html'));
    const cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await sleep(900);

    let ctx = null;
    for (const e of cdp.events) {
      if (e.method === 'Runtime.executionContextCreated' && e.params.context.origin.startsWith('chrome-extension://')) {
        ctx = e.params.context.id;
      }
    }
    const extEval = async (expr, awaitPromise = false) => {
      const r = await cdp.send('Runtime.evaluate', { expression: expr, contextId: ctx, returnByValue: true, awaitPromise, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result.value;
    };
    const pageEval = async (expr) => {
      const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
      return r.result.value;
    };
    const waitFor = async (fn, timeout = 8000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await fn()) return true;
        await sleep(120);
      }
      return false;
    };
    const shot = async (name) => {
      const result = await cdp.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(path.join(OUT, name), Buffer.from(result.data, 'base64'));
      console.log('saved', name);
    };

    // Open panel and search.
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 2, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, nativeVirtualKeyCode: 70 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 2, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, nativeVirtualKeyCode: 70 });
    await waitFor(() => pageEval(`!!document.getElementById('findall-panel-host')`));

    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const input = root.getElementById('query');
      input.value = 'hledaná fráze';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(() => pageEval(`document.getElementById('findall-panel-host').shadowRoot.getElementById('count').textContent === '16'`));
    await sleep(300);
    await shot('01-bottom-results.png');

    // Active + flash.
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="4"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    await sleep(500);
    await shot('02-active-flash.png');

    // Hover a row.
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="9"]').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    })()`);
    await sleep(350);
    await shot('03-hover.png');

    // Right dock.
    await extEval(`chrome.storage.sync.set({ position: 'right', width: 440, height: 300 })`, true);
    await sleep(600);
    await shot('04-right-dock.png');

    // Dark theme.
    await extEval(`chrome.storage.sync.set({ theme: 'dark' })`, true);
    await sleep(500);
    await shot('05-dark.png');

    // Light back + bottom + empty query.
    await extEval(`chrome.storage.sync.set({ theme: 'light', position: 'bottom', height: 240 })`, true);
    await sleep(500);
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const input = root.getElementById('query');
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(700);
    await shot('06-empty-light.png');

    // Minimap with results.
    await extEval(`chrome.storage.sync.set({ theme: 'light', position: 'bottom', height: 300, showMinimap: true })`, true);
    await sleep(800);
    await pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const input = root.getElementById('query');
      input.value = 'hledaná fráze';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(() => pageEval(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const rail = root.getElementById('minimap');
      return !rail.hidden && rail.dataset.markers === '16';
    })()`));
    await pageEval(`window.scrollTo({ top: Math.round(document.documentElement.scrollHeight * 0.45), behavior: 'auto' })`);
    await sleep(700);
    await shot('08-minimap.png');

    // Centered layout on a wide monitor.
    await extEval(`chrome.storage.sync.set({ centerContent: true })`, true);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1900, height: 900, deviceScaleFactor: 1, mobile: false
    });
    await sleep(1200);
    await shot('09-centered-wide.png');

    cdp.ws.close();
  } finally {
    child.kill();
    await sleep(400);
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
