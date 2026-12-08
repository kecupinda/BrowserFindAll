/*
 * Find All - panel hledání na stránce
 *
 * Finds every occurrence of a phrase in the rendered text of the page and
 * shows a VS Code-like list with before/after context. Clicking a result
 * scrolls the page to it, hovering a result highlights the phrase (and its
 * block element) on the page.
 */
(() => {
  'use strict';

  if (window.__findAllPanelLoaded) return;
  window.__findAllPanelLoaded = true;

  // The panel is an HTML UI; on XML documents it cannot be rendered reliably.
  if (document.contentType && document.contentType !== 'text/html') return;

  const api = (typeof browser !== 'undefined' && browser && browser.runtime) ? browser : chrome;

  const DEFAULTS = Object.freeze({
    position: 'right',
    width: 460,
    height: 300,
    floatWidth: 680,
    floatHeight: 400,
    contextChars: 40,
    showContext: true,
    caseSensitive: false,
    wholeWord: false,
    ignoreDiacritics: true,
    regex: false,
    highlightAll: true,
    interceptCtrlF: true,
    openWithSelection: true,
    scrollOnType: true,
    trimWhitespace: true,
    scrollOnHover: false,
    hoverScrollDelay: 160,
    showMinimap: false,
    centerContent: true,
    floatX: null,
    floatY: null,
    smoothScroll: 'smart',
    theme: 'auto',
    maxMatches: 1000
  });

  const HOST_ID = 'findall-panel-host';
  const OVERLAY_ID = 'findall-overlay-host';
  const HIGHLIGHT_ALL = 'findall-all';
  const HIGHLIGHT_ACTIVE = 'findall-active';
  const HIGHLIGHT_HOVER = 'findall-hover';
  const ROW_HEIGHT = 26;
  const ROW_BUFFER = 8;
  const CONTENT_MAX = 1100;
  const HARD_LIMIT = 20000;
  const SEARCH_DELAY = 150;
  const MUTATION_DELAY = 600;
  const XHTML_NS = 'http://www.w3.org/1999/xhtml';
  // Combining marks left over after canonical decomposition of accented letters.
  const MARKS_RE = /\p{M}+/gu;
  const NON_ASCII_RE = /[^\x00-\x7F]/;
  // Characters browsers skip when matching: soft hyphen and the various
  // zero-width/bidi/word-joiner controls (cf. the find-in-page research).
  const INVISIBLE_CHARS_RE = /[\u00AD\u200B-\u200F\u2060\uFEFF]/g;

  // Input types whose value is rendered as text and therefore searchable, as in
  // Chromium's find-in-page. Password is masked, the rest is not text.
  const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'number']);

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK',
    'BASE', 'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED', 'APPLET', 'CANVAS',
    'SVG', 'MATH', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'OPTGROUP', 'DATALIST',
    'VIDEO', 'AUDIO', 'TRACK', 'SOURCE', 'PARAM', 'MAP', 'AREA', 'PROGRESS', 'METER'
  ]);

  const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BODY', 'CAPTION', 'CENTER',
    'DD', 'DETAILS', 'DIALOG', 'DIR', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION',
    'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER',
    'HGROUP', 'HR', 'LEGEND', 'LI', 'MAIN', 'MENU', 'NAV', 'OL', 'P', 'PRE',
    'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL'
  ]);

  const supportsHighlights = (() => {
    try {
      return typeof Highlight === 'function' && !!CSS && !!CSS.highlights &&
        typeof CSS.highlights.set === 'function';
    } catch (e) {
      return false;
    }
  })();

  /* ------------------------------------------------------------------ */
  /* State                                                              */
  /* ------------------------------------------------------------------ */

  let settings = Object.assign({}, DEFAULTS);
  let settingsPromise = null;
  let settingsReady = false;
  let pendingOpen = null;

  let host = null;
  let shadow = null;
  let panelRoot = null;
  let els = null;

  let overlayHost = null;
  let overlayRoot = null;
  let overlayFields = null;
  let overlayTransient = null;
  let fieldHighlightScheduled = false;
  const fieldMirrors = new Map();
  const fieldScrollDocs = new WeakSet();
  let pageSpacer = null;

  let isOpen = false;
  let lastFocused = null;

  let index = null;
  let indexDirty = true;
  let results = [];
  let activeIndex = -1;
  let hoveredIndex = -1;
  let query = '';
  let matcherError = '';
  let truncatedResults = false;
  let pdfDocsSkipped = false;

  let searchTimer = 0;
  let fieldTimer = 0;
  let focusedControl = null;
  let fieldNavControl = null;
  let fieldNavEdited = false;
  let composing = false;

  let mutationObserver = null;
  let mutationTimer = 0;
  let observedDocs = new Set();

  let flashTimer = 0;
  let navToken = 0;
  let listScrollRaf = 0;
  let pageScrollRaf = 0;
  let hoverScrollTimer = 0;
  let hoverScrollToken = 0;
  let minimapData = null;
  let minimapTimer = 0;
  let minimapNeedsRebuild = false;
  let minimapResizeObserver = null;
  let minimapLayoutTimer = 0;
  let minimapDrag = null;
  let minimapDragged = false;
  let highlightDocs = new Map();
  let minimapSyncTimer = 0;

  /* ------------------------------------------------------------------ */
  /* Helpers                                                            */
  /* ------------------------------------------------------------------ */

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function t(key, substitutions) {
    try {
      const message = api.i18n.getMessage(key, substitutions);
      return message || key;
    } catch (e) {
      return key;
    }
  }

  function localizePanel() {
    if (!shadow) return;
    for (const el of shadow.querySelectorAll('[data-i18n]')) {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    }
    for (const el of shadow.querySelectorAll('[data-i18n-title]')) {
      const key = el.getAttribute('data-i18n-title');
      if (key) el.title = t(key);
    }
    for (const el of shadow.querySelectorAll('[data-i18n-aria-label]')) {
      const key = el.getAttribute('data-i18n-aria-label');
      if (key) el.setAttribute('aria-label', t(key));
    }
    for (const el of shadow.querySelectorAll('[data-i18n-placeholder]')) {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.setAttribute('placeholder', t(key));
    }
  }

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function displayText(text) {
    return String(text).replace(/[\s\u00a0]+/g, ' ');
  }

  function rangeConnected(range) {
    try {
      return !!(range && range.startContainer && range.endContainer &&
        range.startContainer.isConnected && range.endContainer.isConnected);
    } catch (e) {
      return false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Same-origin frames                                                 */
  /* ------------------------------------------------------------------ */

  // Documents we can read: the page itself plus every same-origin iframe
  // (including nested ones). Cross-origin frames are skipped by the browser,
  // contentDocument is simply null for them.
  function frameDocuments() {
    const docs = [];
    const seen = new Set();
    const walk = (doc, depth) => {
      if (!doc || seen.has(doc) || depth > 4) return;
      seen.add(doc);
      docs.push(doc);
      let frames = [];
      try { frames = doc.querySelectorAll('iframe, frame'); } catch (e) { return; }
      for (const frame of frames) {
        let child = null;
        try { child = frame.contentDocument; } catch (e) { child = null; }
        if (!child || !child.documentElement || !child.body) continue;
        let rect = null;
        try { rect = frame.getBoundingClientRect(); } catch (e) { rect = null; }
        if (rect && (rect.width < 2 || rect.height < 2)) continue;
        walk(child, depth + 1);
      }
    };
    walk(document, 0);
    return docs;
  }

  /*
   * PDF is a dead end for an in-page index: the browser's viewer is a plugin
   * (no text in the DOM) and PDF.js only puts the pages it has rendered into
   * the text layer. Indexing those would report a random slice of the document
   * as "all matches", so such documents are left alone and the viewer's own
   * find is used instead.
   */
  let PDF_DOC_CACHE = new WeakMap();
  // The PDF.js viewer markup. Page globals (PDFViewerApplication) are not
  // visible from a content script's isolated world, so this is DOM-only.
  const PDF_VIEWER_SELECTOR = '#viewer.pdfViewer, #viewerContainer .pdfViewer, .pdfViewer .page';

  function detectPdf(doc) {
    if (!doc) return false;
    try {
      if (doc.contentType === 'application/pdf') return true;
      if (doc.querySelector && doc.querySelector(PDF_VIEWER_SELECTOR)) return true;
    } catch (e) {
      // A document we cannot inspect is treated as a normal page.
    }
    return false;
  }

  function isPdfDocument(doc) {
    if (!doc) return false;
    const cached = PDF_DOC_CACHE.get(doc);
    if (cached !== undefined) return cached;
    const pdf = detectPdf(doc);
    PDF_DOC_CACHE.set(doc, pdf);
    return pdf;
  }

  // The top document is checked live: a PDF viewer may initialise after the
  // first index build, and a stale answer would bring back partial results.
  function isPdfContext() {
    return detectPdf(document);
  }

  function currentDocs() {
    if (index && index.docs && index.docs.length) return index.docs;
    return [document];
  }

  // Maps a rectangle from a frame document into the top frame's viewport and
  // clips it to the visible part of the frame.
  function docToTop(doc) {
    if (!doc || doc === document) {
      return {
        dx: 0,
        dy: 0,
        clip: {
          left: 0,
          top: 0,
          right: document.documentElement.clientWidth || window.innerWidth,
          bottom: window.innerHeight
        }
      };
    }
    let win;
    try { win = doc.defaultView; } catch (e) { return null; }
    if (!win) return null;
    let clip = { left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight };
    let dx = 0;
    let dy = 0;
    let current = doc;
    let guard = 0;
    while (current !== document && guard++ < 8) {
      let frame = null;
      try { frame = current.defaultView && current.defaultView.frameElement; } catch (e) { frame = null; }
      if (!frame) return null;
      let rect;
      try { rect = frame.getBoundingClientRect(); } catch (e) { return null; }
      const ox = rect.left + (frame.clientLeft || 0);
      const oy = rect.top + (frame.clientTop || 0);
      clip = {
        left: clip.left + ox,
        top: clip.top + oy,
        right: clip.right + ox,
        bottom: clip.bottom + oy
      };
      dx += ox;
      dy += oy;
      current = frame.ownerDocument;
    }
    if (current !== document) return null;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    clip = {
      left: Math.max(clip.left, 0),
      top: Math.max(clip.top, 0),
      right: Math.min(clip.right, vw),
      bottom: Math.min(clip.bottom, vh)
    };
    return { dx, dy, clip };
  }

  function topRect(doc, rect) {
    if (!rect) return null;
    if (!doc || doc === document) {
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    }
    const map = docToTop(doc);
    if (!map) return null;
    const left = Math.max(rect.left + map.dx, map.clip.left);
    const top = Math.max(rect.top + map.dy, map.clip.top);
    const right = Math.min(rect.right + map.dx, map.clip.right);
    const bottom = Math.min(rect.bottom + map.dy, map.clip.bottom);
    const width = right - left;
    const height = bottom - top;
    if (width < 0.5 || height < 0.5) return null;
    return { left, top, width, height };
  }

  function nodeDocument(node) {
    try {
      return (node && node.ownerDocument) || document;
    } catch (e) {
      return document;
    }
  }

  function currentQuery() {
    return els && els.query ? els.query.value : query;
  }

  function addSheet(root, cssText) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(cssText);
      root.adoptedStyleSheets = [sheet];
      return;
    } catch (e) {
      // Fall through to a style element (very old browsers).
    }
    const style = document.createElement('style');
    style.textContent = cssText;
    root.appendChild(style);
  }

  function panelParent() {
    return document.fullscreenElement || document.documentElement;
  }

  /* ------------------------------------------------------------------ */
  /* Settings                                                           */
  /* ------------------------------------------------------------------ */

  function ensureSettings() {
    if (settingsPromise) return settingsPromise;
    settingsPromise = (async () => {
      try {
        const stored = await api.storage.sync.get(DEFAULTS);
        settings = Object.assign({}, DEFAULTS, stored);
      } catch (e) {
        try {
          const stored = await api.storage.local.get(DEFAULTS);
          settings = Object.assign({}, DEFAULTS, stored);
        } catch (e2) {
          settings = Object.assign({}, DEFAULTS);
        }
      }
      settingsReady = true;
      return settings;
    })();
    return settingsPromise;
  }

  function persistKeys(keys) {
    const payload = {};
    for (const key of keys) payload[key] = settings[key];
    try {
      const promise = api.storage.sync.set(payload);
      if (promise && typeof promise.catch === 'function') promise.catch(() => {});
    } catch (e) {
      try {
        const promise = api.storage.local.set(payload);
        if (promise && typeof promise.catch === 'function') promise.catch(() => {});
      } catch (e2) {
        // Ignore storage failures.
      }
    }
  }

  function setSetting(key, value) {
    if (settings[key] === value) return;
    settings[key] = value;
    persistKeys([key]);
  }

  function handleStorageChanged(changes, area) {
    if (area !== 'sync' && area !== 'local') return;
    const changed = {};
    let any = false;
    for (const key of Object.keys(changes)) {
      if (!Object.prototype.hasOwnProperty.call(DEFAULTS, key)) continue;
      const next = changes[key].newValue;
      if (next === undefined) continue;
      if (settings[key] === next) continue;
      settings[key] = next;
      changed[key] = true;
      any = true;
    }
    if (!any || !isOpen) return;

    applyLayout();
    applyAppearance();
    syncToggleButtons();
    if (changed.showMinimap) applyMinimapVisibility();
    if (changed.theme) scheduleMinimap(false);
    if (changed.scrollOnHover && !settings.scrollOnHover) cancelHoverScroll();
    // The normalised copies are built together with the index.
    if (changed.ignoreDiacritics) indexDirty = true;

    if (changed.caseSensitive || changed.wholeWord || changed.regex ||
        changed.ignoreDiacritics || changed.trimWhitespace ||
        changed.contextChars || changed.showContext || changed.maxMatches) {
      runSearch(currentQuery(), { keepActive: true, keepScroll: true });
    } else if (changed.highlightAll) {
      refreshAllHighlight();
      scheduleFieldHighlights();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Text index                                                         */
  /* ------------------------------------------------------------------ */

  function getBlockElement(element, cache, stop) {
    const chain = [];
    let current = element;
    while (current && current !== stop) {
      const cached = cache.get(current);
      if (cached) {
        for (const item of chain) cache.set(item, cached);
        return cached;
      }
      chain.push(current);
      if (current.tagName && BLOCK_TAGS.has(current.tagName)) {
        for (const item of chain) cache.set(item, current);
        return current;
      }
      current = current.parentElement;
    }
    for (const item of chain) cache.set(item, stop);
    return stop;
  }

  function isIndexableControl(el) {
    if (!el || !el.isConnected) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    const type = String(el.type || 'text').toLowerCase();
    return TEXT_INPUT_TYPES.has(type);
  }

  function collectControlBlocks(el, doc, blocks) {
    // A combo box shows the selected option; a list box (size>1 or multiple)
    // shows all of them. Index what the user can actually see.
    if (el.tagName === 'SELECT') {
      const listBox = !!el.multiple || Number(el.size) > 1;
      const options = el.options || [];
      for (const option of options) {
        if (!listBox && !option.selected) continue;
        const label = displayText(option.text || '').trim();
        if (!label) continue;
        blocks.push({ el, doc, text: label, nodes: [], control: el, option });
      }
      return;
    }
    if (isIndexableControl(el) && el.value) {
      blocks.push({ el, doc, text: String(el.value), nodes: [], control: el });
    }
  }

  function collectBlocks(doc, blocks) {
    const root = doc.body || doc.documentElement;
    if (!root) return;

    const blockCache = new Map();
    let walker;
    try {
      walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (node.nodeType === Node.TEXT_NODE) {
            if (!node.nodeValue || !node.nodeValue.length) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          }

          const el = node;
          if (el === host || el === overlayHost) return NodeFilter.FILTER_REJECT;
          if (el.namespaceURI && el.namespaceURI !== XHTML_NS) return NodeFilter.FILTER_REJECT;
          if (el.hidden) return NodeFilter.FILTER_REJECT;
          // Both browsers leave inert content out of find-in-page.
          if (el.hasAttribute('inert')) return NodeFilter.FILTER_REJECT;

          const tag = el.tagName;
          const control = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
          if (!control && tag && SKIP_TAGS.has(tag)) return NodeFilter.FILTER_REJECT;

          let style;
          try {
            const view = el.ownerDocument && el.ownerDocument.defaultView;
            style = view ? view.getComputedStyle(el) : getComputedStyle(el);
          } catch (e) {
            return NodeFilter.FILTER_SKIP;
          }
          if (style.display === 'none' || style.visibility === 'hidden' ||
              style.visibility === 'collapse' || style.contentVisibility === 'hidden' ||
              style.opacity === '0') {
            return NodeFilter.FILTER_REJECT;
          }

          if (control) {
            // The value (or the displayed option) is part of the visible page
            // text, but it has no text nodes, so it becomes a block of its own.
            // The subtree is rejected: a textarea's child text is its default
            // value and a select's options are handled above.
            try {
              collectControlBlocks(el, doc, blocks);
            } catch (e) {
              // A control we cannot read is simply skipped.
            }
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_SKIP;
        }
      });
    } catch (e) {
      return;
    }

    let node;
    while ((node = walker.nextNode())) {
      const text = node.nodeValue;
      if (!text) continue;
      const parent = node.parentElement;
      if (!parent) continue;

      const blockEl = getBlockElement(parent, blockCache, root);
      let block = blocks.length ? blocks[blocks.length - 1] : null;
      if (!block || block.el !== blockEl) {
        block = { el: blockEl, doc, text: '', nodes: [] };
        blocks.push(block);
      }
      block.nodes.push({ node, start: block.text.length, len: text.length });
      // Normalising whitespace 1:1 (each character is replaced by a plain
      // space) keeps text offsets aligned with the DOM while allowing phrases
      // to match across non-breaking spaces and line breaks.
      block.text += text.replace(/\s/g, ' ');
    }
  }

  function buildIndex() {
    indexDirty = false;
    // A PDF viewer may have been replaced or initialised since the last walk;
    // re-detect once per build, the result is cached for the rest of the work.
    PDF_DOC_CACHE = new WeakMap();

    const blocks = [];
    const allDocs = frameDocuments();
    const docs = [];
    pdfDocsSkipped = false;
    for (const doc of allDocs) {
      const pdf = doc === document ? isPdfContext() : isPdfDocument(doc);
      if (pdf) {
        pdfDocsSkipped = true;
        continue;
      }
      docs.push(doc);
    }

    // Results should follow the page, not the DOM order of the iframe tags:
    // sort documents by where their frame sits in the top window.
    const offsets = new Map();
    for (const doc of docs) {
      const map = docToTop(doc);
      offsets.set(doc, map ? map.dy : 0);
    }
    const ordered = docs.slice().sort((a, b) => {
      const diff = (offsets.get(a) || 0) - (offsets.get(b) || 0);
      return diff !== 0 ? diff : docs.indexOf(a) - docs.indexOf(b);
    });

    // Highlights inside a frame must follow that frame's own scrolling; its
    // scroll events do not reach the top window.
    for (const doc of ordered) {
      if (doc === document || fieldScrollDocs.has(doc)) continue;
      try {
        doc.addEventListener('scroll', () => scheduleFieldHighlights(), true);
        fieldScrollDocs.add(doc);
      } catch (e) {
        // Ignore.
      }
    }

    for (const doc of ordered) {
      try {
        collectBlocks(doc, blocks);
      } catch (e) {
        // A frame that vanished mid-walk is simply skipped.
      }
    }

    // Only blocks that contain non-ASCII text need a normalised copy (and the
    // offset map back to the real text), so ASCII-only pages pay nothing. The
    // copy is always built: besides diacritics it also drops invisible
    // characters (soft hyphen, zero-width controls) that no one types.
    for (const block of blocks) block.norm = normalizeBlockText(block.text);

    index = { blocks, docs: ordered };
  }

  // "parez" should find "pařez": compare a canonical form with the combining
  // marks stripped. Offsets are translated back through the per-block map so
  // highlights and the result snippets still quote the real page text.
  function stripDiacritics(value) {
    try {
      return value.normalize('NFD').replace(MARKS_RE, '');
    } catch (e) {
      return value;
    }
  }

  // Accented characters repeat a lot in real text; normalising each distinct
  // code unit once keeps a full index build cheap.
  const NORMALIZE_CACHE = new Map();

  function baseChars(code) {
    let base = NORMALIZE_CACHE.get(code);
    if (base === undefined) {
      base = stripDiacritics(String.fromCharCode(code));
      NORMALIZE_CACHE.set(code, base);
    }
    return base;
  }

  function normalizeBlockText(text) {
    if (!NON_ASCII_RE.test(text)) return null;
    const parts = [];
    const starts = [];
    const ends = [];
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      // Soft hyphens and zero-width controls are not part of the visible word;
      // browsers match across them. Absorb them into the previous character so
      // a highlight still covers them.
      if (code === 0x00AD || (code >= 0x200B && code <= 0x200F) ||
          code === 0x2060 || code === 0xFEFF) {
        if (ends.length) ends[ends.length - 1] = i + 1;
        continue;
      }
      if (code < 128) {
        parts.push(text.charAt(i));
        starts.push(i);
        ends.push(i + 1);
        continue;
      }
      const base = settings.ignoreDiacritics ? baseChars(code) : text.charAt(i);
      if (!base) {
        // A standalone combining mark belongs to the character before it.
        if (ends.length) ends[ends.length - 1] = i + 1;
        continue;
      }
      for (let k = 0; k < base.length; k++) {
        parts.push(base.charAt(k));
        starts.push(i);
        ends.push(i + 1);
      }
    }
    const normText = parts.join('');
    // Signs that do not decompose and carry no invisible characters (dashes,
    // quotes, currency, emoji) leave the text untouched; such blocks need no
    // map at all.
    if (normText === text) return null;
    return { text: normText, starts, ends };
  }

  function searchedText(block) {
    return block.norm ? block.norm.text : block.text;
  }

  function originalRange(block, start, end) {
    const norm = block.norm;
    if (!norm) return { start, end };
    const mappedStart = start < norm.starts.length ? norm.starts[start] : block.text.length;
    const mappedEnd = end > 0
      ? norm.ends[Math.min(end, norm.ends.length) - 1]
      : mappedStart;
    return { start: mappedStart, end: Math.max(mappedStart, mappedEnd) };
  }

  function locateInBlock(block, offset) {
    const nodes = block.nodes;
    let low = 0;
    let high = nodes.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const entry = nodes[mid];
      const start = entry.start;
      const end = start + entry.len;
      if (offset < start) {
        high = mid - 1;
      } else if (offset > end) {
        low = mid + 1;
      } else {
        if (!entry.node.isConnected) return null;
        return { node: entry.node, offset: clamp(offset - start, 0, entry.len) };
      }
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Searching                                                          */
  /* ------------------------------------------------------------------ */

  function compileQuery(text) {
    let source = settings.regex ? text : escapeRegExp(text);
    let flags = 'g' + (settings.caseSensitive ? '' : 'i');
    let unicode = false;

    if (!settings.regex && settings.wholeWord) {
      source = '(?<![\\p{L}\\p{N}_])(?:' + source + ')(?![\\p{L}\\p{N}_])';
      unicode = true;
    }
    if (settings.regex && /\\[pP]\{/.test(text)) unicode = true;
    if (unicode) flags += 'u';

    return new RegExp(source, flags);
  }

  // True when the match limit cut the list short, i.e. another match exists.
  function hasMoreMatches(regex, block, blockIndex) {
    try {
      if (regex.exec(searchedText(block)) !== null) return true;
    } catch (e) {
      return true;
    }
    const blocks = (index && index.blocks) || [];
    for (let i = blockIndex + 1; i < blocks.length; i++) {
      const next = blocks[i];
      const nextText = searchedText(next);
      if (!nextText) continue;
      regex.lastIndex = 0;
      try {
        if (regex.exec(nextText) !== null) return true;
      } catch (e) {
        return true;
      }
    }
    return false;
  }

  function runSearch(text, options) {
    const opts = options || {};
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = 0;
    }

    query = text;
    matcherError = '';
    truncatedResults = false;

    // PDF viewers either hide the text (browser plugin) or expose only the
    // pages they have rendered (PDF.js), so any result list would be a lie.
    if (isPdfContext()) {
      results = [];
      activeIndex = -1;
      updateAfterSearch({ resetScroll: true });
      return;
    }

    if (!query || !query.trim()) {
      results = [];
      activeIndex = -1;
      updateAfterSearch({ resetScroll: true });
      return;
    }

    let regex;
    try {
      // Optional: ignore spaces the user pasted around the phrase. Spaces
      // inside the phrase are always kept.
      let searchText = query;
      if (settings.trimWhitespace) searchText = searchText.trim();
      let pattern = settings.ignoreDiacritics ? stripDiacritics(searchText) : searchText;
      pattern = pattern.replace(INVISIBLE_CHARS_RE, '');
      regex = compileQuery(pattern);
    } catch (e) {
      matcherError = t('invalidRegex');
      results = [];
      activeIndex = -1;
      updateAfterSearch({ resetScroll: true });
      return;
    }

    if (indexDirty || !index) buildIndex();

    const context = clamp(Number(settings.contextChars) || 0, 0, 500);
    const limit = clamp(Number(settings.maxMatches) || DEFAULTS.maxMatches, 100, HARD_LIMIT);
    const found = [];
    let truncated = false;
    let stale = false;

    outer:
    for (let blockIndex = 0; blockIndex < index.blocks.length; blockIndex++) {
      const block = index.blocks[blockIndex];
      const sourceText = searchedText(block);
      if (!sourceText) continue;

      regex.lastIndex = 0;
      let match;
      while ((match = regex.exec(sourceText)) !== null) {
        const raw = match[0];
        if (!raw.length) {
          regex.lastIndex = match.index + 1;
          if (regex.lastIndex > sourceText.length) break;
          continue;
        }

        // The match runs over the normalised text; map it back so the range,
        // the snippet and the context quote the characters on the page.
        const mapped = originalRange(block, match.index, match.index + raw.length);
        const start = mapped.start;
        const end = mapped.end;

        // Form controls have a value, not text nodes: list the match and let
        // the activation focus/select inside the field.
        if (block.control) {
          const beforeRawControl = block.text.slice(Math.max(0, start - context), start);
          const afterRawControl = block.text.slice(end, Math.min(block.text.length, end + context));
          const controlEl = block.control;
          const controlTag = controlEl.tagName ? controlEl.tagName.toLowerCase() : 'input';
          found.push({
            block,
            range: null,
            control: controlEl,
            valueStart: start,
            valueEnd: end,
            start,
            end,
            text: displayText(block.text.slice(start, end)),
            before: displayText(beforeRawControl).trim(),
            after: displayText(afterRawControl).trim(),
            beforeSpace: start > 0 && /\s/.test(block.text.charAt(start - 1)),
            afterSpace: end < block.text.length && /\s/.test(block.text.charAt(end)),
            beforeCut: start - context > 0,
            afterCut: end + context < block.text.length,
            tag: block.option ? 'option' : controlTag,
            number: found.length + 1
          });
          if (found.length >= limit) {
            truncated = hasMoreMatches(regex, block, blockIndex);
            break outer;
          }
          continue;
        }

        const startPos = locateInBlock(block, start);
        const endPos = locateInBlock(block, end);
        if (!startPos || !endPos) {
          stale = true;
          break;
        }

        let range = null;
        try {
          const rangeDoc = block.doc || document;
          range = rangeDoc.createRange();
          range.setStart(startPos.node, startPos.offset);
          range.setEnd(endPos.node, endPos.offset);
        } catch (e) {
          range = null;
          stale = true;
        }

        const beforeRaw = block.text.slice(Math.max(0, start - context), start);
        const afterRaw = block.text.slice(end, Math.min(block.text.length, end + context));
        const blockEl = block.el;
        const tag = blockEl && blockEl.tagName ? blockEl.tagName.toLowerCase() : 'text';

        found.push({
          block,
          range,
          start,
          end,
          text: displayText(block.text.slice(start, end)),
          before: displayText(beforeRaw).trim(),
          after: displayText(afterRaw).trim(),
          beforeSpace: start > 0 && /\s/.test(block.text.charAt(start - 1)),
          afterSpace: end < block.text.length && /\s/.test(block.text.charAt(end)),
          beforeCut: start - context > 0,
          afterCut: end + context < block.text.length,
          tag,
          number: found.length + 1
        });

        if (found.length >= limit) {
          truncated = hasMoreMatches(regex, block, blockIndex);
          break outer;
        }
      }
    }

    if (stale) indexDirty = true;

    results = found;
    truncatedResults = truncated;

    if (opts.keepActive && activeIndex >= 0 && results.length) {
      activeIndex = Math.min(activeIndex, results.length - 1);
    } else {
      activeIndex = -1;
    }

    updateAfterSearch({ resetScroll: !opts.keepScroll && !opts.keepActive });

    // While typing, put the first match on screen right away. Without this the
    // user has to press Enter just to find out where the page matches are.
    if (opts.reveal && settings.scrollOnType && results.length) {
      const first = results[0];
      if (first && first.control) scrollControlIntoView(first);
      else if (first && first.range) scrollRangeIntoView(first.range);
    }
  }

  function updateAfterSearch(options) {
    if (!els) return;
    cancelHoverScroll();
    const opts = options || {};
    if (opts.resetScroll) els.results.scrollTop = 0;

    els.spacer.style.height = (results.length * ROW_HEIGHT) + 'px';
    renderRows();
    refreshAllHighlight();
    scheduleFieldHighlights();
    refreshActiveHighlight();
    hoveredIndex = -1;
    refreshHoverHighlight();
    clearOverlay();
    updateCount();
    updateEmptyState();
    updateButtons();
    els.field.classList.toggle('invalid', !!matcherError);
    if (matcherError) {
      els.query.setAttribute('aria-invalid', 'true');
    } else {
      els.query.removeAttribute('aria-invalid');
    }
    scheduleMinimap(true);
  }

  function updateCount() {
    if (!els) return;
    const total = results.length;
    const suffix = truncatedResults ? '+' : '';

    if (matcherError) {
      els.count.textContent = '!';
      els.count.title = matcherError;
      return;
    }
    if (!total) {
      els.count.textContent = '';
      els.count.title = '';
      return;
    }
    if (activeIndex >= 0) {
      els.count.textContent = (activeIndex + 1) + '/' + total + suffix;
      els.count.title = t('countPosition', [String(activeIndex + 1), String(total)]) +
        (truncatedResults ? t('countLimit') : '');
    } else {
      els.count.textContent = String(total) + suffix;
      els.count.title = t('countTotal', [String(total)]) +
        (truncatedResults ? t('countLimit') : '');
    }
  }

  function updateEmptyState() {
    if (!els) return;
    if (isPdfContext()) {
      els.empty.hidden = false;
      els.empty.classList.remove('error');
      els.emptyTitle.textContent = t('pdfTitle');
      els.emptyHint.textContent = t('pdfHint');
      return;
    }
    if (matcherError) {
      els.empty.hidden = false;
      els.empty.classList.add('error');
      els.emptyTitle.textContent = t('invalidRegex');
      els.emptyHint.textContent = t('invalidRegexHint');
      return;
    }
    els.empty.classList.remove('error');
    if (results.length) {
      els.empty.hidden = true;
      return;
    }
    els.empty.hidden = false;
    if (!query || !query.trim()) {
      els.emptyTitle.textContent = t('emptyTitle');
      els.emptyHint.textContent = t('emptyHint');
    } else {
      els.emptyTitle.textContent = t('noResults');
      const shown = query.length > 60 ? query.slice(0, 60) + '…' : query;
      let hint = t('noResultsHint', [shown]);
      if (pdfDocsSkipped) hint += ' ' + t('pdfSkippedHint');
      els.emptyHint.textContent = hint;
    }
  }

  function updateButtons() {
    if (!els) return;
    const disabled = results.length === 0;
    els.prev.disabled = disabled;
    els.next.disabled = disabled;
  }

  /* ------------------------------------------------------------------ */
  /* Results list                                                       */
  /* ------------------------------------------------------------------ */

  function makeRow(position) {
    const result = results[position];
    const row = document.createElement('div');
    row.className = 'row' + (position === activeIndex ? ' active' : '');
    row.dataset.i = String(position);
    row.id = HOST_ID + '-row-' + position;
    row.style.top = (position * ROW_HEIGHT) + 'px';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', position === activeIndex ? 'true' : 'false');

    const number = document.createElement('span');
    number.className = 'num';
    number.textContent = String(position + 1);

    const snippet = document.createElement('span');
    snippet.className = 'snippet';

    if (settings.showContext && result.before) {
      const pre = document.createElement('span');
      pre.className = 'pre';
      const preText = document.createElement('span');
      preText.className = 'pre-text';
      preText.textContent = (result.beforeCut ? '…' : '') + result.before +
        (result.beforeSpace ? ' ' : '');
      pre.appendChild(preText);
      snippet.appendChild(pre);
    }

    const mark = document.createElement('span');
    mark.className = 'm';
    mark.textContent = result.text;
    snippet.appendChild(mark);

    if (settings.showContext && result.after) {
      const post = document.createElement('span');
      post.className = 'post';
      post.textContent = (result.afterSpace ? ' ' : '') + result.after +
        (result.afterCut ? '…' : '');
      snippet.appendChild(post);
    }

    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = result.tag === 'body' ? t('tagText') : result.tag;

    row.append(number, snippet, tag);
    row.title = displayText(
      (result.before || '') +
      (result.beforeSpace ? ' ' : '') +
      result.text +
      (result.afterSpace ? ' ' : '') +
      (result.after || '')
    ).slice(0, 400);

    return row;
  }

  function renderRows() {
    if (!els || !isOpen) return;
    const scroller = els.results;
    const total = results.length;
    const scrollTop = scroller.scrollTop;
    const viewHeight = scroller.clientHeight || 240;

    const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - ROW_BUFFER);
    const end = Math.min(total, Math.ceil((scrollTop + viewHeight) / ROW_HEIGHT) + ROW_BUFFER);

    const fragment = document.createDocumentFragment();
    for (let i = start; i < end; i++) fragment.appendChild(makeRow(i));
    els.spacer.replaceChildren(fragment);
  }

  function ensureRowVisible(position) {
    if (!els || position < 0) return;
    const scroller = els.results;
    const rowTop = position * ROW_HEIGHT;
    const rowBottom = rowTop + ROW_HEIGHT;
    const viewTop = scroller.scrollTop;
    const viewBottom = viewTop + scroller.clientHeight;
    if (rowTop < viewTop) {
      scroller.scrollTop = Math.max(0, rowTop - ROW_HEIGHT);
    } else if (rowBottom > viewBottom) {
      scroller.scrollTop = rowBottom - scroller.clientHeight + ROW_HEIGHT;
    }
  }

  function updateActiveRows() {
    if (!els) return;
    for (const row of els.spacer.children) {
      const isActive = Number(row.dataset.i) === activeIndex;
      row.classList.toggle('active', isActive);
      row.setAttribute('aria-selected', isActive ? 'true' : 'false');
    }
    try {
      if (activeIndex >= 0) {
        els.results.setAttribute('aria-activedescendant', HOST_ID + '-row-' + activeIndex);
      } else {
        els.results.removeAttribute('aria-activedescendant');
      }
    } catch (e) {
      // Ignore.
    }
  }

  function step(delta) {
    if (!results.length) {
      if (query && query.trim() && !matcherError) runSearch(query);
      return;
    }
    if (activeIndex < 0) {
      activate(delta < 0 ? results.length - 1 : 0);
    } else {
      activate(activeIndex + delta);
    }
  }

  function activate(position, options) {
    if (!results.length) return;
    cancelHoverScroll();
    const opts = options || {};
    const total = results.length;
    let next = position % total;
    if (next < 0) next += total;

    activeIndex = next;
    const result = results[next];

    refreshActiveHighlight();
    scheduleMinimap(false);
    updateCount();
    ensureRowVisible(next);
    renderRows();
    updateActiveRows();

    if (opts.scroll === false) return;

    if (result.control) {
      // A field match is shown by focusing the field and selecting the text;
      // there is no range to flash.
      navToken++;
      fieldNavControl = result.control;
      fieldNavEdited = false;
      scrollControlIntoView(result, { focus: true });
      return;
    }

    clearFocusedControl();
    fieldNavControl = null;
    fieldNavEdited = false;

    const token = ++navToken;
    scrollRangeIntoView(result.range);
    if (opts.flash === false) return;

    const reducedMotion = (() => {
      try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
    })();

    if (reducedMotion) {
      flashRange(result.range);
    } else {
      setTimeout(() => {
        if (!isOpen || token !== navToken) return;
        flashRange(result.range);
      }, 320);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Page highlighting                                                  */
  /* ------------------------------------------------------------------ */

  function highlightRegistry(doc) {
    try {
      const win = doc && doc.defaultView;
      if (win && win.CSS && win.CSS.highlights) return win.CSS.highlights;
    } catch (e) {
      // Ignore.
    }
    return null;
  }

  function deleteHighlight(name) {
    // Keep the registry itself, not just the document: a frame that was removed
    // from the page loses defaultView, yet its highlights must still be cleared.
    const registries = new Set();
    for (const doc of currentDocs()) {
      const registry = highlightRegistry(doc);
      if (registry) registries.add(registry);
    }
    for (const registry of highlightDocs.values()) registries.add(registry);
    for (const registry of registries) {
      try { registry.delete(name); } catch (e) { /* ignore */ }
    }
  }

  function setHighlight(doc, name, ranges, priority) {
    const registry = highlightRegistry(doc);
    const win = doc && doc.defaultView;
    if (!registry || !win || typeof win.Highlight !== 'function') return;
    highlightDocs.set(doc, registry);
    try {
      if (!ranges || !ranges.length) {
        registry.delete(name);
        return;
      }
      const highlight = new win.Highlight();
      for (const range of ranges) highlight.add(range);
      try { highlight.priority = priority; } catch (e) {}
      registry.set(name, highlight);
    } catch (e) {
      // Ignore.
    }
  }

  function refreshAllHighlight() {
    if (!supportsHighlights) return;
    deleteHighlight(HIGHLIGHT_ALL);
    if (!isOpen || !settings.highlightAll || !results.length) return;

    const byDoc = new Map();
    for (const result of results) {
      if (!rangeConnected(result.range)) continue;
      const doc = (result.block && result.block.doc) || document;
      let list = byDoc.get(doc);
      if (!list) {
        list = [];
        byDoc.set(doc, list);
      }
      list.push(result.range);
    }
    for (const [doc, ranges] of byDoc) setHighlight(doc, HIGHLIGHT_ALL, ranges, 1);
  }

  function refreshActiveHighlight() {
    if (!supportsHighlights) return;
    deleteHighlight(HIGHLIGHT_ACTIVE);
    const result = activeIndex >= 0 ? results[activeIndex] : null;
    if (!result || !rangeConnected(result.range)) return;
    setHighlight((result.block && result.block.doc) || document,
      HIGHLIGHT_ACTIVE, [result.range], 10);
  }

  function refreshHoverHighlight() {
    if (!supportsHighlights) return;
    deleteHighlight(HIGHLIGHT_HOVER);
    const result = hoveredIndex >= 0 ? results[hoveredIndex] : null;
    if (!result || !rangeConnected(result.range)) return;
    setHighlight((result.block && result.block.doc) || document,
      HIGHLIGHT_HOVER, [result.range], 100);
  }

  function clearPageHighlights() {
    if (!supportsHighlights) return;
    deleteHighlight(HIGHLIGHT_ALL);
    deleteHighlight(HIGHLIGHT_ACTIVE);
    deleteHighlight(HIGHLIGHT_HOVER);
    highlightDocs.clear();
  }

  function ensureOverlay() {
    if (overlayHost) return;
    overlayHost = document.createElement('div');
    overlayHost.id = OVERLAY_ID;
    overlayHost.style.position = 'fixed';
    overlayHost.style.top = '0';
    overlayHost.style.left = '0';
    overlayHost.style.right = '0';
    overlayHost.style.bottom = '0';
    overlayHost.style.zIndex = '2147483646';
    overlayHost.style.pointerEvents = 'none';
    overlayHost.style.background = 'transparent';
    overlayHost.style.border = '0';
    overlayHost.style.margin = '0';
    overlayHost.style.padding = '0';
    overlayHost.style.display = 'block';
    overlayHost.style.overflow = 'visible';
    panelParent().appendChild(overlayHost);
    overlayRoot = overlayHost.attachShadow({ mode: 'open' });
    addSheet(overlayRoot, OVERLAY_CSS);
    // Two layers: field highlights survive hover/flash redraws, the transient
    // layer holds the hover boxes and rings.
    overlayFields = document.createElement('div');
    overlayTransient = document.createElement('div');
    overlayRoot.append(overlayFields, overlayTransient);
  }

  function clearOverlay() {
    if (overlayTransient) overlayTransient.replaceChildren();
  }

  function addRangeBoxes(range, className) {
    if (!overlayRoot || !rangeConnected(range)) return;
    let rects;
    try {
      rects = range.getClientRects();
    } catch (e) {
      return;
    }
    const doc = nodeDocument(range.startContainer);
    for (const rect of rects) {
      if (rect.width < 0.5 || rect.height < 0.5) continue;
      const mapped = topRect(doc, rect);
      if (!mapped) continue;
      if (mapped.top + mapped.height < 0 || mapped.top > window.innerHeight ||
          mapped.left + mapped.width < 0 || mapped.left > window.innerWidth) {
        continue;
      }
      const box = document.createElement('div');
      box.className = 'box ' + className;
      box.style.left = mapped.left + 'px';
      box.style.top = mapped.top + 'px';
      box.style.width = mapped.width + 'px';
      box.style.height = mapped.height + 'px';
      (overlayTransient || overlayRoot).appendChild(box);
    }
  }

  function fieldMirror(doc) {
    let entry = fieldMirrors.get(doc);
    if (entry && entry.mirror.isConnected) return entry.mirror;
    const root = doc.body || doc.documentElement;
    if (!root) return null;

    // The mirror lives in a shadow root so page CSS cannot distort the text
    // metrics used to place the highlight boxes.
    const hostEl = doc.createElement('div');
    hostEl.setAttribute('data-findall-mirror', '');
    hostEl.style.cssText = 'position:absolute;left:-100000px;top:0;visibility:hidden;' +
      'pointer-events:none;margin:0;border:0;padding:0;';
    root.appendChild(hostEl);
    const shadow = hostEl.attachShadow({ mode: 'open' });
    const style = doc.createElement('style');
    style.textContent = '.mirror{margin:0;border:0;padding:0;box-sizing:content-box;' +
      'overflow:visible;position:static;}';
    const mirror = doc.createElement('div');
    mirror.className = 'mirror';
    shadow.append(style, mirror);
    fieldMirrors.set(doc, { host: hostEl, mirror });
    return mirror;
  }

  function removeFieldMirrors() {
    for (const entry of fieldMirrors.values()) {
      try { entry.host.remove(); } catch (e) { /* ignore */ }
    }
    fieldMirrors.clear();
  }

  function scheduleFieldHighlights() {
    if (fieldHighlightScheduled) return;
    // A microtask coalesces the calls made in one task (search + layout) and,
    // unlike a timer, is not throttled in background tabs or headless runs.
    fieldHighlightScheduled = true;
    Promise.resolve().then(() => {
      fieldHighlightScheduled = false;
      refreshFieldHighlights();
    });
  }

  function refreshFieldHighlights() {
    if (!isOpen || !settings.highlightAll || !results.length) {
      if (overlayFields) overlayFields.replaceChildren();
      return;
    }
    let hasControls = false;
    for (const result of results) {
      if (result.control && result.control.tagName !== 'SELECT') {
        hasControls = true;
        break;
      }
    }
    if (!hasControls) {
      if (overlayFields) overlayFields.replaceChildren();
      return;
    }
    ensureOverlay();
    if (!overlayFields) return;
    overlayFields.replaceChildren();

    const groups = new Map();
    for (const result of results) {
      const control = result.control;
      // A select's option text cannot be measured as a line of text.
      if (!control || control.tagName === 'SELECT') continue;
      let list = groups.get(control);
      if (!list) {
        list = [];
        groups.set(control, list);
      }
      list.push(result);
    }
    for (const [control, list] of groups) {
      try { renderControlHighlights(control, list); } catch (e) { /* ignore */ }
    }
  }

  function renderControlHighlights(control, list) {
    if (!control.isConnected || !control.value) return;
    const doc = control.ownerDocument || document;
    const win = doc.defaultView;
    if (!win) return;

    let style;
    try { style = win.getComputedStyle(control); } catch (e) { return; }
    if (!style || style.display === 'none' || style.visibility === 'hidden') return;

    const rect = control.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return;
    if (rect.bottom < 0 || rect.top > win.innerHeight ||
        rect.right < 0 || rect.left > win.innerWidth) return;

    const mirror = fieldMirror(doc);
    if (!mirror) return;

    const num = (value) => parseFloat(value) || 0;
    const borderLeft = num(style.borderLeftWidth);
    const borderTop = num(style.borderTopWidth);
    const borderRight = num(style.borderRightWidth);
    const borderBottom = num(style.borderBottomWidth);
    const padLeft = num(style.paddingLeft);
    const padTop = num(style.paddingTop);
    const padRight = num(style.paddingRight);
    const padBottom = num(style.paddingBottom);
    const contentWidth = Math.max(0, control.clientWidth - padLeft - padRight);
    const contentHeight = Math.max(0, control.clientHeight - padTop - padBottom);
    if (contentWidth < 1 || contentHeight < 1) return;

    const textarea = control.tagName === 'TEXTAREA';
    const set = (prop, value) => {
      try { if (value !== undefined && value !== null && value !== '') mirror.style[prop] = value; } catch (e) {}
    };
    set('fontFamily', style.fontFamily);
    set('fontSize', style.fontSize);
    set('fontWeight', style.fontWeight);
    set('fontStyle', style.fontStyle);
    set('fontVariant', style.fontVariant);
    set('lineHeight', style.lineHeight);
    set('letterSpacing', style.letterSpacing);
    set('wordSpacing', style.wordSpacing);
    set('textTransform', style.textTransform);
    set('direction', style.direction);
    set('textAlign', style.textAlign);
    set('textIndent', style.textIndent);
    set('tabSize', style.tabSize);
    if (textarea) {
      set('whiteSpace', style.whiteSpace || 'pre-wrap');
      set('overflowWrap', style.overflowWrap);
      set('wordBreak', style.wordBreak);
    } else {
      set('whiteSpace', 'pre');
    }
    mirror.style.width = contentWidth + 'px';

    const value = String(control.value);
    const sorted = list.slice().sort((a, b) => a.valueStart - b.valueStart);
    const spans = [];
    mirror.textContent = '';
    let cursor = 0;
    for (const item of sorted) {
      const start = Math.max(cursor, Math.min(item.valueStart, value.length));
      const end = Math.max(start, Math.min(item.valueEnd, value.length));
      if (start > cursor) mirror.appendChild(doc.createTextNode(value.slice(cursor, start)));
      const span = doc.createElement('span');
      span.textContent = value.slice(start, end) || '\u200b';
      mirror.appendChild(span);
      spans.push(span);
      cursor = end;
    }

    const mirrorRect = mirror.getBoundingClientRect();
    const contentLeft = rect.left + borderLeft + padLeft - (control.scrollLeft || 0);
    const contentTop = rect.top + borderTop + padTop - (control.scrollTop || 0);
    const clipLeft = rect.left + borderLeft;
    const clipTop = rect.top + borderTop;
    const clipRight = rect.right - borderRight;
    const clipBottom = rect.bottom - borderBottom;

    for (const span of spans) {
      let rects;
      try { rects = span.getClientRects(); } catch (e) { continue; }
      for (const r of rects) {
        if (r.width < 0.5 || r.height < 0.5) continue;
        let left = contentLeft + (r.left - mirrorRect.left);
        let top = textarea
          ? contentTop + (r.top - mirrorRect.top)
          : contentTop + Math.max(0, (contentHeight - r.height) / 2);
        let width = r.width;
        let height = textarea ? r.height : Math.min(r.height, contentHeight);
        if (height < 1) continue;

        const cl = Math.max(left, clipLeft);
        const ct = Math.max(top, clipTop);
        const cr = Math.min(left + width, clipRight);
        const cb = Math.min(top + height, clipBottom);
        if (cr - cl < 1 || cb - ct < 1) continue;

        const mapped = topRect(doc, {
          left: cl, top: ct, width: cr - cl, height: cb - ct, right: cr, bottom: cb
        });
        if (!mapped) continue;
        if (mapped.top + mapped.height < 0 || mapped.top > window.innerHeight ||
            mapped.left + mapped.width < 0 || mapped.left > window.innerWidth) {
          continue;
        }
        const box = document.createElement('div');
        box.className = 'box match';
        box.style.left = mapped.left + 'px';
        box.style.top = mapped.top + 'px';
        box.style.width = mapped.width + 'px';
        box.style.height = mapped.height + 'px';
        if (overlayFields) overlayFields.appendChild(box);
      }
    }
  }

  function drawHover(position) {
    ensureOverlay();
    const result = results[position];
    if (!result) {
      clearOverlay();
      return;
    }

    clearOverlay();
    addRangeBoxes(result.range, 'hover');

    try {
      const blockEl = result.block && result.block.el;
      const blockDoc = (result.block && result.block.doc) || document;
      if (blockEl && blockEl.isConnected && blockEl !== blockDoc.body) {
        const rect = topRect(blockDoc, blockEl.getBoundingClientRect());
        if (rect && rect.width > 0 && rect.height > 0 &&
            rect.height < window.innerHeight * 0.8 && rect.width < window.innerWidth * 0.99) {
          const ring = document.createElement('div');
          ring.className = 'ring hover';
          ring.style.left = (rect.left - 2) + 'px';
          ring.style.top = (rect.top - 2) + 'px';
          ring.style.width = (rect.width + 4) + 'px';
          ring.style.height = (rect.height + 4) + 'px';
          (overlayTransient || overlayRoot).appendChild(ring);
        }
      }
    } catch (e) {
      // Ignore.
    }
  }

  function flashRange(range) {
    if (!rangeConnected(range)) return;
    ensureOverlay();
    clearOverlay();
    addRangeBoxes(range, 'flash');
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flashTimer = 0;
      if (!isOpen) return;
      if (hoveredIndex >= 0) drawHover(hoveredIndex);
      else clearOverlay();
    }, 950);
  }

  function cancelHoverScroll() {
    if (hoverScrollTimer) {
      clearTimeout(hoverScrollTimer);
      hoverScrollTimer = 0;
    }
    hoverScrollToken++;
  }

  function isRangeVisible(range) {
    if (!rangeConnected(range)) return true;
    let rects;
    try {
      rects = range.getClientRects();
    } catch (e) {
      return true;
    }

    const doc = nodeDocument(range.startContainer);
    const boxes = [];
    for (const rect of rects) {
      if (rect.width < 0.5 && rect.height < 0.5) continue;
      const mapped = topRect(doc, rect);
      if (!mapped) return false;
      boxes.push({
        left: mapped.left,
        right: mapped.left + mapped.width,
        top: mapped.top,
        bottom: mapped.top + mapped.height
      });
    }
    if (!boxes.length) return true;

    const vp = visibleViewport();
    const inset = 4;
    for (const rect of boxes) {
      if (rect.left < vp.left + inset || rect.right > vp.right - inset ||
          rect.top < vp.top + inset || rect.bottom > vp.bottom - inset) {
        return false;
      }
    }

    // Inside a frame the viewport test already accounts for the frame's own
    // clipping, so the scrollable-ancestor walk below only runs for the page.
    if (doc !== document) {
      return !isUnderPanel(boxes);
    }

    if (isUnderPanel(boxes)) return false;

    // A match can be inside the viewport but still clipped by a scrollable box.
    let union;
    try {
      union = range.getBoundingClientRect();
    } catch (e) {
      return true;
    }
    let element = range.startContainer.nodeType === 1
      ? range.startContainer
      : range.startContainer.parentElement;
    let guard = 0;
    while (element && element !== document.documentElement && guard++ < 80) {
      let style;
      try { style = getComputedStyle(element); } catch (e) { style = null; }
      if (style && /(auto|scroll)/.test(style.overflowY) &&
          element.scrollHeight > element.clientHeight + 2) {
        const er = element.getBoundingClientRect();
        if (union.top < er.top + inset || union.bottom > er.bottom - inset) {
          return false;
        }
      }
      element = element.parentElement;
    }
    return true;
  }

  function clearFocusedControl() {
    if (focusedControl && focusedControl.isConnected) {
      try { focusedControl.removeAttribute('data-findall-match'); } catch (e) { /* ignore */ }
    }
    focusedControl = null;
  }

  // A form-control match has no DOM range; visibility and scrolling work on the
  // control's own box instead.
  function controlBox(result) {
    const el = result && result.control;
    if (!el || !el.isConnected) return null;
    const doc = (result.block && result.block.doc) || document;
    let rect;
    try { rect = topRect(doc, el.getBoundingClientRect()); } catch (e) { return null; }
    if (!rect || rect.width < 1 || rect.height < 1) return null;
    return rect;
  }

  function isControlVisible(result) {
    const rect = controlBox(result);
    if (!rect) return true;
    const vp = visibleViewport();
    const inset = 4;
    if (rect.top < vp.top + inset || rect.top + rect.height > vp.bottom - inset ||
        rect.left < vp.left + inset || rect.left + rect.width > vp.right - inset) {
      return false;
    }
    return !isUnderPanel([{
      left: rect.left,
      right: rect.left + rect.width,
      top: rect.top,
      bottom: rect.top + rect.height
    }]);
  }

  function scrollControlIntoView(result, options) {
    const el = result && result.control;
    if (!el || !el.isConnected) return;
    const opts = options || {};

    if (opts.focus) {
      // A selection is only painted while the control has the focus, so the
      // text highlight requires focusing it. The selection is coloured by
      // page.css through the attribute.
      clearFocusedControl();
      try { el.setAttribute('data-findall-match', ''); } catch (e) { /* ignore */ }
      focusedControl = el;
      try { el.focus({ preventScroll: true }); } catch (e) {
        try { el.focus(); } catch (e2) { /* ignore */ }
      }
      if (el.tagName !== 'SELECT' && typeof el.setSelectionRange === 'function') {
        try { el.setSelectionRange(result.valueStart, result.valueEnd); } catch (e) { /* ignore */ }
      }
      if (result.option && result.option.scrollIntoView) {
        try { result.option.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
      }
    }

    try {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    } catch (e) {
      try { el.scrollIntoView(); } catch (e2) { /* ignore */ }
    }
    scheduleFieldHighlights();
    const rect = controlBox(result);
    if (!rect) return;
    const vp = visibleViewport();
    const panel = panelViewportRect();
    if (!panel) return;
    const overlaps = rect.left < panel.right && rect.left + rect.width > panel.left &&
      rect.top < panel.bottom + 8 && rect.top + rect.height > panel.top - 8;
    if (!overlaps) return;
    const roomAbove = panel.top - vp.top;
    const roomBelow = vp.bottom - panel.bottom;
    const delta = roomAbove >= roomBelow
      ? rect.top - (panel.top - rect.height - 16)
      : rect.top + rect.height - (panel.bottom + 16);
    if (!delta) return;
    try {
      window.scrollBy({ top: delta, behavior: 'instant' });
    } catch (e) {
      window.scrollBy(0, delta);
    }
  }

  function scheduleHoverScroll(position) {
    cancelHoverScroll();
    if (!settings.scrollOnHover) return;

    const rawDelay = Number(settings.hoverScrollDelay);
    const delay = Number.isFinite(rawDelay) ? clamp(rawDelay, 0, 2000) : DEFAULTS.hoverScrollDelay;
    const token = hoverScrollToken;
    hoverScrollTimer = setTimeout(() => {
      hoverScrollTimer = 0;
      if (!isOpen || token !== hoverScrollToken || hoveredIndex !== position) return;
      const result = results[position];
      if (!result) return;
      if (result.control) {
        if (isControlVisible(result)) return;
        scrollControlIntoView(result);
        return;
      }
      if (!rangeConnected(result.range)) return;
      if (isRangeVisible(result.range)) return;
      scrollRangeIntoView(result.range);
    }, delay);
  }

  function setHovered(position) {
    if (hoveredIndex === position) {
      if (position < 0) cancelHoverScroll();
      return;
    }
    cancelHoverScroll();
    hoveredIndex = position;
    refreshHoverHighlight();
    scheduleMinimap(false);
    if (position >= 0) {
      drawHover(position);
      scheduleHoverScroll(position);
    } else {
      clearOverlay();
    }
  }

  function scrollRangeIntoView(range) {
    if (!rangeConnected(range)) return;

    let smooth = true;
    try { smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    // "instant" (not "auto") is what actually skips the animation: "auto" means
    // "follow the CSS scroll-behavior", and a page can set smooth globally.
    const smoothMode = settings.smoothScroll === 'always' || settings.smoothScroll === 'never'
      ? settings.smoothScroll
      : 'smart';
    const jumpLimit = window.innerHeight * 2;
    const animate = (distance) => smooth && smoothMode !== 'never' &&
      (smoothMode === 'always' || distance <= jumpLimit);

    const doc = nodeDocument(range.startContainer);
    if (doc !== document) {
      // Inside a same-origin frame: scroll that frame, then nudge the top page
      // so the match is not hidden under the panel. The distance that matters
      // is the one in the top window, not inside the (short) frame.
      const node = range.startContainer.nodeType === 1
        ? range.startContainer
        : range.startContainer.parentElement;

      const vp = visibleViewport();
      const center = vp.top + (vp.bottom - vp.top) / 2;
      let before = null;
      try { before = topRect(doc, range.getBoundingClientRect()); } catch (e) { before = null; }
      const distance = before ? Math.abs(before.top + before.height / 2 - center) : Infinity;
      const behavior = animate(distance) ? 'smooth' : 'instant';

      if (node && typeof node.scrollIntoView === 'function') {
        try {
          node.scrollIntoView({ block: 'center', inline: 'nearest', behavior });
        } catch (e) {
          try { node.scrollIntoView(); } catch (e2) { /* ignore */ }
        }
      }

      let after = null;
      try { after = topRect(doc, range.getBoundingClientRect()); } catch (e) { after = null; }
      if (!after) return;
      const overflow = after.top + after.height - vp.bottom;
      const under = vp.top - after.top;
      let delta = 0;

      // A floating panel sits mid-window; make sure the match is not parked
      // behind it.
      const panel = panelViewportRect();
      const overlapsPanel = panel &&
        after.top < panel.bottom + 8 && after.top + after.height > panel.top - 8 &&
        after.left < panel.right && after.left + after.width > panel.left;
      if (overlapsPanel) {
        const roomAbove = panel.top - vp.top;
        const roomBelow = vp.bottom - panel.bottom;
        const targetTop = roomAbove >= roomBelow
          ? panel.top - after.height - 16
          : panel.bottom + 16;
        delta = after.top - targetTop;
      } else if (overflow > 0) {
        delta = overflow + 16;
      } else if (under > 0) {
        delta = -(under + 16);
      }
      if (!delta) return;

      const nudgeBehavior = animate(delta) ? 'smooth' : 'instant';
      try {
        window.scrollBy({ top: delta, behavior: nudgeBehavior });
      } catch (e) {
        window.scrollBy(0, delta);
      }
      return;
    }

    const vp = visibleViewport();
    let rect;
    try {
      rect = range.getBoundingClientRect();
    } catch (e) {
      return;
    }
    if (!rect || (!rect.width && !rect.height)) return;

    // Scroll nested scrollable containers first.
    let element = range.startContainer.nodeType === 1
      ? range.startContainer
      : range.startContainer.parentElement;
    let guard = 0;
    while (element && element !== document.documentElement && guard++ < 80) {
      let style;
      try { style = getComputedStyle(element); } catch (e) { style = null; }
      if (style && /(auto|scroll)/.test(style.overflowY) &&
          element.scrollHeight > element.clientHeight + 2) {
        const er = element.getBoundingClientRect();
        if (rect.top < er.top + 4 || rect.bottom > er.bottom - 4) {
          element.scrollTop += (rect.top + rect.height / 2) - (er.top + er.height / 2);
          try { rect = range.getBoundingClientRect(); } catch (e) { break; }
        }
      }
      element = element.parentElement;
    }

    const centerY = vp.top + (vp.bottom - vp.top) / 2;
    const centerX = vp.left + (vp.right - vp.left) / 2;
    let top = window.scrollY + rect.top + rect.height / 2 - centerY;
    let left = window.scrollX;

    if (rect.left < vp.left + 8 || rect.right > vp.right - 8) {
      left = window.scrollX + rect.left + rect.width / 2 - centerX;
    }

    // Do not centre the match behind a floating panel.
    const panel = panelViewportRect();
    if (panel && rect.left < panel.right && rect.left + rect.width > panel.left) {
      const landingTop = rect.top - (top - window.scrollY);
      if (landingTop + rect.height > panel.top - 8 && landingTop < panel.bottom + 8) {
        const roomAbove = panel.top - vp.top;
        const roomBelow = vp.bottom - panel.bottom;
        const desiredTop = roomAbove >= roomBelow
          ? panel.top - 16 - rect.height
          : panel.bottom + 16;
        top = window.scrollY + rect.top - desiredTop;
      }
    }

    top = Math.max(0, top);
    left = Math.max(0, left);

    // A smooth scroll across many screens takes a second or more, which feels
    // broken on long pages, so only nearby jumps are animated.
    const distance = Math.abs(top - window.scrollY);
    const behavior = animate(distance) ? 'smooth' : 'instant';

    try {
      window.scrollTo({ top, left, behavior });
    } catch (e) {
      window.scrollTo(left, top);
    }
  }

  function panelViewportRect() {
    if (!isOpen || !host) return null;
    try {
      const rect = host.getBoundingClientRect();
      if (!rect || rect.width < 2 || rect.height < 2) return null;
      return rect;
    } catch (e) {
      return null;
    }
  }

  function isUnderPanel(boxes) {
    const panel = panelViewportRect();
    if (!panel) return false;
    for (const box of boxes) {
      const right = box.right !== undefined ? box.right : box.left + box.width;
      const bottom = box.bottom !== undefined ? box.bottom : box.top + box.height;
      if (box.left < panel.right && right > panel.left &&
          box.top < panel.bottom && bottom > panel.top) {
        return true;
      }
    }
    return false;
  }

  function visibleViewport() {
    const viewport = {
      left: 0,
      top: 0,
      right: window.innerWidth,
      bottom: window.innerHeight
    };
    if (!isOpen || !host) return viewport;
    let rect;
    try { rect = host.getBoundingClientRect(); } catch (e) { return viewport; }
    if (!rect) return viewport;

    switch (settings.position) {
      case 'bottom':
        viewport.bottom = Math.min(viewport.bottom, rect.top);
        break;
      case 'top':
        viewport.top = Math.max(viewport.top, rect.bottom);
        break;
      case 'left':
        viewport.left = Math.max(viewport.left, rect.right);
        break;
      case 'right':
        viewport.right = Math.min(viewport.right, rect.left);
        break;
      default:
        break;
    }

    if (viewport.bottom - viewport.top < 120) {
      return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    }
    return viewport;
  }

  /* ------------------------------------------------------------------ */
  /* Document minimap                                                   */
  /* ------------------------------------------------------------------ */

  function minimapDocHeight() {
    return Math.max(1, document.documentElement.scrollHeight || 1);
  }

  function applyMinimapVisibility() {
    if (!els) return;
    const show = !!settings.showMinimap;
    els.minimap.hidden = !show;

    if (!show) {
      stopMinimapSync();
      minimapData = null;
      minimapNeedsRebuild = false;
      cancelMinimapDrag();
      if (minimapTimer) {
        clearTimeout(minimapTimer);
        minimapTimer = 0;
      }
      if (minimapLayoutTimer) {
        clearTimeout(minimapLayoutTimer);
        minimapLayoutTimer = 0;
      }
      return;
    }

    ensureMinimapObserver();
    startMinimapSync();
    scheduleMinimap(true);
  }

  function startMinimapSync() {
    if (minimapSyncTimer) return;
    minimapSyncTimer = setInterval(() => {
      if (!isOpen || !settings.showMinimap || !els || els.minimap.hidden) return;
      updateMinimapViewport();
    }, 120);
  }

  function stopMinimapSync() {
    if (minimapSyncTimer) {
      clearInterval(minimapSyncTimer);
      minimapSyncTimer = 0;
    }
  }

  function ensureMinimapObserver() {
    if (minimapResizeObserver || !els || typeof ResizeObserver !== 'function') return;
    minimapResizeObserver = new ResizeObserver(() => {
      if (!isOpen || !settings.showMinimap) return;
      scheduleMinimap(false);
      scheduleMinimapViewport();
    });
    minimapResizeObserver.observe(els.minimap);
  }

  function scheduleMinimap(rebuild) {
    if (!isOpen || !settings.showMinimap || !els || els.minimap.hidden) return;
    if (rebuild) minimapNeedsRebuild = true;
    if (minimapTimer) return;

    minimapTimer = setTimeout(() => {
      minimapTimer = 0;
      if (!isOpen || !settings.showMinimap || !els || els.minimap.hidden) return;
      if (minimapNeedsRebuild) {
        minimapNeedsRebuild = false;
        rebuildMinimapData();
      }
      drawMinimap();
      updateMinimapViewport();
    });
  }

  function scheduleMinimapLayout() {
    scheduleMinimap(false);
    if (!isOpen || !settings.showMinimap) return;
    if (minimapLayoutTimer) clearTimeout(minimapLayoutTimer);
    minimapLayoutTimer = setTimeout(() => {
      minimapLayoutTimer = 0;
      if (!isOpen || !settings.showMinimap) return;
      scheduleMinimap(true);
    }, 180);
  }

  function scheduleMinimapViewport() {
    if (!isOpen || !settings.showMinimap) return;
    updateMinimapViewport();
  }

  function rebuildMinimapData() {
    if (!isOpen || !settings.showMinimap || !els || els.minimap.hidden) {
      minimapData = null;
      return;
    }
    if (!els.minimap.clientHeight) return;

    if (indexDirty || !index) {
      try { buildIndex(); } catch (e) { /* ignore */ }
    }

    const scrollY = window.scrollY || window.pageYOffset || 0;
    const docHeight = minimapDocHeight();
    const infoByEl = new Map();
    const blocks = [];

    if (index && index.blocks) {
      for (const block of index.blocks) {
        const el = block.el;
        if (!el || !el.isConnected) continue;
        // The map only has room for the top document; frame matches are still
        // reachable from the result list.
        if (block.doc && block.doc !== document) continue;
        let info = infoByEl.get(el);
        if (info) continue;
        let rect;
        try { rect = el.getBoundingClientRect(); } catch (e) { continue; }
        info = {
          top: scrollY + rect.top,
          height: Math.max(1, rect.height)
        };
        infoByEl.set(el, info);
        blocks.push({
          top: info.top,
          height: info.height,
          length: block.text.length,
          heading: /^H[1-6]$/.test(el.tagName || '')
        });
      }
    }

    const markers = [];
    const markerByIndex = new Map();
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      const block = result.block;
      if (!block || !block.el) continue;
      if (block.doc && block.doc !== document) continue;
      let info = infoByEl.get(block.el);
      if (!info) {
        let rect;
        try { rect = block.el.getBoundingClientRect(); } catch (e) { continue; }
        info = { top: scrollY + rect.top, height: Math.max(1, rect.height) };
        infoByEl.set(block.el, info);
      }
      const length = block.text.length || 1;
      const fraction = result.control ? 0.5 : clamp(result.start / length, 0, 1);
      const marker = {
        index: i,
        y: clamp(info.top + info.height * fraction, 0, docHeight)
      };
      markers.push(marker);
      markerByIndex.set(i, marker);
    }

    minimapData = { docHeight, blocks, markers, markerByIndex };
    if (els.minimap) els.minimap.dataset.markers = String(markers.length);
  }

  function drawMinimap() {
    if (!isOpen || !settings.showMinimap || !els || els.minimap.hidden) return;
    const rail = els.minimap;
    const canvas = els.minimapCanvas;
    if (!rail || !canvas) return;

    const width = rail.clientWidth;
    const height = rail.clientHeight;
    if (!width || !height) return;

    const dpr = window.devicePixelRatio || 1;
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

    let ctx;
    try { ctx = canvas.getContext('2d'); } catch (e) { return; }
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const data = minimapData;
    if (!data) return;
    const docHeight = minimapDocHeight();
    const scaleY = (y) => clamp(y / docHeight, 0, 1) * height;

    // Text density lines - a schematic miniature of the document.
    const maxWidth = Math.max(4, width - 8);
    for (const block of data.blocks) {
      const y = scaleY(block.top);
      const lineHeight = clamp((block.height / docHeight) * height, 1, 3);
      let lineWidth = maxWidth * clamp(
        0.25 + Math.sqrt(block.length / 600) * 0.75, 0.25, 1
      );
      if (block.heading) lineWidth = Math.max(lineWidth, maxWidth * 0.9);
      ctx.fillStyle = block.heading
        ? 'rgba(130, 130, 130, 0.55)'
        : 'rgba(130, 130, 130, 0.3)';
      ctx.fillRect(4, y, Math.max(2, lineWidth), lineHeight);
    }

    // All matches.
    ctx.fillStyle = 'rgba(229, 180, 0, 0.95)';
    for (const marker of data.markers) {
      if (marker.index === activeIndex || marker.index === hoveredIndex) continue;
      const y = scaleY(marker.y);
      ctx.fillRect(1, Math.max(0, y - 1), width - 2, 2);
    }

    // Hovered match.
    const hoverMarker = hoveredIndex >= 0 ? data.markerByIndex.get(hoveredIndex) : null;
    if (hoverMarker) {
      const y = scaleY(hoverMarker.y);
      ctx.fillStyle = '#7db4ff';
      ctx.fillRect(1, Math.max(0, y - 1.5), width - 2, 3);
    }

    // Active match.
    const activeMarker = activeIndex >= 0 ? data.markerByIndex.get(activeIndex) : null;
    if (activeMarker) {
      const y = scaleY(activeMarker.y);
      ctx.fillStyle = '#ff9632';
      ctx.fillRect(1, Math.max(0, y - 2), width - 2, 4);
    }

    els.minimap.dataset.active = String(activeIndex);
  }

  function minimapThumbMetrics() {
    const height = els && els.minimap ? els.minimap.clientHeight : 0;
    const docHeight = minimapDocHeight();
    const vp = visibleViewport();
    const scrollY = window.scrollY || window.pageYOffset || 0;

    if (!height) {
      return { height: 0, docHeight, vp, scrollY, top: 0, thumbHeight: 8 };
    }

    const topDoc = clamp(scrollY + vp.top, 0, docHeight);
    const bottomDoc = clamp(scrollY + vp.bottom, 0, docHeight);
    const thumbHeight = clamp(((bottomDoc - topDoc) / docHeight) * height, 8, height);
    const top = clamp((topDoc / docHeight) * height, 0, Math.max(0, height - thumbHeight));
    return { height, docHeight, vp, scrollY, top, thumbHeight };
  }

  function updateMinimapViewport() {
    if (!isOpen || !settings.showMinimap || !els || els.minimap.hidden) return;
    const metrics = minimapThumbMetrics();
    if (!metrics.height) return;

    if (minimapData && minimapData.docHeight &&
        Math.abs(metrics.docHeight - minimapData.docHeight) > 8) {
      scheduleMinimap(true);
    }

    els.minimapView.style.top = metrics.top + 'px';
    els.minimapView.style.height = metrics.thumbHeight + 'px';
  }

  function cancelMinimapDrag() {
    if (minimapDrag) {
      window.removeEventListener('pointermove', onMinimapPointerMove, true);
      window.removeEventListener('pointerup', onMinimapPointerUp, true);
      window.removeEventListener('pointercancel', onMinimapPointerUp, true);
      window.removeEventListener('blur', onMinimapPointerUp, true);
      if (els) {
        els.minimap.removeEventListener('lostpointercapture', onMinimapPointerUp, true);
        try { els.minimap.releasePointerCapture(minimapDrag.pointerId); } catch (e) { /* ignore */ }
      }
      minimapDrag = null;
    }
    minimapDragged = false;
    if (els) els.minimap.classList.remove('dragging');
  }

  function minimapPointerToScroll(clientY) {
    if (!minimapDrag || !els) return;
    const rect = minimapDrag.rect;
    if (!rect.height) return;

    const metrics = minimapThumbMetrics();
    const thumbTop = clamp(
      clientY - rect.top - minimapDrag.offset,
      0,
      Math.max(0, metrics.height - metrics.thumbHeight)
    );
    const docTop = (thumbTop / metrics.height) * metrics.docHeight;
    const target = docTop - metrics.vp.top;
    const maxScroll = Math.max(0, metrics.docHeight - window.innerHeight);

    window.scrollTo({ top: clamp(target, 0, maxScroll), behavior: 'auto' });
    updateMinimapViewport();
  }

  function onMinimapPointerDown(event) {
    if (!isOpen || !settings.showMinimap || !els || els.minimap.hidden) return;
    if (event.button !== 0) return;

    const rect = els.minimap.getBoundingClientRect();
    if (!rect.height) return;

    cancelHoverScroll();
    minimapDragged = false;

    const metrics = minimapThumbMetrics();
    const pointerY = event.clientY - rect.top;
    const onThumb = pointerY >= metrics.top && pointerY <= metrics.top + metrics.thumbHeight;

    minimapDrag = {
      rect,
      startY: event.clientY,
      offset: onThumb ? (pointerY - metrics.top) : metrics.thumbHeight / 2,
      pointerId: event.pointerId,
      dragging: false
    };

    // Keep the pointer on the rail even when it wanders over an iframe.
    try { els.minimap.setPointerCapture(event.pointerId); } catch (e) { /* ignore */ }

    els.minimap.addEventListener('lostpointercapture', onMinimapPointerUp, true);
    window.addEventListener('pointermove', onMinimapPointerMove, true);
    window.addEventListener('pointerup', onMinimapPointerUp, true);
    window.addEventListener('pointercancel', onMinimapPointerUp, true);
    window.addEventListener('blur', onMinimapPointerUp, true);
  }

  function onMinimapPointerMove(event) {
    if (!minimapDrag) return;
    if (event.buttons === 0) {
      // The button was released somewhere we were not told about.
      onMinimapPointerUp();
      return;
    }
    if (!minimapDrag.dragging) {
      if (Math.abs(event.clientY - minimapDrag.startY) < 3) return;
      minimapDrag.dragging = true;
      els.minimap.classList.add('dragging');
    }
    event.preventDefault();
    minimapPointerToScroll(event.clientY);
  }

  function onMinimapPointerUp() {
    if (!minimapDrag) return;
    const dragged = minimapDrag.dragging;
    cancelMinimapDrag();
    minimapDragged = dragged;
    if (dragged) {
      // The click that follows this pointerup must be swallowed, but the flag
      // must not survive and eat the next real click on the map.
      setTimeout(() => { minimapDragged = false; }, 0);
    }
  }

  function handleMinimapClick(event) {
    if (minimapDragged) {
      minimapDragged = false;
      return;
    }
    if (!isOpen || !settings.showMinimap || !els) return;
    const rect = els.minimap.getBoundingClientRect();
    if (!rect.height) return;

    const clickY = clamp(event.clientY - rect.top, 0, rect.height);
    const docHeight = minimapDocHeight();

    if (minimapData && minimapData.markers.length) {
      let best = null;
      for (const marker of minimapData.markers) {
        const markerY = (marker.y / docHeight) * rect.height;
        const distance = Math.abs(markerY - clickY);
        if (distance <= 7 && (!best || distance < best.distance)) {
          best = { marker, distance };
        }
      }
      if (best) {
        activate(best.marker.index);
        focusQueryInput(false);
        return;
      }
    }

    const ratio = clickY / rect.height;
    const targetDocY = ratio * docHeight;
    const vp = visibleViewport();
    const target = targetDocY - (vp.top + (vp.bottom - vp.top) / 2);

    cancelHoverScroll();
    let smooth = true;
    try {
      smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) {
      smooth = true;
    }
    try {
      window.scrollTo({ top: Math.max(0, target), behavior: smooth ? 'smooth' : 'auto' });
    } catch (e) {
      window.scrollTo(0, Math.max(0, target));
    }
  }

  /* ------------------------------------------------------------------ */
  /* Panel UI                                                           */
  /* ------------------------------------------------------------------ */

  function ensureMounted() {
    if (host) return;

    host = document.createElement('div');
    host.id = HOST_ID;
    host.className = 'findall-notranslate';
    host.setAttribute('translate', 'no');
    host.style.position = 'fixed';
    host.style.zIndex = '2147483647';
    host.style.display = 'none';
    host.style.margin = '0';
    host.style.padding = '0';
    host.style.border = '0';
    host.style.background = 'transparent';
    host.style.overflow = 'visible';
    panelParent().appendChild(host);

    shadow = host.attachShadow({ mode: 'open' });
    addSheet(shadow, PANEL_CSS);

    // Parse the static, trusted panel markup with DOMParser rather than
    // assigning HTML markup to the shadow root (AMO flags that pattern).
    const parsedPanel = new DOMParser().parseFromString(PANEL_HTML, 'text/html');
    const panelElement = parsedPanel.body.firstElementChild;
    if (panelElement) {
      shadow.appendChild(document.importNode(panelElement, true));
    }

    panelRoot = shadow.querySelector('.panel');
    els = {
      panel: panelRoot,
      toolbar: shadow.querySelector('.toolbar'),
      field: shadow.querySelector('.field'),
      query: shadow.querySelector('#query'),
      count: shadow.querySelector('#count'),
      prev: shadow.querySelector('#prev'),
      next: shadow.querySelector('#next'),
      refresh: shadow.querySelector('#refresh'),
      close: shadow.querySelector('#close'),
      settings: shadow.querySelector('#settings'),
      results: shadow.querySelector('#results'),
      spacer: shadow.querySelector('#spacer'),
      empty: shadow.querySelector('#empty'),
      emptyTitle: shadow.querySelector('#empty-title'),
      emptyHint: shadow.querySelector('#empty-hint'),
      minimap: shadow.querySelector('#minimap'),
      minimapCanvas: shadow.querySelector('#minimap-canvas'),
      minimapView: shadow.querySelector('#minimap-view'),
      resizer: shadow.querySelector('#resizer'),
      toggles: Array.from(shadow.querySelectorAll('[data-setting]'))
    };

    localizePanel();

    if (!supportsHighlights) {
      const allToggle = els.toggles.find((btn) => btn.dataset.setting === 'highlightAll');
      if (allToggle) {
        allToggle.disabled = true;
        allToggle.setAttribute('aria-disabled', 'true');
        allToggle.title = t('highlightUnsupported');
      }
    }

    bindPanelEvents();
    bindResizer();
    bindFloatingDrag();
    applyAppearance();
    syncToggleButtons();
    updateEmptyState();
    updateButtons();
    applyMinimapVisibility();
  }

  function bindPanelEvents() {
    els.query.addEventListener('input', () => {
      if (composing) return;
      scheduleSearch();
    });
    els.query.addEventListener('compositionstart', () => {
      composing = true;
    });
    els.query.addEventListener('compositionend', () => {
      composing = false;
      scheduleSearch();
    });

    panelRoot.addEventListener('keydown', (event) => {
      const key = event.key;
      const focused = shadow.activeElement;

      if (key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        closePanel();
        return;
      }

      if (key === 'F3') {
        event.preventDefault();
        event.stopPropagation();
        if (results.length) step(event.shiftKey ? -1 : 1);
        return;
      }

      if (focused === els.query && !event.isComposing) {
        if (key === 'Enter' && !event.altKey && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          event.stopPropagation();
          if (flushPendingSearch()) {
            if (results.length) activate(0);
          } else {
            step(event.shiftKey ? -1 : 1);
          }
          return;
        }
        if ((key === 'ArrowDown' || key === 'ArrowUp') &&
            !event.altKey && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          event.stopPropagation();
          step(key === 'ArrowDown' ? 1 : -1);
          return;
        }
      }

      // Do not let page-level shortcuts react to typing inside the panel.
      event.stopPropagation();
    });

    panelRoot.addEventListener('keyup', (event) => {
      event.stopPropagation();
    });

    els.results.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      const key = event.key;
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        if (!results.length) return;
        event.preventDefault();
        event.stopPropagation();
        step(key === 'ArrowDown' ? 1 : -1);
      } else if (key === 'Enter') {
        if (!results.length) return;
        event.preventDefault();
        event.stopPropagation();
        if (activeIndex >= 0) activate(activeIndex);
      } else if (key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closePanel();
      }
    });

    els.prev.addEventListener('click', () => step(-1));
    els.next.addEventListener('click', () => step(1));
    els.close.addEventListener('click', closePanel);
    els.settings.addEventListener('click', openOptions);
    els.refresh.addEventListener('click', () => {
      indexDirty = true;
      runSearch(currentQuery(), { keepActive: true, keepScroll: true });
    });

    for (const button of els.toggles) {
      button.addEventListener('click', () => {
        const key = button.dataset.setting;
        if (!key) return;
        setSetting(key, !settings[key]);
        syncToggleButtons();

        if (key === 'highlightAll') {
          refreshAllHighlight();
          scheduleFieldHighlights();
          return;
        }
        if (key === 'caseSensitive' || key === 'wholeWord' || key === 'regex' ||
            key === 'showContext' || key === 'contextChars' || key === 'maxMatches' ||
            key === 'trimWhitespace') {
          const text = currentQuery();
          if (text && text.trim()) {
            runSearch(text, { keepActive: true, keepScroll: true });
          } else {
            updateEmptyState();
          }
        }
      });
    }

    els.results.addEventListener('scroll', () => {
      if (listScrollRaf) return;
      let done = false;
      const render = () => {
        if (done) return;
        done = true;
        listScrollRaf = 0;
        if (!els) return;
        renderRows();
        // Drop the hover state only if that row is no longer rendered; a late
        // frame must not clear a hover that started after the scroll.
        if (hoveredIndex >= 0 &&
            !els.spacer.querySelector('.row[data-i="' + hoveredIndex + '"]')) {
          setHovered(-1);
        }
      };
      listScrollRaf = requestAnimationFrame(render);
      // Animation frames pause in background tabs (and in headless runs), and a
      // pending one would keep the guard set forever. Render on a timer as a
      // fallback so the virtual list never stays on stale rows.
      setTimeout(render, 48);
    }, { passive: true });

    els.results.addEventListener('mousedown', (event) => {
      if (event.target.closest && event.target.closest('.row')) {
        // Keep the focus in the search field.
        event.preventDefault();
      }
    });

    els.results.addEventListener('click', (event) => {
      const row = event.target.closest && event.target.closest('.row');
      if (!row) return;
      const position = Number(row.dataset.i);
      if (!Number.isInteger(position)) return;
      activate(position);
      const result = results[position];
      // A field result keeps the field focused so its selection is visible.
      if (!result || !result.control) focusQueryInput(false);
    });

    els.results.addEventListener('pointerover', (event) => {
      const row = event.target.closest && event.target.closest('.row');
      if (!row) return;
      const position = Number(row.dataset.i);
      if (!Number.isInteger(position)) return;
      setHovered(position);
    });

    els.results.addEventListener('pointerleave', () => {
      setHovered(-1);
    });

    els.minimap.addEventListener('pointerdown', onMinimapPointerDown);
    els.minimap.addEventListener('mousedown', (event) => {
      // Keep the focus in the search field.
      event.preventDefault();
    });
    els.minimap.addEventListener('click', handleMinimapClick);

    // Keep UI events away from the page (clicking/scrolling the panel must
    // not trigger the page's own handlers).
    const stopEvents = ['mousedown', 'mouseup', 'click', 'dblclick', 'auxclick',
      'contextmenu', 'wheel', 'pointerdown', 'pointerup'];
    for (const name of stopEvents) {
      panelRoot.addEventListener(name, (event) => {
        event.stopPropagation();
      }, { passive: name === 'wheel' || name === 'pointerdown' || name === 'pointerup' });
    }
  }

  function bindResizer() {
    els.resizer.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      const position = settings.position;
      if (!['bottom', 'top', 'left', 'right', 'floating'].includes(position)) return;

      const startX = event.clientX;
      const startY = event.clientY;
      const hostRect = host.getBoundingClientRect();
      const startWidth = hostRect.width;
      const startHeight = hostRect.height;
      const pointerId = event.pointerId;
      let current = 0;
      let finished = false;

      // A page full of iframes steals the pointer: move over a frame and the
      // top window stops getting pointermove/pointerup, so a resize could both
      // stall and stay armed. Capturing the pointer keeps the events coming
      // to the handle wherever the mouse goes.
      try { els.resizer.setPointerCapture(pointerId); } catch (e) { /* ignore */ }

      if (position === 'floating') {
        // Freeze the current spot so resizing does not recentre the panel.
        settings.floatX = Math.round(hostRect.left);
        settings.floatY = Math.round(hostRect.top);
      }

      const onMove = (moveEvent) => {
        if (moveEvent.buttons === 0) {
          // The button was released where nobody told us (outside the window,
          // another document). Never keep resizing on a plain hover.
          onUp();
          return;
        }
        if (position === 'bottom') {
          current = clamp(startHeight - (moveEvent.clientY - startY), 140, Math.round(window.innerHeight * 0.9));
          settings.height = current;
        } else if (position === 'top') {
          current = clamp(startHeight + (moveEvent.clientY - startY), 140, Math.round(window.innerHeight * 0.9));
          settings.height = current;
        } else if (position === 'floating') {
          const width = clamp(startWidth + (moveEvent.clientX - startX), 280, Math.round(viewportWidth() * 0.9));
          const height = clamp(startHeight + (moveEvent.clientY - startY), 140, Math.round(window.innerHeight * 0.9));
          settings.floatWidth = width;
          settings.floatHeight = height;
          current = width;
        } else if (position === 'right') {
          current = clamp(startWidth - (moveEvent.clientX - startX), 280, Math.round(window.innerWidth * 0.9));
          settings.width = current;
        } else {
          current = clamp(startWidth + (moveEvent.clientX - startX), 280, Math.round(window.innerWidth * 0.9));
          settings.width = current;
        }
        applyLayout();
      };

      const onUp = () => {
        if (finished) return;
        finished = true;
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onUp, true);
        window.removeEventListener('blur', onUp, true);
        els.resizer.removeEventListener('lostpointercapture', onUp, true);
        try { els.resizer.releasePointerCapture(pointerId); } catch (e) { /* ignore */ }
        if (current > 0) {
          if (position === 'floating') {
            settings.floatX = Math.round(host.getBoundingClientRect().left);
            settings.floatY = Math.round(host.getBoundingClientRect().top);
            persistKeys(['floatWidth', 'floatHeight', 'floatX', 'floatY']);
          } else {
            persistKeys([position === 'bottom' || position === 'top' ? 'height' : 'width']);
          }
        }
      };

      els.resizer.addEventListener('lostpointercapture', onUp, true);
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onUp, true);
      window.addEventListener('blur', onUp, true);
    });
  }

  function viewportWidth() {
    return document.documentElement.clientWidth || window.innerWidth;
  }

  function storedPoint(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  function bindFloatingDrag() {
    els.toolbar.addEventListener('pointerdown', (event) => {
      if (settings.position !== 'floating') return;
      if (event.button !== 0) return;
      const target = event.target;
      if (target && target.closest && target.closest('button, input, textarea, select, a, .field')) return;

      event.preventDefault();
      event.stopPropagation();

      const startX = event.clientX;
      const startY = event.clientY;
      const rect = host.getBoundingClientRect();
      const maxLeft = Math.max(0, viewportWidth() - rect.width);
      const maxTop = Math.max(0, window.innerHeight - rect.height);
      const pointerId = event.pointerId;
      let left = rect.left;
      let top = rect.top;
      let moved = false;
      let finished = false;

      // Same capture as the resizer: without it, dragging the header over an
      // iframe loses the pointer for good.
      try { els.toolbar.setPointerCapture(pointerId); } catch (e) { /* ignore */ }

      panelRoot.classList.add('dragging');

      const onMove = (moveEvent) => {
        if (moveEvent.buttons === 0) {
          onUp();
          return;
        }
        left = clamp(rect.left + (moveEvent.clientX - startX), 0, maxLeft);
        top = clamp(rect.top + (moveEvent.clientY - startY), 0, maxTop);
        moved = true;
        host.style.left = Math.round(left) + 'px';
        host.style.top = Math.round(top) + 'px';
      };

      const onUp = () => {
        if (finished) return;
        finished = true;
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onUp, true);
        window.removeEventListener('blur', onUp, true);
        els.toolbar.removeEventListener('lostpointercapture', onUp, true);
        try { els.toolbar.releasePointerCapture(pointerId); } catch (e) { /* ignore */ }
        panelRoot.classList.remove('dragging');
        if (!moved) return;
        settings.floatX = Math.round(left);
        settings.floatY = Math.round(top);
        persistKeys(['floatX', 'floatY']);
      };

      els.toolbar.addEventListener('lostpointercapture', onUp, true);
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onUp, true);
      window.addEventListener('blur', onUp, true);
    });
  }

  function applyLayout() {
    if (!host || !els) return;
    const allowed = ['bottom', 'top', 'left', 'right', 'floating'];
    const position = allowed.includes(settings.position) ? settings.position : 'bottom';
    const side = position === 'left' || position === 'right';
    const floating = position === 'floating';

    els.panel.classList.toggle('centered', !!settings.centerContent && !side && !floating);
    els.panel.dataset.position = position;
    els.panel.dataset.layout = side ? 'side' : 'landscape';
    els.resizer.dataset.position = position;

    const vw = viewportWidth();
    const vh = window.innerHeight;

    if (floating) {
      const width = clamp(Number(settings.floatWidth) || DEFAULTS.floatWidth,
        280, Math.max(280, Math.round(vw * 0.9)));
      const height = clamp(Number(settings.floatHeight) || DEFAULTS.floatHeight,
        140, Math.max(140, Math.round(vh * 0.9)));
      const savedX = storedPoint(settings.floatX);
      const savedY = storedPoint(settings.floatY);
      const left = clamp(savedX === null ? Math.round((vw - width) / 2) : savedX,
        0, Math.max(0, vw - width));
      const top = clamp(savedY === null ? Math.round(vh * 0.08) : savedY,
        0, Math.max(0, vh - height));
      host.style.left = Math.round(left) + 'px';
      host.style.top = Math.round(top) + 'px';
      host.style.right = 'auto';
      host.style.bottom = 'auto';
      host.style.width = width + 'px';
      host.style.height = height + 'px';
    } else if (!side) {
      const height = clamp(Number(settings.height) || DEFAULTS.height,
        140, Math.round(vh * 0.9));
      host.style.top = position === 'top' ? '0' : 'auto';
      host.style.bottom = position === 'bottom' ? '0' : 'auto';
      host.style.height = height + 'px';
      // The panel spans the window; the optional centering only insets its
      // content (handled in CSS) so the bar itself keeps the full width.
      host.style.left = '0';
      host.style.right = '0';
      host.style.width = 'auto';
    } else {
      const width = clamp(Number(settings.width) || DEFAULTS.width,
        280, Math.round(vw * 0.9));
      host.style.top = '0';
      host.style.bottom = '0';
      host.style.left = position === 'left' ? '0' : 'auto';
      host.style.right = position === 'right' ? '0' : 'auto';
      host.style.width = width + 'px';
      host.style.height = 'auto';
    }

    updatePageSpacer();
    scheduleMinimapLayout();
    scheduleMinimapViewport();
    // The list is virtualised: growing the panel (or switching to a taller
    // dock) exposes rows that were never rendered until the next scroll.
    if (isOpen && els && els.results) renderRows();
  }

  /*
   * The panel overlays the page. When it is docked at the top or bottom,
   * add an invisible spacer to the document so the page can scroll a match
   * out from under the panel - especially the last match on the page.
   */
  function updatePageSpacer() {
    if (!isOpen || !host) {
      removePageSpacer();
      return;
    }
    const position = settings.position;
    if (position !== 'bottom' && position !== 'top') {
      removePageSpacer();
      return;
    }

    let height = 0;
    try { height = Math.round(host.getBoundingClientRect().height); } catch (e) { height = 0; }
    if (!height) return;

    if (!pageSpacer) {
      pageSpacer = document.createElement('div');
      pageSpacer.id = 'findall-page-spacer';
      pageSpacer.setAttribute('aria-hidden', 'true');
      const styles = {
        display: 'block',
        width: '1px',
        margin: '0',
        padding: '0',
        border: '0',
        background: 'transparent',
        'pointer-events': 'none',
        visibility: 'hidden',
        overflow: 'hidden',
        'float': 'none',
        clear: 'both',
        position: 'relative'
      };
      for (const [property, value] of Object.entries(styles)) {
        pageSpacer.style.setProperty(property, value, 'important');
      }
    }

    pageSpacer.style.setProperty('height', height + 'px', 'important');
    pageSpacer.style.setProperty('min-height', height + 'px', 'important');

    const body = document.body;
    const parent = body || document.documentElement;
    if (position === 'top') {
      if (!body) return;
      if (pageSpacer.parentNode !== body || pageSpacer !== body.firstChild) {
        body.insertBefore(pageSpacer, body.firstChild);
      }
    } else if (pageSpacer.parentNode !== parent || pageSpacer.nextSibling) {
      parent.appendChild(pageSpacer);
    }
  }

  function removePageSpacer() {
    if (!pageSpacer) return;
    if (pageSpacer.parentNode) pageSpacer.parentNode.removeChild(pageSpacer);
    pageSpacer = null;
  }

  function applyAppearance() {
    if (!panelRoot) return;
    panelRoot.classList.toggle('appearance-auto', settings.theme === 'auto');
    panelRoot.classList.toggle('appearance-light', settings.theme === 'light');
    panelRoot.classList.toggle('appearance-dark', settings.theme === 'dark');
    scheduleMinimap(false);
  }

  function syncToggleButtons() {
    if (!els) return;
    for (const button of els.toggles) {
      const key = button.dataset.setting;
      const on = !!settings[key];
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (key === 'wholeWord') button.disabled = !!settings.regex;
    }
  }

  function scheduleSearch() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = 0;
      if (!isOpen) return;
      runSearch(els.query.value, { reveal: true });
    }, SEARCH_DELAY);
  }

  function flushPendingSearch() {
    if (!searchTimer) return false;
    clearTimeout(searchTimer);
    searchTimer = 0;
    if (!isOpen) return false;
    runSearch(els.query.value);
    return true;
  }

  function focusQueryInput(select) {
    if (!els) return;
    try {
      els.query.focus({ preventScroll: true });
    } catch (e) {
      els.query.focus();
    }
    if (select !== false) {
      try { els.query.select(); } catch (e) {}
    }
  }

  function openPanel(forcedQuery) {
    if (!settingsReady) {
      // The stored settings load asynchronously. Opening with the defaults
      // would use the wrong toggles and prefill, so open once, after they load.
      if (pendingOpen === null) {
        pendingOpen = typeof forcedQuery === 'string' ? forcedQuery : '';
        ensureSettings().then(() => {
          const queued = pendingOpen;
          pendingOpen = null;
          if (!isOpen) openPanel(queued === '' ? undefined : queued);
        });
      }
      return;
    }

    ensureMounted();
    const wasOpen = isOpen;

    if (!wasOpen) {
      lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      isOpen = true;
      indexDirty = true;
      startMutationObserver();
    }

    host.style.display = 'block';
    applyLayout();
    applyAppearance();
    applyMinimapVisibility();
    syncToggleButtons();
    updateButtons();

    let nextQuery = null;
    if (typeof forcedQuery === 'string') {
      nextQuery = forcedQuery;
    } else if (!wasOpen) {
      if (settings.openWithSelection) {
        const selection = readPageSelection();
        if (selection) nextQuery = selection;
      }
      if (nextQuery === null && query) nextQuery = query;
    }

    if (nextQuery !== null) {
      els.query.value = nextQuery;
      runSearch(nextQuery);
    } else {
      renderRows();
      updateEmptyState();
    }

    focusQueryInput();
  }

  function closePanel() {
    if (!isOpen) return;
    isOpen = false;
    navToken++;
    cancelHoverScroll();
    cancelMinimapDrag();
    clearFocusedControl();
    fieldNavControl = null;
    fieldNavEdited = false;
    stopMinimapSync();
    host.style.display = 'none';
    removePageSpacer();
    stopMutationObserver();
    clearOverlay();
    if (overlayFields) overlayFields.replaceChildren();
    fieldHighlightScheduled = false;
    removeFieldMirrors();
    clearPageHighlights();
    // The index and the result ranges keep whole documents alive; drop them so
    // long-lived tabs do not grow while the panel is closed.
    index = null;
    indexDirty = true;
    results = [];
    hoveredIndex = -1;
    if (flashTimer) {
      clearTimeout(flashTimer);
      flashTimer = 0;
    }
    if (minimapTimer) {
      clearTimeout(minimapTimer);
      minimapTimer = 0;
    }
    if (minimapLayoutTimer) {
      clearTimeout(minimapLayoutTimer);
      minimapLayoutTimer = 0;
    }
    minimapNeedsRebuild = false;

    const target = lastFocused;
    lastFocused = null;
    if (target && target.isConnected && typeof target.focus === 'function') {
      try { target.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function togglePanel() {
    if (isOpen) closePanel();
    else openPanel();
  }

  function readPageSelection() {
    try {
      if (shadow && shadow.activeElement) return '';
      const active = document.activeElement;
      if (active && (active.tagName === 'IFRAME' || active.tagName === 'FRAME')) {
        try {
          const inner = active.contentWindow;
          const innerSelection = inner && inner.getSelection();
          if (innerSelection && !innerSelection.isCollapsed && innerSelection.rangeCount) {
            const innerText = displayText(innerSelection.toString()).trim();
            if (innerText && innerText.length <= 200) return innerText;
          }
        } catch (e) {
          // Cross-origin frame: fall through to the top document.
        }
      }
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return '';
      let text = selection.toString();
      if (!text) return '';
      text = displayText(text).trim();
      if (!text || text.length > 200) return '';
      const anchor = selection.anchorNode;
      if (anchor && anchor.getRootNode && anchor.getRootNode().host === host) return '';
      return text;
    } catch (e) {
      return '';
    }
  }

  function openOptions() {
    try {
      const promise = api.runtime.sendMessage({ type: 'FINDALL_OPEN_OPTIONS' });
      if (promise && typeof promise.catch === 'function') promise.catch(() => {});
      return;
    } catch (e) {
      // Fall through.
    }
    try {
      window.open(api.runtime.getURL('options.html'), '_blank', 'noopener,noreferrer');
    } catch (e2) {
      // Ignore.
    }
  }

  /* ------------------------------------------------------------------ */
  /* Mutation tracking                                                  */
  /* ------------------------------------------------------------------ */

  function isOurNode(node) {
    if (!node) return false;
    if (node === host || node === overlayHost || node === pageSpacer) return true;
    if (node.nodeType === 1 && node.hasAttribute && node.hasAttribute('data-findall-mirror')) {
      return true;
    }
    if (host && node.nodeType === 1 && host.contains(node)) return true;
    if (overlayHost && node.nodeType === 1 && overlayHost.contains(node)) return true;
    return false;
  }

  const MUTATION_OPTIONS = Object.freeze({ childList: true, subtree: true, characterData: true });
  let mutationBursts = 0;
  let lastMutationAt = 0;

  function syncFrameObservers() {
    if (!mutationObserver) return;
    const docs = frameDocuments().filter((doc) => doc && doc !== document && !isPdfDocument(doc));

    // Drop observers for frames that are gone, otherwise long-lived tabs keep
    // watching detached documents.
    let stale = false;
    for (const doc of observedDocs) {
      if (doc === document) continue;
      if (!docs.includes(doc)) {
        stale = true;
        break;
      }
    }
    if (stale) {
      try { mutationObserver.disconnect(); } catch (e) { /* ignore */ }
      observedDocs.clear();
      try {
        mutationObserver.observe(document.documentElement, MUTATION_OPTIONS);
        observedDocs.add(document);
      } catch (e) {
        // Ignore.
      }
    }

    for (const doc of docs) {
      if (observedDocs.has(doc)) continue;
      try {
        mutationObserver.observe(doc.documentElement, MUTATION_OPTIONS);
        observedDocs.add(doc);
      } catch (e) {
        // Ignore frames the browser will not let us observe.
      }
    }
  }

  function startMutationObserver() {
    if (mutationObserver) return;
    mutationObserver = new MutationObserver((records) => {
      let relevant = false;
      for (const record of records) {
        if (record.type === 'childList') {
          let foreign = false;
          for (const node of record.addedNodes) {
            if (!isOurNode(node)) { foreign = true; break; }
          }
          if (!foreign) {
            for (const node of record.removedNodes) {
              if (!isOurNode(node)) { foreign = true; break; }
            }
          }
          if (!foreign) continue;
          if (isOurNode(record.target)) continue;
          relevant = true;
          break;
        }
        if (isOurNode(record.target)) continue;
        relevant = true;
        break;
      }
      if (!relevant) return;

      indexDirty = true;

      // Busy pages (ads, tickers, chat) can fire mutation batches continuously;
      // back off instead of rebuilding the whole index every 600 ms.
      const now = Date.now();
      mutationBursts = now - lastMutationAt < 2000 ? mutationBursts + 1 : 0;
      lastMutationAt = now;
      const delay = mutationBursts > 3 ? MUTATION_DELAY * 3 : MUTATION_DELAY;

      syncFrameObservers();
      if (mutationTimer) clearTimeout(mutationTimer);
      mutationTimer = setTimeout(() => {
        mutationTimer = 0;
        if (!isOpen) return;
        const text = currentQuery();
        if (text && text.trim() && !matcherError) {
          runSearch(text, { keepActive: true, keepScroll: true });
        }
      }, delay);
    });
    try {
      mutationObserver.observe(document.documentElement, MUTATION_OPTIONS);
      observedDocs.add(document);
    } catch (e) {
      mutationObserver = null;
    }
    syncFrameObservers();
  }

  function stopMutationObserver() {
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
    observedDocs.clear();
    if (mutationTimer) {
      clearTimeout(mutationTimer);
      mutationTimer = 0;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Keyboard and window events                                         */
  /* ------------------------------------------------------------------ */

  function onDocumentKeyDown(event) {
    if (event.isComposing) return;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const fromPanel = path.includes(panelRoot) || path.includes(host) || event.target === host;

    const key = event.key;
    const modifier = (event.ctrlKey || event.metaKey) && !event.altKey;

    if (modifier && !event.shiftKey && (key === 'f' || key === 'F')) {
      if (fromPanel) {
        event.preventDefault();
        event.stopPropagation();
        focusQueryInput();
        return;
      }
      // Let the PDF viewer's own find handle Ctrl+F; it searches every page.
      if (isPdfContext()) return;
      if (!settings.interceptCtrlF) return;
      event.preventDefault();
      event.stopPropagation();
      openPanel();
      return;
    }

    // While the panel walks results that live in single-line inputs, Enter and
    // the arrow keys keep walking instead of submitting the form or editing the
    // field. As soon as the user types into the field, Enter behaves normally.
    if (isOpen && fieldNavControl && !fieldNavEdited &&
        fieldNavControl.tagName === 'INPUT' && event.target === fieldNavControl &&
        !event.altKey && !event.ctrlKey && !event.metaKey) {
      if (key === 'Enter' || key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        step(key === 'ArrowUp' || (key === 'Enter' && event.shiftKey) ? -1 : 1);
        // A paragraph match is not focusable; bring the panel back so the
        // keyboard keeps driving the result list.
        const next = activeIndex >= 0 ? results[activeIndex] : null;
        if (!next || !next.control) focusQueryInput(false);
        return;
      }
    }

    if (isOpen && key === 'Escape' && !fromPanel) {
      // The panel is visible but the focus is on the page. Escape should still
      // dismiss the panel; the event is left uncancelled so the page keeps its
      // own Escape behaviour (closing a dialog, leaving fullscreen...).
      closePanel();
      return;
    }

    if (isOpen && key === 'F3') {
      event.preventDefault();
      event.stopPropagation();
      if (results.length) step(event.shiftKey ? -1 : 1);
    }
  }

  function handlePageScroll(event) {
    if (!isOpen) return;
    scheduleMinimapViewport();
    scheduleFieldHighlights();
    const target = event.target;
    if (target === host || (host && host.contains && host.contains(target))) return;
    if (hoveredIndex < 0) return;
    if (pageScrollRaf) return;
    pageScrollRaf = requestAnimationFrame(() => {
      pageScrollRaf = 0;
      if (isOpen && hoveredIndex >= 0) drawHover(hoveredIndex);
    });
  }

  function handleFieldInput(event) {
    if (!isOpen) return;
    const target = event.target;
    if (!target || (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA')) return;
    if (target === host || (host && host.contains && host.contains(target))) return;
    if (!isIndexableControl(target)) return;
    // Once the user edits the field the panel is no longer the navigation
    // context; Enter must keep its native meaning.
    if (fieldNavControl === target) fieldNavEdited = true;
    // Values change without DOM mutations, so the index has to be refreshed by
    // hand. Typing in a page field should update the list, not swallow it.
    indexDirty = true;
    if (fieldTimer) clearTimeout(fieldTimer);
    fieldTimer = setTimeout(() => {
      fieldTimer = 0;
      if (!isOpen) return;
      const text = currentQuery();
      if (text && text.trim() && !matcherError) {
        runSearch(text, { keepActive: true, keepScroll: true });
      }
    }, 250);
  }

  function handleFocusOut(event) {
    if (focusedControl && event.target === focusedControl) {
      clearFocusedControl();
      if (fieldNavControl === event.target) {
        fieldNavControl = null;
        fieldNavEdited = false;
      }
    }
  }

  function handleWindowResize() {
    if (!isOpen) return;
    applyLayout();
    renderRows();
    scheduleFieldHighlights();
    if (hoveredIndex >= 0) drawHover(hoveredIndex);
  }

  function handleFullscreenChange() {
    if (!isOpen) return;
    const parent = panelParent();
    if (host && host.parentNode !== parent) parent.appendChild(host);
    if (overlayHost && overlayHost.parentNode !== parent) parent.appendChild(overlayHost);
    applyLayout();
    renderRows();
  }

  /* ------------------------------------------------------------------ */
  /* Styles and markup                                                  */
  /* ------------------------------------------------------------------ */

  const PANEL_CSS = `
    :host {
      all: initial;
      display: block;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    .panel {
      --bg: #fafafa;
      --bg-toolbar: #f0f0f0;
      --bg-input: #ffffff;
      --fg: #202020;
      --fg-dim: #6a6a6a;
      --border: #d2d2d2;
      --row-hover: #e8e8e8;
      --row-active: #cfe4fb;
      --accent: #0b66c3;
      --accent-fg: #ffffff;
      --match-bg: #ffe58a;
      --match-fg: #3d2a00;
      --tag-bg: #e6e6e6;
      --scroll-thumb: #c2c2c2;
      --danger: #c42b1c;
      --content-max: ${CONTENT_MAX}px;

      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      min-width: 0;
      overflow: visible;
      position: relative;
      direction: ltr;
      text-align: left;
      font-family: "Segoe UI", system-ui, -apple-system, "Ubuntu", "Cantarell", sans-serif;
      font-size: 12px;
      line-height: 1.35;
      font-style: normal;
      font-weight: 400;
      letter-spacing: normal;
      word-spacing: normal;
      text-transform: none;
      color: var(--fg);
      background: var(--bg);
      color-scheme: light;
      -webkit-font-smoothing: antialiased;
    }

    .panel.appearance-dark {
      --bg: #1f1f1f;
      --bg-toolbar: #252526;
      --bg-input: #2b2b2b;
      --fg: #d8d8d8;
      --fg-dim: #9b9b9b;
      --border: #3b3b3b;
      --row-hover: #2a2d2e;
      --row-active: #0a3f66;
      --accent: #0e639c;
      --accent-fg: #ffffff;
      --match-bg: #5b4210;
      --match-fg: #ffe0a3;
      --tag-bg: #343434;
      --scroll-thumb: #4a4a4a;
      --danger: #f48771;
      color-scheme: dark;
    }

    @media (prefers-color-scheme: dark) {
      .panel.appearance-auto {
        --bg: #1f1f1f;
        --bg-toolbar: #252526;
        --bg-input: #2b2b2b;
        --fg: #d8d8d8;
        --fg-dim: #9b9b9b;
        --border: #3b3b3b;
        --row-hover: #2a2d2e;
        --row-active: #0a3f66;
        --accent: #0e639c;
        --accent-fg: #ffffff;
        --match-bg: #5b4210;
        --match-fg: #ffe0a3;
        --tag-bg: #343434;
        --scroll-thumb: #4a4a4a;
        --danger: #f48771;
        color-scheme: dark;
      }
    }

    .panel[data-position="bottom"] { border-top: 1px solid var(--border); }
    .panel[data-position="top"] { border-bottom: 1px solid var(--border); }
    .panel[data-position="right"] { border-left: 1px solid var(--border); }
    .panel[data-position="left"] { border-right: 1px solid var(--border); }

    /* Floating panel: a movable, resizable window over the page. */
    .panel[data-position="floating"] {
      border: 1px solid var(--border);
      border-radius: 10px;
      box-shadow: 0 16px 44px rgba(0, 0, 0, 0.32);
    }

    .panel[data-position="floating"] .toolbar {
      border-radius: 9px 9px 0 0;
      cursor: grab;
      user-select: none;
    }

    .panel[data-position="floating"].dragging .toolbar {
      cursor: grabbing;
    }

    .float-grip {
      display: none;
    }

    .panel[data-position="floating"] .float-grip {
      display: flex;
      order: 0;
      flex: none;
      align-items: center;
      justify-content: center;
      width: 12px;
      height: 22px;
      margin: 0 -1px 0 -2px;
      color: var(--fg-dim);
      touch-action: none;
    }

    .panel[data-position="floating"] .float-grip:hover {
      color: var(--accent);
    }

    .toolbar {
      flex: 0 0 auto;
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 8px 10px 7px;
      background: var(--bg-toolbar);
    }

    .toolbar-row {
      display: flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
    }

    /* Landscape layouts (top/bottom docks and the floating panel): the whole
       header on a single row. Left to right: grip, search toggles, search
       field, prev/next/refresh, settings, close. */
    .panel[data-layout="landscape"] .toolbar {
      flex-direction: row;
      flex-wrap: nowrap;
      align-items: center;
      gap: 5px;
      padding: 7px 10px;
    }

    .panel[data-layout="landscape"] .toolbar-row {
      display: contents;
    }

    .panel[data-layout="landscape"] .grow {
      display: none;
    }

    .panel[data-layout="landscape"] .tg,
    .panel[data-layout="landscape"] .options-row .sep {
      order: 1;
    }

    .panel[data-layout="landscape"] .field {
      order: 2;
      flex: 1 1 auto;
      margin: 0 2px;
    }

    .panel[data-layout="landscape"] #prev {
      order: 3;
    }

    .panel[data-layout="landscape"] #next {
      order: 4;
    }

    .panel[data-layout="landscape"] #refresh {
      order: 5;
    }

    .panel[data-layout="landscape"] #settings {
      order: 6;
    }

    .panel[data-layout="landscape"] #close {
      order: 7;
    }

    /* Centered content (optional) for landscape docks. */
    .panel.centered[data-position="bottom"] .toolbar,
    .panel.centered[data-position="top"] .toolbar {
      padding-left: max(10px, calc((100% - var(--content-max)) / 2));
      padding-right: max(10px, calc((100% - var(--content-max)) / 2));
    }

    .panel.centered[data-position="bottom"] .content,
    .panel.centered[data-position="top"] .content {
      padding-left: max(0px, calc((100% - var(--content-max)) / 2));
      padding-right: max(0px, calc((100% - var(--content-max)) / 2));
    }

    /* Floating panel: the toolbar wraps instead of overflowing when the window
       gets narrow. The search field takes a row of its own. */
    .panel[data-layout="landscape"] {
      container-type: inline-size;
    }

    .panel[data-position="floating"] .toolbar {
      flex-wrap: wrap;
      row-gap: 6px;
    }

    .panel[data-position="floating"] .field {
      flex: 1 1 220px;
      min-width: 160px;
    }

    /* Narrow floating panel: stack the header like a side dock. The first row
       keeps the field, navigation and the close button (the close is always
       rightmost and never wraps), the toggles move to a second row. */
    @container (max-width: 620px) {
      .panel[data-position="floating"] .toolbar {
        flex-direction: column;
        flex-wrap: nowrap;
        align-items: stretch;
        gap: 6px;
        padding-left: 26px;
      }

      .panel[data-position="floating"] .toolbar-row {
        display: flex;
        gap: 5px;
      }

      .panel[data-position="floating"] .toolbar-row.options-row {
        flex-wrap: wrap;
      }

      .panel[data-position="floating"] .float-grip {
        position: absolute;
        left: 7px;
        top: 8px;
        z-index: 2;
      }

      .panel[data-position="floating"] .float-grip svg {
        display: block;
      }

      .panel[data-position="floating"] .field {
        order: 0;
        flex: 1 1 auto;
        min-width: 0;
        margin: 0;
      }
    }

    .field {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      padding: 0 8px;
      background: var(--bg-input);
      border: 1px solid var(--border);
      border-radius: 6px;
    }

    .field:focus-within {
      border-color: var(--accent);
    }

    .field.invalid {
      border-color: var(--danger);
    }

    .field .ico {
      flex: none;
      width: 14px;
      height: 14px;
      color: var(--fg-dim);
    }

    #query {
      flex: 1 1 auto;
      min-width: 0;
      height: 100%;
      margin: 0;
      padding: 0;
      border: 0;
      outline: none;
      background: transparent;
      color: inherit;
      font: inherit;
      font-size: 13px;
      line-height: 1;
    }

    #query::placeholder {
      color: var(--fg-dim);
      opacity: 1;
    }

    .count {
      flex: none;
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      color: var(--fg-dim);
      white-space: nowrap;
    }

    button {
      font: inherit;
      color: inherit;
    }

    .icon {
      flex: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      margin: 0;
      padding: 0;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--fg-dim);
      cursor: pointer;
    }

    .icon:hover {
      background: var(--row-hover);
      color: var(--fg);
    }

    .icon:active {
      transform: translateY(1px);
    }

    .icon:disabled {
      opacity: 0.35;
      cursor: default;
      background: transparent;
    }

    .icon svg {
      width: 14px;
      height: 14px;
    }

    .options-row {
      flex-wrap: wrap;
    }

    .tg {
      flex: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: 23px;
      min-width: 26px;
      padding: 0 6px;
      border: 1px solid transparent;
      border-radius: 5px;
      background: transparent;
      color: var(--fg-dim);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      user-select: none;
    }

    .tg:hover {
      background: var(--row-hover);
      color: var(--fg);
    }

    .tg[aria-pressed="true"] {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-fg);
    }

    .tg:disabled {
      opacity: 0.4;
      cursor: default;
    }

    .sep {
      flex: none;
      width: 1px;
      height: 16px;
      margin: 0 3px;
      background: var(--border);
    }

    .grow {
      flex: 1 1 auto;
      min-width: 0;
    }

    .content {
      flex: 1 1 auto;
      display: flex;
      min-height: 0;
      min-width: 0;
    }

    .results {
      position: relative;
      flex: 1 1 auto;
      min-width: 0;
      min-height: 0;
      overflow-y: auto;
      overflow-x: hidden;
      overscroll-behavior: contain;
      outline: none;
      scrollbar-width: thin;
      scrollbar-color: var(--scroll-thumb) transparent;
    }

    .results::-webkit-scrollbar {
      width: 11px;
      height: 11px;
    }

    .results::-webkit-scrollbar-track {
      background: transparent;
    }

    .results::-webkit-scrollbar-thumb {
      background: var(--scroll-thumb);
      border: 3px solid var(--bg);
      border-radius: 6px;
    }

    .minimap {
      flex: none;
      width: 46px;
      position: relative;
      overflow: hidden;
      background: var(--bg);
      border-left: 1px solid var(--border);
      cursor: grab;
      touch-action: none;
      user-select: none;
    }

    .minimap.dragging {
      cursor: grabbing;
    }

    .minimap[hidden] {
      display: none;
    }

    .minimap canvas {
      display: block;
      width: 100%;
      height: 100%;
    }

    .minimap-view {
      position: absolute;
      left: 1px;
      right: 1px;
      min-height: 8px;
      background: rgba(86, 156, 255, 0.32);
      border: 2px solid #3d8bda;
      border-radius: 3px;
      box-shadow: 0 0 6px rgba(61, 139, 218, 0.45),
        inset 0 0 0 1px rgba(255, 255, 255, 0.3);
      pointer-events: none;
    }

    .minimap:hover .minimap-view {
      background: rgba(86, 156, 255, 0.42);
    }

    .minimap.dragging .minimap-view {
      background: rgba(86, 156, 255, 0.52);
    }

    .spacer {
      position: relative;
      width: 100%;
      min-height: 1px;
    }

    .row {
      position: absolute;
      left: 0;
      right: 0;
      height: ${ROW_HEIGHT}px;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 0 10px 0 8px;
      border-left: 2px solid transparent;
      cursor: pointer;
      white-space: nowrap;
    }

    .row:hover {
      background: var(--row-hover);
    }

    .row.active {
      background: var(--row-active);
      border-left-color: var(--accent);
    }

    .num {
      flex: none;
      width: 38px;
      text-align: right;
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      color: var(--fg-dim);
    }

    .snippet {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      align-items: center;
      overflow: hidden;
      white-space: pre;
    }

    .pre, .post {
      color: var(--fg-dim);
      flex: 0 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* The part before the match is clipped from the left: the words closest to
       the match are the useful ones, and the match itself must stay visible. */
    .pre {
      direction: rtl;
    }

    .pre-text {
      direction: ltr;
      unicode-bidi: embed;
    }

    .m {
      flex: none;
      background: var(--match-bg);
      color: var(--match-fg);
      border-radius: 2px;
      padding: 0 1px;
      font-weight: 600;
    }

    .row.active .m {
      background: var(--accent);
      color: var(--accent-fg);
    }

    .tag {
      flex: none;
      max-width: 80px;
      overflow: hidden;
      text-overflow: ellipsis;
      font-size: 10px;
      line-height: 15px;
      color: var(--fg-dim);
      background: var(--tag-bg);
      border-radius: 3px;
      padding: 0 5px;
    }

    .empty {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      padding: 16px;
      text-align: center;
      color: var(--fg-dim);
      pointer-events: none;
    }

    .empty[hidden] {
      display: none;
    }

    .empty-ico {
      width: 30px;
      height: 30px;
      margin-bottom: 4px;
      opacity: 0.5;
    }

    .empty-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--fg);
    }

    .empty.error .empty-title {
      color: var(--danger);
    }

    .empty-hint {
      font-size: 11px;
      max-width: 460px;
      line-height: 1.5;
    }

    .resizer {
      position: absolute;
      z-index: 5;
      touch-action: none;
    }

    .resizer[data-position="bottom"] {
      top: -4px;
      left: 0;
      right: 0;
      height: 8px;
      cursor: ns-resize;
    }

    .resizer[data-position="top"] {
      bottom: -4px;
      left: 0;
      right: 0;
      height: 8px;
      cursor: ns-resize;
    }

    .resizer[data-position="right"] {
      top: 0;
      bottom: 0;
      left: -4px;
      width: 8px;
      cursor: ew-resize;
    }

    .resizer[data-position="left"] {
      top: 0;
      bottom: 0;
      right: -4px;
      width: 8px;
      cursor: ew-resize;
    }

    .resizer[data-position="floating"] {
      right: 0;
      bottom: 0;
      width: 18px;
      height: 18px;
      cursor: nwse-resize;
    }

    .resizer:hover {
      background: rgba(80, 150, 230, 0.32);
    }

    .resizer::after {
      content: "";
      position: absolute;
      background: var(--fg-dim);
      border-radius: 2px;
      opacity: 0.4;
    }

    .resizer:hover::after {
      background: var(--accent);
      opacity: 0.9;
    }

    .resizer[data-position="bottom"]::after {
      top: 4px;
      left: 50%;
      width: 40px;
      height: 3px;
      margin-left: -20px;
    }

    .resizer[data-position="top"]::after {
      bottom: 4px;
      left: 50%;
      width: 40px;
      height: 3px;
      margin-left: -20px;
    }

    .resizer[data-position="right"]::after {
      left: 4px;
      top: 50%;
      width: 3px;
      height: 40px;
      margin-top: -20px;
    }

    .resizer[data-position="left"]::after {
      right: 4px;
      top: 50%;
      width: 3px;
      height: 40px;
      margin-top: -20px;
    }

    .resizer[data-position="floating"]::after {
      right: 2px;
      bottom: 2px;
      left: auto;
      top: auto;
      width: 8px;
      height: 8px;
      margin: 0;
      background: transparent;
      border-radius: 0;
      border-right: 2px solid var(--fg-dim);
      border-bottom: 2px solid var(--fg-dim);
      opacity: 0.55;
    }

    .resizer[data-position="floating"]:hover::after {
      border-color: var(--accent);
      opacity: 1;
    }
  `;

  const OVERLAY_CSS = `
    :host {
      all: initial;
      display: block;
    }

    .box, .ring {
      position: fixed;
      pointer-events: none;
      box-sizing: border-box;
    }

    .box {
      border-radius: 2px;
    }

    .box.hover {
      background: rgba(110, 168, 254, 0.18);
      outline: 1px solid rgba(110, 168, 254, 0.9);
    }

    .box.match {
      background: rgba(255, 208, 0, 0.38);
      border-radius: 2px;
      box-shadow: inset 0 -1px 0 rgba(190, 145, 0, 0.55);
    }

    .box.flash {
      background: rgba(255, 150, 50, 0.18);
      outline: 2px solid rgba(255, 150, 50, 0.95);
      animation: findall-flash 0.95s ease-out forwards;
    }

    .ring.hover {
      border: 1px dashed rgba(110, 168, 254, 0.8);
      border-radius: 3px;
      background: rgba(110, 168, 254, 0.05);
    }

    @keyframes findall-flash {
      0% { opacity: 1; }
      70% { opacity: 1; }
      100% { opacity: 0; }
    }
  `;

  const PANEL_HTML = `
    <div class="panel appearance-auto" id="panel" data-position="bottom" role="region"
      aria-label="Panel hledání na stránce" data-i18n-aria-label="panelAria">
      <div class="toolbar">
        <span class="float-grip" aria-hidden="true">
          <svg viewBox="0 0 6 14" width="6" height="14">
            <g fill="currentColor">
              <circle cx="1.5" cy="3" r="1"></circle>
              <circle cx="4.5" cy="3" r="1"></circle>
              <circle cx="1.5" cy="7" r="1"></circle>
              <circle cx="4.5" cy="7" r="1"></circle>
              <circle cx="1.5" cy="11" r="1"></circle>
              <circle cx="4.5" cy="11" r="1"></circle>
            </g>
          </svg>
        </span>
        <div class="toolbar-row">
          <div class="field">
            <svg class="ico" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="6.8" cy="6.8" r="4.3" fill="none" stroke="currentColor" stroke-width="1.6"></circle>
              <path d="M10 10l3.4 3.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"></path>
            </svg>
            <input id="query" type="text" spellcheck="false" autocomplete="off"
              autocorrect="off" autocapitalize="off" placeholder="Hledat na stránce…"
              aria-label="Hledaný text" data-i18n-placeholder="searchPlaceholder"
              data-i18n-aria-label="searchInputAria">
            <span class="count" id="count" role="status" aria-live="polite"></span>
          </div>
          <button type="button" class="icon" id="prev" title="Předchozí výskyt (Shift+Enter)"
            aria-label="Předchozí výskyt" data-i18n-title="prevTitle"
            data-i18n-aria-label="prevAria">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.7"
                stroke-linecap="round" stroke-linejoin="round"></path>
            </svg>
          </button>
          <button type="button" class="icon" id="next" title="Další výskyt (Enter)"
            aria-label="Další výskyt" data-i18n-title="nextTitle"
            data-i18n-aria-label="nextAria">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.7"
                stroke-linecap="round" stroke-linejoin="round"></path>
            </svg>
          </button>
          <button type="button" class="icon" id="refresh" title="Znovu prohledat stránku"
            aria-label="Znovu prohledat stránku" data-i18n-title="refreshTitle"
            data-i18n-aria-label="refreshAria">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M13 8a5 5 0 1 1-1.6-3.7" fill="none" stroke="currentColor"
                stroke-width="1.6" stroke-linecap="round"></path>
              <path d="M13.1 2.4V6h-3.5" fill="none" stroke="currentColor"
                stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"></path>
            </svg>
          </button>
          <button type="button" class="icon" id="close" title="Zavřít (Esc)" aria-label="Zavřít panel"
            data-i18n-title="closeTitle" data-i18n-aria-label="closeAria">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4.4 4.4l7.2 7.2M11.6 4.4l-7.2 7.2" fill="none"
                stroke="currentColor" stroke-width="1.7" stroke-linecap="round"></path>
            </svg>
          </button>
        </div>
        <div class="toolbar-row options-row">
          <button type="button" class="tg" data-setting="caseSensitive"
            title="Rozlišovat velikost písmen" aria-pressed="false"
            data-i18n-title="caseTitle">Aa</button>
          <button type="button" class="tg" data-setting="wholeWord"
            title="Pouze celá slova" aria-pressed="false"
            data-i18n-title="wordTitle" data-i18n="wordLabel">slova</button>
          <button type="button" class="tg" data-setting="regex"
            title="Regulární výraz" aria-pressed="false"
            data-i18n-title="regexTitle">.*</button>
          <button type="button" class="tg" data-setting="trimWhitespace"
            title="Ignorovat mezery na začátku a konci dotazu" aria-pressed="true"
            data-i18n-title="trimTitle" data-i18n-aria-label="trimTitle">␣</button>
          <span class="sep" aria-hidden="true"></span>
          <button type="button" class="tg" data-setting="showContext"
            title="Zobrazit text před a za výskytem" aria-pressed="true"
            data-i18n-title="contextTitle" data-i18n="contextLabel">kontext</button>
          <button type="button" class="tg" data-setting="highlightAll"
            title="Zvýraznit všechny výskyty na stránce" aria-pressed="true"
            data-i18n-title="highlightTitle" data-i18n="highlightLabel">vše</button>
          <span class="grow"></span>
          <button type="button" class="icon" id="settings" title="Nastavení" aria-label="Nastavení"
            data-i18n-title="settingsTitle" data-i18n-aria-label="settingsTitle">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" fill="none"
                stroke="currentColor" stroke-width="1.4" stroke-linecap="round"></path>
              <circle cx="5.8" cy="4.5" r="1.7" fill="currentColor"></circle>
              <circle cx="10.4" cy="8" r="1.7" fill="currentColor"></circle>
              <circle cx="4.9" cy="11.5" r="1.7" fill="currentColor"></circle>
            </svg>
          </button>
        </div>
      </div>
      <div class="content">
        <div class="results" id="results" role="listbox" aria-label="Výsledky hledání"
          tabindex="0" data-i18n-aria-label="resultsAria">
          <div class="spacer" id="spacer"></div>
          <div class="empty" id="empty">
            <svg class="empty-ico" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="6.8" cy="6.8" r="4.3" fill="none" stroke="currentColor" stroke-width="1.4"></circle>
              <path d="M10 10l3.4 3.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"></path>
            </svg>
            <div class="empty-title" id="empty-title" data-i18n="emptyTitle">Hledání na stránce</div>
            <div class="empty-hint" id="empty-hint" data-i18n="emptyHint">Pište do pole výše…</div>
          </div>
        </div>
        <div class="minimap" id="minimap" hidden role="navigation" aria-label="Mapa dokumentu"
          data-i18n-aria-label="minimapAria">
          <canvas id="minimap-canvas" aria-hidden="true"></canvas>
          <div class="minimap-view" id="minimap-view"></div>
        </div>
      </div>
      <div class="resizer" id="resizer" title="Změnit velikost panelu"
        data-i18n-title="resizerTitle"></div>
    </div>
  `;

  /* ------------------------------------------------------------------ */
  /* Initialization                                                     */
  /* ------------------------------------------------------------------ */

  try {
    api.storage.onChanged.addListener(handleStorageChanged);
  } catch (e) {
    // Ignore.
  }

  try {
    api.runtime.onMessage.addListener((message) => {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'FINDALL_TOGGLE') {
        togglePanel();
      } else if (message.type === 'FINDALL_OPEN') {
        openPanel(typeof message.query === 'string' ? message.query : undefined);
      } else if (message.type === 'FINDALL_CLOSE') {
        closePanel();
      }
    });
  } catch (e) {
    // Ignore.
  }

  try {
    window.addEventListener('message', (event) => {
      if (event.source === window) return;
      const data = event.data;
      if (!data || typeof data !== 'object' || data.type !== 'FINDALL_CLOSE_REQUEST') return;
      if (isOpen) closePanel();
    });
  } catch (e) {
    // Ignore.
  }

  // Capture the key on window, not document: a page that stops propagation in
  // its own window-level handler would otherwise hide Ctrl+F from us and let the
  // browser's find bar open first.
  window.addEventListener('keydown', onDocumentKeyDown, true);
  window.addEventListener('resize', handleWindowResize);
  window.addEventListener('scroll', handlePageScroll, true);
  document.addEventListener('input', handleFieldInput, true);
  document.addEventListener('focusout', handleFocusOut, true);
  document.addEventListener('fullscreenchange', handleFullscreenChange);

  ensureSettings().then(() => {
    if (!isOpen) return;
    applyLayout();
    applyAppearance();
    syncToggleButtons();
    applyMinimapVisibility();
  });
})();
