/* Find All - options page */

'use strict';

(() => {
  const api = (typeof browser !== 'undefined' && browser && browser.runtime) ? browser : chrome;

  const DEFAULTS = Object.freeze({
    position: 'bottom',
    width: 460,
    height: 300,
    contextChars: 40,
    showContext: true,
    caseSensitive: false,
    wholeWord: false,
    regex: false,
    highlightAll: true,
    interceptCtrlF: true,
    openWithSelection: true,
    scrollOnHover: false,
    hoverScrollDelay: 160,
    showMinimap: false,
    centerContent: true,
    theme: 'auto',
    maxMatches: 5000
  });

  const fields = {
    position: document.getElementById('positionGroup'),
    width: document.getElementById('width'),
    widthOut: document.getElementById('widthOut'),
    height: document.getElementById('height'),
    heightOut: document.getElementById('heightOut'),
    contextChars: document.getElementById('contextChars'),
    contextCharsOut: document.getElementById('contextCharsOut'),
    showContext: document.getElementById('showContext'),
    highlightAll: document.getElementById('highlightAll'),
    showMinimap: document.getElementById('showMinimap'),
    centerContent: document.getElementById('centerContent'),
    interceptCtrlF: document.getElementById('interceptCtrlF'),
    openWithSelection: document.getElementById('openWithSelection'),
    scrollOnHover: document.getElementById('scrollOnHover'),
    hoverScrollDelay: document.getElementById('hoverScrollDelay'),
    maxMatches: document.getElementById('maxMatches'),
    theme: document.getElementById('theme'),
    reset: document.getElementById('reset'),
    status: document.getElementById('status')
  };

  let settings = Object.assign({}, DEFAULTS);
  let loading = true;
  let saveTimer = 0;
  let statusTimer = 0;

  function t(key, substitutions) {
    try {
      const message = api.i18n.getMessage(key, substitutions);
      return message || key;
    } catch (e) {
      return key;
    }
  }

  const uiLanguage = (() => {
    try {
      return (api.i18n.getUILanguage() || 'en').toLowerCase();
    } catch (e) {
      return 'en';
    }
  })();
  const locale = uiLanguage.startsWith('cs') ? 'cs' : 'en';

  function applyTranslations() {
    document.documentElement.lang = locale;
    document.title = t('optionsTitle');
    for (const el of document.querySelectorAll('[data-i18n]')) {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    }
    for (const el of document.querySelectorAll('[data-i18n-aria-label]')) {
      const key = el.getAttribute('data-i18n-aria-label');
      if (key) el.setAttribute('aria-label', t(key));
    }
  }

  function formatPixels(value) {
    return String(value) + ' px';
  }

  function formatChars(value) {
    return t('charsUnit', [String(value)]);
  }

  function setStatus(text) {
    fields.status.textContent = text || '';
    fields.status.classList.toggle('visible', !!text);
    if (statusTimer) clearTimeout(statusTimer);
    if (text) {
      statusTimer = setTimeout(() => {
        statusTimer = 0;
        fields.status.classList.remove('visible');
      }, 1400);
    }
  }

  function selectedPosition() {
    const checked = fields.position.querySelector('input[name="position"]:checked');
    return checked ? checked.value : DEFAULTS.position;
  }

  function applyToForm() {
    const positionInput = fields.position.querySelector(
      'input[name="position"][value="' + settings.position + '"]'
    );
    if (positionInput) positionInput.checked = true;

    fields.width.value = String(settings.width);
    fields.widthOut.textContent = formatPixels(settings.width);
    fields.height.value = String(settings.height);
    fields.heightOut.textContent = formatPixels(settings.height);

    fields.contextChars.value = String(settings.contextChars);
    fields.contextCharsOut.textContent = formatChars(settings.contextChars);

    fields.showContext.checked = !!settings.showContext;
    fields.highlightAll.checked = !!settings.highlightAll;
    fields.showMinimap.checked = !!settings.showMinimap;
    fields.centerContent.checked = !!settings.centerContent;
    fields.interceptCtrlF.checked = !!settings.interceptCtrlF;
    fields.openWithSelection.checked = !!settings.openWithSelection;
    fields.scrollOnHover.checked = !!settings.scrollOnHover;
    fields.hoverScrollDelay.value = String(settings.hoverScrollDelay);
    fields.maxMatches.value = String(settings.maxMatches);
    fields.theme.value = settings.theme;
  }

  function readForm() {
    const maxMatchesValue = fields.maxMatches.value.trim();
    const maxMatches = maxMatchesValue === '' ? DEFAULTS.maxMatches : Number(maxMatchesValue);
    const delayValue = fields.hoverScrollDelay.value.trim();
    const rawDelay = delayValue === '' ? DEFAULTS.hoverScrollDelay : Number(delayValue);
    return {
      position: selectedPosition(),
      width: Number(fields.width.value),
      height: Number(fields.height.value),
      contextChars: Number(fields.contextChars.value),
      showContext: fields.showContext.checked,
      highlightAll: fields.highlightAll.checked,
      showMinimap: fields.showMinimap.checked,
      centerContent: fields.centerContent.checked,
      interceptCtrlF: fields.interceptCtrlF.checked,
      openWithSelection: fields.openWithSelection.checked,
      scrollOnHover: fields.scrollOnHover.checked,
      hoverScrollDelay: Number.isFinite(rawDelay)
        ? Math.min(2000, Math.max(0, Math.round(rawDelay)))
        : DEFAULTS.hoverScrollDelay,
      maxMatches: Number.isFinite(maxMatches)
        ? Math.min(20000, Math.max(100, Math.round(maxMatches)))
        : DEFAULTS.maxMatches,
      theme: fields.theme.value
    };
  }

  function save() {
    if (loading) return;
    settings = Object.assign({}, settings, readForm());
    try {
      const promise = api.storage.sync.set(settings);
      if (promise && typeof promise.catch === 'function') {
        promise.then(() => setStatus(t('saved'))).catch(() => setStatus(t('saveFailed')));
      } else {
        setStatus(t('saved'));
      }
    } catch (e) {
      try {
        const promise = api.storage.local.set(settings);
        if (promise && typeof promise.catch === 'function') promise.catch(() => {});
      } catch (e2) {
        // Ignore.
      }
      setStatus(t('saved'));
    }
  }

  function scheduleSave() {
    if (loading) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      save();
    }, 120);
  }

  function updateOutputs() {
    fields.widthOut.textContent = formatPixels(fields.width.value);
    fields.heightOut.textContent = formatPixels(fields.height.value);
    fields.contextCharsOut.textContent = formatChars(fields.contextChars.value);
  }

  function handleChange() {
    updateOutputs();
    scheduleSave();
  }

  fields.position.addEventListener('change', handleChange);
  fields.width.addEventListener('input', handleChange);
  fields.height.addEventListener('input', handleChange);
  fields.contextChars.addEventListener('input', handleChange);
  fields.maxMatches.addEventListener('input', handleChange);
  fields.theme.addEventListener('change', handleChange);
  fields.showContext.addEventListener('change', handleChange);
  fields.highlightAll.addEventListener('change', handleChange);
  fields.showMinimap.addEventListener('change', handleChange);
  fields.centerContent.addEventListener('change', handleChange);
  fields.interceptCtrlF.addEventListener('change', handleChange);
  fields.openWithSelection.addEventListener('change', handleChange);
  fields.scrollOnHover.addEventListener('change', handleChange);
  fields.hoverScrollDelay.addEventListener('input', handleChange);

  fields.reset.addEventListener('click', () => {
    if (saveTimer) clearTimeout(saveTimer);
    settings = Object.assign({}, DEFAULTS);
    applyToForm();
    loading = false;
    try {
      const promise = api.storage.sync.set(settings);
      if (promise && typeof promise.catch === 'function') promise.catch(() => {});
    } catch (e) {
      // Ignore.
    }
    setStatus(t('resetDone'));
  });

  try {
    api.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync' && area !== 'local') return;
      let any = false;
      for (const key of Object.keys(changes)) {
        if (!Object.prototype.hasOwnProperty.call(DEFAULTS, key)) continue;
        const next = changes[key].newValue;
        if (next === undefined || settings[key] === next) continue;
        settings[key] = next;
        any = true;
      }
      if (!any) return;
      const active = document.activeElement;
      // Do not overwrite a field the user is just editing.
      if (active && (active.tagName === 'INPUT' || active.tagName === 'SELECT')) return;
      applyToForm();
    });
  } catch (e) {
    // Ignore.
  }

  applyTranslations();

  (async () => {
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
    applyToForm();
    loading = false;
  })();
})();
