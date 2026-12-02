import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9237;
const PROFILE = path.join(process.env.TEMP || '.', 'findall-store-compose');
const OUT = path.resolve('test/store/marketing');
const BASE = 'http://127.0.0.1:8765/store/marketing.html?slide=';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SLIDES = [
  ['hero', '01-find-every-match'],
  ['hover', '02-see-it-in-context'],
  ['minimap', '03-document-map'],
  ['layout', '04-your-layout'],
  ['dark', '05-dark-theme'],
  ['settings', '06-settings'],
  ['floating', '07-floating-panel']
];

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
    '--no-default-browser-check', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + PROFILE, '--window-size=1280,800',
    BASE + 'hero'
  ], { stdio: 'ignore' });

  let cdp;
  try {
    await waitForEndpoint(PORT);
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page' && t.url.includes('marketing.html'));
    if (!page) throw new Error('marketing page not found');

    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 800, deviceScaleFactor: 2, mobile: false
    });
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'light' }]
    });

    for (const [key, name] of SLIDES) {
      await cdp.send('Page.navigate', { url: BASE + key });
      await sleep(600);
      await cdp.send('Runtime.evaluate', {
        expression: `Promise.all(Array.from(document.images).map((img) => img.complete
          ? Promise.resolve()
          : new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; })))
          .then(() => document.fonts.ready).then(() => true)`,
        awaitPromise: true,
        returnByValue: true
      });
      await sleep(250);
      const result = await cdp.send('Page.captureScreenshot', {
        format: 'png', fromSurface: true, captureBeyondViewport: false
      });
      const file = path.join(OUT, name + '-2x.png');
      await writeFile(file, Buffer.from(result.data, 'base64'));
      console.log('composed', file);
    }
  } finally {
    if (cdp) cdp.close();
    try { child.kill(); } catch {}
    await sleep(500);
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
