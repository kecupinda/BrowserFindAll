import { spawn } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const EXT = path.resolve('dist/brave');
const ROOT = path.resolve('.');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cs = JSON.parse(await readFile(path.join(ROOT, 'src/_locales/cs/messages.json'), 'utf8'));
const en = JSON.parse(await readFile(path.join(ROOT, 'src/_locales/en/messages.json'), 'utf8'));

let failures = 0;
function check(name, condition, detail) {
  if (condition) console.log('PASS  ' + name);
  else {
    failures++;
    console.log('FAIL  ' + name + (detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''));
  }
}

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

async function runLanguage(requested, port) {
  const profile = path.join(process.env.TEMP || '.', 'findall-i18n-' + requested);
  await rm(profile, { recursive: true, force: true });
  const child = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--lang=' + requested, '--accept-lang=' + requested,
    '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + port,
    '--user-data-dir=' + profile,
    '--disable-extensions-except=' + EXT,
    '--load-extension=' + EXT,
    '--window-size=1280,900',
    'http://127.0.0.1:8765/demo.html'
  ], { stdio: 'ignore' });

  let cdp, optionsCdp;
  try {
    await waitForEndpoint(port);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page' && t.url.includes('demo.html'));
    if (!page) throw new Error('demo page not found');

    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send('Runtime.enable');
    await sleep(1000);

    let contextId = null;
    for (const event of cdp.events) {
      if (event.method !== 'Runtime.executionContextCreated') continue;
      const context = event.params.context;
      if (context.origin && context.origin.startsWith('chrome-extension://')) contextId = context.id;
    }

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

    const uiLanguage = String(await extEval('chrome.i18n.getUILanguage()') || 'en');
    const useCzech = uiLanguage.toLowerCase().startsWith('cs');
    const messages = useCzech ? cs : en;
    const locale = useCzech ? 'cs' : 'en';
    console.log(`\n[requested ${requested}] runtime UI language: ${uiLanguage} (using ${locale})`);

    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown', modifiers: 2, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, nativeVirtualKeyCode: 70
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp', modifiers: 2, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, nativeVirtualKeyCode: 70
    });
    await sleep(800);

    const panel = await pageEval(`(() => {
      const host = document.getElementById('findall-panel-host');
      const root = host && host.shadowRoot;
      const text = (selector) => root.querySelector(selector)?.textContent.trim() || '';
      const attr = (selector, name) => root.querySelector(selector)?.getAttribute(name) || '';
      return root ? {
        placeholder: root.getElementById('query').placeholder,
        word: text('[data-setting="wholeWord"]'),
        context: text('[data-setting="showContext"]'),
        all: text('[data-setting="highlightAll"]'),
        closeTitle: attr('#close', 'title'),
        emptyTitle: text('#empty-title'),
        panelAria: attr('#panel', 'aria-label')
      } : null;
    })()`);
    check('localized panel placeholder', panel && panel.placeholder === messages.searchPlaceholder.message, panel);
    check('localized search toggles', panel &&
      panel.word === messages.wordLabel.message &&
      panel.context === messages.contextLabel.message &&
      panel.all === messages.highlightLabel.message, panel);
    check('localized panel tooltip and empty state', panel &&
      panel.closeTitle === messages.closeTitle.message &&
      panel.emptyTitle === messages.emptyTitle.message &&
      panel.panelAria === messages.panelAria.message, panel);

    await extEval(`chrome.runtime.sendMessage({ type: 'FINDALL_OPEN_OPTIONS' })`, true);
    let optionsTarget = null;
    for (let i = 0; i < 50; i++) {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      optionsTarget = list.find((t) => t.type === 'page' && t.url.includes('options.html'));
      if (optionsTarget) break;
      await sleep(150);
    }
    check('localized options page opens', !!optionsTarget, optionsTarget && optionsTarget.url);

    if (optionsTarget) {
      optionsCdp = new Cdp(optionsTarget.webSocketDebuggerUrl);
      await optionsCdp.open();
      await optionsCdp.send('Runtime.enable');
      await sleep(800);
      const options = await (async () => {
        const result = await optionsCdp.send('Runtime.evaluate', {
          expression: `(() => ({
            title: document.title,
            lang: document.documentElement.lang,
            subtitle: document.querySelector('.sub')?.textContent.trim(),
            panelHeading: document.querySelector('.card h2')?.textContent.trim(),
            centerTitle: document.querySelector('#centerContent')?.closest('label')?.querySelector('strong')?.textContent.trim(),
            reset: document.getElementById('reset')?.textContent.trim()
          }))()`,
          returnByValue: true
        });
        return result.result.value;
      })();
      check('localized options title and language', options &&
        options.title === messages.optionsTitle.message &&
        options.lang === locale, options);
      check('localized options labels', options &&
        options.subtitle === messages.optionsSubtitle.message &&
        options.panelHeading === messages.sectionPanel.message &&
        options.centerTitle === messages.centerContentTitle.message &&
        options.reset === messages.resetButton.message, options);
    }
  } finally {
    if (cdp) cdp.close();
    if (optionsCdp) optionsCdp.close();
    child.kill();
    await sleep(500);
    await rm(profile, { recursive: true, force: true });
  }
}

await runLanguage('cs-CZ', 9232);
await runLanguage('en-US', 9233);

console.log('');
console.log(failures === 0 ? 'ALL I18N BROWSER TESTS PASSED' : failures + ' I18N BROWSER TEST(S) FAILED');
if (failures) process.exitCode = 1;
