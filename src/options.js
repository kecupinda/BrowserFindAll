/* Find All - options page */

'use strict';

(() => {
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
    trimWhitespace: true,
    regex: false,
    highlightAll: true,
    interceptCtrlF: true,
    openWithSelection: true,
    scrollOnType: true,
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

  const fields = {
    position: document.getElementById('positionGroup'),
    width: document.getElementById('width'),
    widthOut: document.getElementById('widthOut'),
    widthField: document.getElementById('widthField'),
    height: document.getElementById('height'),
    heightOut: document.getElementById('heightOut'),
    heightField: document.getElementById('heightField'),
    sizeRow: document.querySelector('.field.two-col'),
    contextChars: document.getElementById('contextChars'),
    contextCharsOut: document.getElementById('contextCharsOut'),
    showContext: document.getElementById('showContext'),
    ignoreDiacritics: document.getElementById('ignoreDiacritics'),
    trimWhitespace: document.getElementById('trimWhitespace'),
    highlightAll: document.getElementById('highlightAll'),
    showMinimap: document.getElementById('showMinimap'),
    centerContent: document.getElementById('centerContent'),
    centerContentRow: document.getElementById('centerContentRow'),
    smoothScroll: document.getElementById('smoothScroll'),
    interceptCtrlF: document.getElementById('interceptCtrlF'),
    openWithSelection: document.getElementById('openWithSelection'),
    scrollOnType: document.getElementById('scrollOnType'),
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

  function applyPlatformHints() {
    // The commands API uses MacCtrl on macOS; show ⌘ in the shortcut table.
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform || '');
    if (!isMac) return;
    for (const kbd of document.querySelectorAll('.keys kbd, .hint kbd')) {
      if (kbd.textContent === 'Ctrl') kbd.textContent = '⌘';
    }
  }

  function formatPixels(value) {
    return String(value) + ' px';
  }

  function formatChars(value) {
    const count = Number(value) || 0;
    if (locale !== 'cs') {
      return count === 1 ? t('charsUnitOne', [String(count)]) : t('charsUnit', [String(count)]);
    }
    if (count === 1) return t('charsUnitOne', [String(count)]);
    if (count >= 2 && count <= 4) return t('charsUnitFew', [String(count)]);
    return t('charsUnit', [String(count)]);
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

  function isFloatingPosition() {
    return selectedPosition() === 'floating';
  }

  function sizeFromSettings() {
    if (isFloatingPosition()) {
      return {
        width: Number(settings.floatWidth) || DEFAULTS.floatWidth,
        height: Number(settings.floatHeight) || DEFAULTS.floatHeight
      };
    }
    return {
      width: Number(settings.width) || DEFAULTS.width,
      height: Number(settings.height) || DEFAULTS.height
    };
  }

  // Centering only affects the top/bottom docks; the floating panel sizes
  // itself, so the checkbox is hidden for the other positions.
  function updateCenterVisibility() {
    const position = selectedPosition();
    const visible = position === 'bottom' || position === 'top';
    if (fields.centerContentRow) fields.centerContentRow.style.display = visible ? '' : 'none';
  }

  function syncSliders() {
    const size = sizeFromSettings();
    fields.width.value = String(size.width);
    fields.height.value = String(size.height);
    updateOutputs();
  }

  // Only the dimension that matters for the chosen position is shown: the
  // height for top/bottom, the width for left/right, both for the floating panel.
  function updateSizeVisibility() {
    const position = selectedPosition();
    const showHeight = position === 'bottom' || position === 'top' || position === 'floating';
    const showWidth = position === 'left' || position === 'right' || position === 'floating';
    if (fields.heightField) fields.heightField.style.display = showHeight ? '' : 'none';
    if (fields.widthField) fields.widthField.style.display = showWidth ? '' : 'none';
    if (fields.sizeRow) fields.sizeRow.classList.toggle('single', !(showHeight && showWidth));
  }

  function applyToForm() {
    const positionInput = fields.position.querySelector(
      'input[name="position"][value="' + settings.position + '"]'
    );
    if (positionInput) positionInput.checked = true;

    syncSliders();

    fields.contextChars.value = String(settings.contextChars);
    fields.contextCharsOut.textContent = formatChars(settings.contextChars);

    fields.showContext.checked = !!settings.showContext;
    fields.ignoreDiacritics.checked = !!settings.ignoreDiacritics;
    fields.trimWhitespace.checked = !!settings.trimWhitespace;
    fields.highlightAll.checked = !!settings.highlightAll;
    fields.showMinimap.checked = !!settings.showMinimap;
    fields.centerContent.checked = !!settings.centerContent;
    fields.smoothScroll.value = ['smart', 'always', 'never'].includes(settings.smoothScroll)
      ? settings.smoothScroll
      : DEFAULTS.smoothScroll;
    fields.interceptCtrlF.checked = !!settings.interceptCtrlF;
    fields.openWithSelection.checked = !!settings.openWithSelection;
    fields.scrollOnType.checked = !!settings.scrollOnType;
    fields.scrollOnHover.checked = !!settings.scrollOnHover;
    fields.hoverScrollDelay.value = String(settings.hoverScrollDelay);
    fields.maxMatches.value = String(settings.maxMatches);
    fields.theme.value = settings.theme;
    updateCenterVisibility();
    updateSizeVisibility();
  }

  function readForm() {
    const maxMatchesValue = fields.maxMatches.value.trim();
    const maxMatches = maxMatchesValue === '' ? DEFAULTS.maxMatches : Number(maxMatchesValue);
    const delayValue = fields.hoverScrollDelay.value.trim();
    const rawDelay = delayValue === '' ? DEFAULTS.hoverScrollDelay : Number(delayValue);
    const size = {
      width: Number(fields.width.value),
      height: Number(fields.height.value)
    };
    const sizeKeys = isFloatingPosition()
      ? { floatWidth: size.width, floatHeight: size.height }
      : size;
    return Object.assign({
      position: selectedPosition(),
      contextChars: Number(fields.contextChars.value),
      showContext: fields.showContext.checked,
      ignoreDiacritics: fields.ignoreDiacritics.checked,
      trimWhitespace: fields.trimWhitespace.checked,
      highlightAll: fields.highlightAll.checked,
      showMinimap: fields.showMinimap.checked,
      centerContent: fields.centerContent.checked,
      smoothScroll: ['smart', 'always', 'never'].includes(fields.smoothScroll.value)
        ? fields.smoothScroll.value
        : DEFAULTS.smoothScroll,
      interceptCtrlF: fields.interceptCtrlF.checked,
      openWithSelection: fields.openWithSelection.checked,
      scrollOnType: fields.scrollOnType.checked,
      scrollOnHover: fields.scrollOnHover.checked,
      hoverScrollDelay: Number.isFinite(rawDelay)
        ? Math.min(2000, Math.max(0, Math.round(rawDelay)))
        : DEFAULTS.hoverScrollDelay,
      maxMatches: Number.isFinite(maxMatches)
        ? Math.min(20000, Math.max(100, Math.round(maxMatches)))
        : DEFAULTS.maxMatches,
      theme: fields.theme.value
    }, sizeKeys);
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

  fields.position.addEventListener('change', () => {
    updateCenterVisibility();
    updateSizeVisibility();
    syncSliders();
    scheduleSave();
  });
  fields.width.addEventListener('input', handleChange);
  fields.height.addEventListener('input', handleChange);
  fields.contextChars.addEventListener('input', handleChange);
  fields.maxMatches.addEventListener('input', handleChange);
  fields.theme.addEventListener('change', handleChange);
  fields.showContext.addEventListener('change', handleChange);
  fields.ignoreDiacritics.addEventListener('change', handleChange);
  fields.trimWhitespace.addEventListener('change', handleChange);
  fields.highlightAll.addEventListener('change', handleChange);
  fields.showMinimap.addEventListener('change', handleChange);
  fields.centerContent.addEventListener('change', handleChange);
  fields.smoothScroll.addEventListener('change', handleChange);
  fields.interceptCtrlF.addEventListener('change', handleChange);
  fields.openWithSelection.addEventListener('change', handleChange);
  fields.scrollOnType.addEventListener('change', handleChange);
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
  applyPlatformHints();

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
