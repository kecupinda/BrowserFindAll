import { spawn, execSync } from 'node:child_process';
import { mkdir, writeFile, rm, copyFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { Marionette, sleep } from './marionette.mjs';

const FIREFOX = 'C:\\Program Files\\Mozilla Firefox\\firefox.exe';
const PORT = 2831;
const PROFILE = path.join(process.env.TEMP || '.', 'findall-firefox-test-profile');
const XPI = path.resolve('test/find-all-firefox.xpi');
const OUT = path.resolve('test/shots');
const URL = 'http://127.0.0.1:8765/demo.html';
const FRAME_URL = 'http://127.0.0.1:8765/frame-test.html';
const FRAMES_URL = 'http://127.0.0.1:8765/demo-frames.html';

let failures = 0;
function check(name, condition, detail) {
  if (condition) {
    console.log('PASS  ' + name);
  } else {
    failures++;
    console.log('FAIL  ' + name + (detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''));
  }
}

function killFirefox() {
  try {
    execSync(`powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='firefox.exe'\\" | Where-Object { $_.CommandLine -like '*${PROFILE.replace(/\\/g, '\\\\')}*' -or $_.CommandLine -like '*${PORT}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`, { stdio: 'ignore' });
  } catch (e) {}
}

async function startFirefox() {
  await rm(PROFILE, { recursive: true, force: true });
  await mkdir(PROFILE, { recursive: true });
  await writeFile(path.join(PROFILE, 'user.js'), [
    'user_pref("marionette.port", ' + PORT + ');',
    'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("browser.startup.homepage_override.mstone", "ignore");',
    'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    'user_pref("toolkit.telemetry.enabled", false);',
    'user_pref("app.update.enabled", false);',
    'user_pref("browser.warnOnQuit", false);',
    'user_pref("browser.tabs.warnOnClose", false);',
    ''
  ].join('\n'), 'utf8');

  return spawn(FIREFOX, [
    '-headless', '-no-remote', '-marionette',
    '-profile', PROFILE,
    'about:blank'
  ], { stdio: 'ignore' });
}

async function main() {
  await mkdir(OUT, { recursive: true });

  // The build names the ZIP after the manifest version, so look it up instead
  // of hard-coding it and breaking on every version bump.
  const built = (await readdir(path.resolve('dist'))).filter(
    (name) => /^find-all-panel-firefox-v.+\.zip$/.test(name)
  );
  if (built.length !== 1) {
    throw new Error('expected one Firefox ZIP in dist/, found: ' + built.join(', '));
  }
  await copyFile(path.resolve('dist', built[0]), XPI);

  const child = await startFirefox();
  const m = new Marionette(PORT);
  try {
    for (let i = 0; i < 150; i++) {
      try {
        await m.connect();
        break;
      } catch (e) {
        if (i === 149) throw e;
        try { m.close(); } catch (e2) {}
        m.buffer = Buffer.alloc(0);
        await sleep(300);
      }
    }

    await m.send('WebDriver:NewSession', {
      capabilities: { alwaysMatch: { browserName: 'firefox' } }
    }, 120000);
    const addon = await m.command('Addon:Install', { path: XPI, temporary: true }, 120000);
    check('Firefox installed temporary add-on', addon === 'find-all-panel@jenda.cz', addon);

    await m.command('WebDriver:SetWindowRect', { width: 1280, height: 900 });
    await m.command('WebDriver:Navigate', { url: URL });
    await sleep(1200);

    const stateScript = `const host = document.getElementById('findall-panel-host');
      const root = host && host.shadowRoot;
      const rows = root ? [...root.querySelectorAll('.row')] : [];
      const rect = host ? host.getBoundingClientRect() : null;
      const highlight = (name) => {
        const hl = window.CSS && CSS.highlights ? CSS.highlights.get(name) : null;
        return hl ? hl.size : null;
      };
      let activeRect = null;
      const active = window.CSS && CSS.highlights ? CSS.highlights.get('findall-active') : null;
      if (active && active.size) {
        const range = [...active][0];
        activeRect = range.getBoundingClientRect().toJSON();
      }
      const overlay = document.getElementById('findall-overlay-host');
      const overlayRoot = overlay && overlay.shadowRoot;
      return {
        href: location.href,
        host: !!host,
        display: host ? host.style.display : null,
        position: root && root.getElementById('panel')?.dataset.position,
        rect: rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom } : null,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        count: root && root.getElementById('count')?.textContent,
        countTitle: root && root.getElementById('count')?.title,
        rowCount: rows.length,
        rowTexts: rows.slice(0, 2).map((row) => row.textContent.trim()),
        preCount: root ? root.querySelectorAll('.row .pre').length : 0,
        postCount: root ? root.querySelectorAll('.row .post').length : 0,
        emptyTitle: root && root.getElementById('empty-title')?.textContent,
        emptyHidden: root && root.getElementById('empty')?.hidden,
        scrollY: window.scrollY,
        highlights: {
          all: highlight('findall-all'),
          active: highlight('findall-active'),
          hover: highlight('findall-hover')
        },
        activeRect,
        overlay: overlayRoot ? {
          boxes: overlayRoot.querySelectorAll('.box').length,
          hoverBoxes: overlayRoot.querySelectorAll('.box.hover').length,
          rings: overlayRoot.querySelectorAll('.ring.hover').length
        } : null,
        queryValue: root && root.getElementById('query')?.value
      };`;

    const getState = () => m.script(stateScript);

    async function setQuery(text) {
      await m.script(`(() => {
        const root = document.getElementById('findall-panel-host').shadowRoot;
        const input = root.getElementById('query');
        input.value = ${JSON.stringify(text)};
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
    }

    async function waitForState(predicate, timeout = 10000) {
      const deadline = Date.now() + timeout;
      let state;
      while (Date.now() < deadline) {
        state = await getState();
        if (predicate(state)) return state;
        await sleep(120);
      }
      return state;
    }

    async function screenshot(name) {
      const data = await m.command('WebDriver:TakeScreenshot', { full: false });
      await writeFile(path.join(OUT, name), Buffer.from(data, 'base64'));
      console.log('saved', name);
    }

    // --- open with Ctrl+F ------------------------------------------------
    await m.pressCombo('\uE009', 'f');
    let state = await waitForState((s) => s.host && s.display === 'block');
    check('Ctrl+F opened the panel', state.host && state.display === 'block', state.display);
    check('panel docked at the bottom', state.position === 'bottom' &&
      state.rect.bottom <= state.innerHeight + 1 &&
      state.rect.bottom > state.innerHeight - 30 &&
      state.rect.width <= state.innerWidth + 1,
      state.rect);
    check('panel has default height', Math.abs(state.rect.height - 300) <= 2, state.rect.height);

    // --- typing + keyboard isolation ------------------------------------
    await m.script(`(() => {
      window.__pageKeys = 0;
      window.addEventListener('keydown', () => { window.__pageKeys++; });
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.getElementById('query').focus();
    })()`);
    await m.pressKey('j');
    await sleep(400);
    const typed = await m.script(`return (() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return { value: root.getElementById('query').value, pageKeys: window.__pageKeys };
    })()`);
    check('typing reaches the search field in Firefox', typed.value.includes('j'), typed);
    check('typing does not leak to page key handlers in Firefox', typed.pageKeys === 0, typed.pageKeys);

    // --- search -----------------------------------------------------------
    await setQuery('hledaná fráze');
    state = await waitForState((s) => s.count === '16');
    check('search found 16 occurrences in Firefox', state.count === '16', state.count);
    check('results and context rendered in Firefox',
      state.rowCount > 0 && state.preCount > 0 && state.postCount > 0,
      { rows: state.rowCount, pre: state.preCount, post: state.postCount });
    check('all occurrences highlighted in Firefox',
      state.highlights.all === 16, state.highlights);
    await screenshot('firefox-01-results.png');

    // --- Enter navigation -------------------------------------------------
    await m.script(`document.getElementById('findall-panel-host').shadowRoot.getElementById('query').focus()`);
    await m.pressKey('\uE007');
    state = await waitForState((s) => s.count === '1/16');
    check('Enter activates the first match in Firefox', state.count === '1/16', state.count);
    check('active highlight present in Firefox', state.highlights.active === 1, state.highlights.active);

    // --- hover ------------------------------------------------------------
    await m.script(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="0"]').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    })()`);
    await sleep(300);
    state = await getState();
    check('hover highlights the phrase in Firefox', state.highlights.hover === 1, state.highlights);
    check('hover draws overlay boxes and block ring in Firefox',
      state.overlay && state.overlay.hoverBoxes > 0 && state.overlay.rings > 0,
      state.overlay);
    await screenshot('firefox-02-hover.png');

    // --- click last result scrolls page -----------------------------------
    await m.script(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      const list = root.getElementById('results');
      list.scrollTop = list.scrollHeight;
      list.dispatchEvent(new Event('scroll'));
    })()`);
    await m.waitForScript(`return (() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      return !!root.querySelector('.row[data-i="15"]');
    })()`, [], 5000);
    await m.script(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      root.querySelector('.row[data-i="15"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })()`);
    state = await waitForState((s) => s.scrollY > 500);
    await sleep(900);
    state = await getState();
    check('clicking a result scrolls the page in Firefox', state.scrollY > 500, state.scrollY);
    check('clicked result becomes active in Firefox', /\/16$/.test(state.count || ''), state.count);
    check('last match is scrolled above the bottom panel in Firefox',
      state.activeRect && state.activeRect.top >= 0 && state.activeRect.bottom <= state.rect.top + 2,
      { activeRect: state.activeRect, panelTop: state.rect.top });
    await screenshot('firefox-03-scrolled.png');

    // --- context toggle in the panel --------------------------------------
    await m.script(`document.getElementById('findall-panel-host').shadowRoot.querySelector('[data-setting="showContext"]').click()`);
    state = await waitForState((s) => s.preCount === 0 && s.postCount === 0);
    check('context toggle hides before/after text in Firefox',
      state.preCount === 0 && state.postCount === 0,
      { pre: state.preCount, post: state.postCount });
    await m.script(`document.getElementById('findall-panel-host').shadowRoot.querySelector('[data-setting="showContext"]').click()`);
    await waitForState((s) => s.preCount > 0 && s.postCount > 0);

    // --- case sensitivity via the panel toggle ---------------------------
    await setQuery('Hledaná fráze');
    await waitForState((s) => s.count === '16');
    await m.script(`document.getElementById('findall-panel-host').shadowRoot.querySelector('[data-setting="caseSensitive"]').click()`);
    await waitForState((s) => s.count === '' && s.emptyHidden === false && s.rowCount === 0);
    state = await getState();
    check('case-sensitive toggle works in Firefox',
      state.count === '' && state.emptyHidden === false && state.rowCount === 0, state);
    await m.script(`document.getElementById('findall-panel-host').shadowRoot.querySelector('[data-setting="caseSensitive"]').click()`);
    state = await waitForState((s) => s.count === '16');
    check('case-insensitive toggle restores results in Firefox', state.count === '16', state.count);

    // --- options page and position change --------------------------------
    const demoTab = await m.command('WebDriver:GetWindowHandle');
    await m.script(`document.getElementById('findall-panel-host').shadowRoot.getElementById('settings').click()`);
    let optionsTab = null;
    for (let i = 0; i < 60 && !optionsTab; i++) {
      await sleep(250);
      const handles = await m.command('WebDriver:GetWindowHandles');
      for (const handle of handles) {
        if (handle === demoTab) continue;
        await m.command('WebDriver:SwitchToWindow', { handle, focus: true });
        const href = await m.command('WebDriver:GetCurrentURL');
        if (href.includes('options.html')) {
          optionsTab = handle;
          break;
        }
      }
    }
    check('settings button opens the options page in Firefox', !!optionsTab, optionsTab);

    if (optionsTab) {
      await sleep(600);
      const optionsUrl = await m.command('WebDriver:GetCurrentURL');
      check('options page opened in Firefox', optionsUrl.includes('options.html'), optionsUrl);

      let optionsTitle = '';
      try {
        optionsTitle = await m.command('WebDriver:GetTitle');
      } catch (e) {
        // Some privileged pages do not expose the title.
      }
      if (optionsTitle) {
        check('options page title in Firefox', optionsTitle.includes('Find All'), optionsTitle);
      }

      try {
        await screenshot('firefox-04-options.png');
      } catch (e) {
        console.log('note: options screenshot failed:', e.message);
      }

      let changed = false;
      try {
        const element = await m.command('WebDriver:FindElement', {
          using: 'css selector',
          value: '#positionGroup label:nth-child(3) span'
        });
        const id = element['element-6066-11e4-a52e-4f735466cecf'] || element.ELEMENT;
        await m.command('WebDriver:ElementClick', { id });
        changed = true;
      } catch (e) {
        console.log('note: could not click the position control in the privileged options page:', e.message);
      }

      await sleep(800);
      await m.command('WebDriver:SwitchToWindow', { handle: demoTab, focus: true });

      if (changed) {
        state = await waitForState((s) => s.position === 'right' && Math.abs(s.rect.width - 460) <= 2);
        check('position from options applies in Firefox',
          state.position === 'right' && Math.abs(state.rect.width - 460) <= 2,
          { position: state.position, rect: state.rect });
        await screenshot('firefox-05-right-dock.png');
      } else {
        console.log('SKIP  position change through the options page in Firefox');
      }
    }

    // --- close with Escape ------------------------------------------------
    await m.script(`document.getElementById('findall-panel-host').shadowRoot.getElementById('query').focus()`);
    await m.pressKey('\uE00C');
    state = await waitForState((s) => s.display === 'none');
    check('Escape closes the panel in Firefox', state.display === 'none', state.display);
    check('closing clears highlights in Firefox',
      (state.highlights.all ?? 0) === 0 &&
      (state.highlights.active ?? 0) === 0 &&
      (state.highlights.hover ?? 0) === 0,
      state.highlights);

    // --- Escape closes the panel while the page has the focus -------------
    await m.pressCombo('\uE009', 'f');
    state = await waitForState((s) => s.host && s.display === 'block');
    await m.script(`(() => {
      const root = document.getElementById('findall-panel-host').shadowRoot;
      if (root.activeElement && root.activeElement.blur) root.activeElement.blur();
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    })()`);
    await m.pressKey('\uE00C');
    state = await waitForState((s) => s.display === 'none');
    check('Escape closes the panel while the page has the focus in Firefox',
      state.display === 'none', state.display);

    // --- Ctrl+F on a page that swallows it, and inside a sub-frame --------
    await m.command('WebDriver:Navigate', { url: FRAME_URL });
    await sleep(1400);

    await m.pressCombo('\uE009', 'f');
    state = await waitForState((s) => s.host && s.display === 'block');
    check('Ctrl+F wins over a page that swallows it in Firefox',
      state.host && state.display === 'block', state.display);

    await m.script(`document.getElementById('findall-panel-host').shadowRoot.getElementById('query')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }))`);
    await waitForState((s) => s.display === 'none');

    const frameCancelled = await m.script(`return (() => {
      const frame = document.getElementById('inner');
      const doc = frame && frame.contentDocument;
      if (!doc) return 'no-document';
      const event = new doc.defaultView.KeyboardEvent('keydown', {
        key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true
      });
      return doc.dispatchEvent(event) ? 'not-cancelled' : 'cancelled';
    })()`);
    check('Ctrl+F inside a sub-frame is cancelled in Firefox',
      frameCancelled === 'cancelled', frameCancelled);

    state = await waitForState((s) => s.host && s.display === 'block', 6000);
    check('Ctrl+F inside a sub-frame opens the panel in Firefox',
      state.host && state.display === 'block', state.display);

    const frameEscaped = await m.script(`return (() => {
      const frame = document.getElementById('inner');
      const doc = frame && frame.contentDocument;
      if (!doc) return 'no-document';
      doc.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown', {
        key: 'Escape', bubbles: true, cancelable: true
      }));
      return 'sent';
    })()`);
    state = await waitForState((s) => s.display === 'none', 6000);
    check('Escape inside a sub-frame closes the panel in Firefox',
      frameEscaped === 'sent' && state.display === 'none',
      { frameEscaped, display: state.display });

    // --- matches inside a same-origin iframe ------------------------------
    await m.command('WebDriver:Navigate', { url: FRAMES_URL });
    await sleep(1400);
    await m.pressCombo('\uE009', 'f');
    state = await waitForState((s) => s.host && s.display === 'block');
    await setQuery('hledaná fráze');
    state = await waitForState((s) => s.count === '3', 10000);
    check('finds matches inside a same-origin iframe in Firefox',
      state.count === '3', state.count);

    const frameHighlightCount = await m.script(`return (() => {
      const frame = document.getElementById('inner');
      const win = frame && frame.contentWindow;
      const reg = win && win.CSS && win.CSS.highlights;
      const all = reg ? reg.get('findall-all') : null;
      return all ? all.size : -1;
    })()`);
    check('highlights the frame matches in Firefox', frameHighlightCount === 2, frameHighlightCount);

    console.log('');
    console.log(failures === 0 ? 'ALL FIREFOX TESTS PASSED' : failures + ' FIREFOX TEST(S) FAILED');

    try { await m.send('WebDriver:DeleteSession', {}); } catch (e) {}
  } finally {
    m.close();
    try { execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' }); } catch (e) {}
    killFirefox();
    await sleep(500);
  }
  if (failures) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  killFirefox();
  process.exitCode = 1;
});
