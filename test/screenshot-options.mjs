import { spawn } from 'node:child_process';
import { rm, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9228;
const EXT = path.resolve('dist/brave');
const PROFILE = path.join(process.env.TEMP || '.', 'findall-edge-options-shot');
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
  await mkdir(path.resolve('test/shots'), { recursive: true });
  const child = spawn(EDGE, ['--headless=new', '--disable-gpu', '--lang=cs-CZ', '--no-first-run',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROFILE,
    '--disable-extensions-except=' + EXT, '--load-extension=' + EXT,
    '--window-size=1100,900', 'http://127.0.0.1:8765/demo.html'], { stdio: 'ignore' });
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
    await sleep(900);
    let ctx = null;
    for (const e of cdp.events) {
      if (e.method === 'Runtime.executionContextCreated' && e.params.context.origin.startsWith('chrome-extension://')) {
        ctx = e.params.context.id;
      }
    }
    await cdp.send('Runtime.evaluate', {
      contextId: ctx,
      expression: `chrome.runtime.sendMessage({ type: 'FINDALL_OPEN_OPTIONS' })`,
      awaitPromise: true
    });
    let optionsTarget = null;
    for (let i = 0; i < 40; i++) {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      optionsTarget = list.find((t) => t.type === 'page' && t.url.includes('options.html'));
      if (optionsTarget) break;
      await sleep(150);
    }
    if (!optionsTarget) throw new Error('options page not found');
    const optionsCdp = new Cdp(optionsTarget.webSocketDebuggerUrl);
    await optionsCdp.open();
    await optionsCdp.send('Page.enable');
    await optionsCdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1000, height: 1400, deviceScaleFactor: 1, mobile: false
    });
    await sleep(700);
    const shot = await optionsCdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    await writeFile(path.resolve('test/shots/07-options.png'), Buffer.from(shot.data, 'base64'));
    console.log('saved test/shots/07-options.png');
    cdp.ws.close();
    optionsCdp.ws.close();
  } finally {
    child.kill();
    await sleep(400);
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
