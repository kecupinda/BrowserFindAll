import { readFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve('.');
const cs = JSON.parse(await readFile(path.join(root, 'src/_locales/cs/messages.json'), 'utf8'));
const en = JSON.parse(await readFile(path.join(root, 'src/_locales/en/messages.json'), 'utf8'));

let failures = 0;
function check(name, condition, detail) {
  if (condition) {
    console.log('PASS  ' + name);
  } else {
    failures++;
    console.log('FAIL  ' + name + (detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''));
  }
}

const csKeys = Object.keys(cs).sort();
const enKeys = Object.keys(en).sort();
check('Czech and English message key sets match',
  JSON.stringify(csKeys) === JSON.stringify(enKeys),
  { onlyCs: csKeys.filter((k) => !enKeys.includes(k)), onlyEn: enKeys.filter((k) => !csKeys.includes(k)) });
check('messages are non-empty',
  csKeys.every((k) => cs[k].message && en[k].message));
check('substitution markers are consistent',
  csKeys.every((k) => {
    const csCount = new Set((cs[k].message.match(/\$\d/g) || []));
    const enCount = new Set((en[k].message.match(/\$\d/g) || []));
    return JSON.stringify([...csCount].sort()) === JSON.stringify([...enCount].sort());
  }));

const sources = [
  'src/content.js',
  'src/options.js',
  'src/options.html',
  'manifests/chrome.json',
  'manifests/firefox.json'
];
const used = new Map();
for (const file of sources) {
  const text = await readFile(path.join(root, file), 'utf8');
  const patterns = [
    /\bt\(\s*['"]([A-Za-z0-9_]+)['"]/g,
    /data-i18n(?:-title|-aria-label|-placeholder)?="([A-Za-z0-9_]+)"/g,
    /__MSG_([A-Za-z0-9_]+)__/g
  ];
  for (const regex of patterns) {
    let match;
    while ((match = regex.exec(text)) !== null) {
      const key = match[1];
      if (!used.has(key)) used.set(key, new Set());
      used.get(key).add(file);
    }
  }
}

const missingCs = [];
const missingEn = [];
for (const [key, files] of used) {
  if (!cs[key]) missingCs.push({ key, files: [...files] });
  if (!en[key]) missingEn.push({ key, files: [...files] });
}
check('every used key exists in Czech messages', missingCs.length === 0, missingCs);
check('every used key exists in English messages', missingEn.length === 0, missingEn);
check('every message key is used', csKeys.every((key) => used.has(key)),
  csKeys.filter((key) => !used.has(key)));

const manifest = JSON.parse(await readFile(path.join(root, 'manifests/chrome.json'), 'utf8'));
check('manifest declares default_locale', manifest.default_locale === 'en', manifest.default_locale);
check('manifest name is localized', manifest.name.startsWith('__MSG_'), manifest.name);

const firefoxManifest = JSON.parse(await readFile(path.join(root, 'manifests/firefox.json'), 'utf8'));
const gecko = firefoxManifest.browser_specific_settings?.gecko || {};
check('Firefox manifest declares no data collection',
  JSON.stringify(gecko.data_collection_permissions?.required) === JSON.stringify(['none']),
  gecko.data_collection_permissions);

console.log('');
console.log(failures === 0 ? 'ALL I18N CHECKS PASSED' : failures + ' I18N CHECK(S) FAILED');
if (failures) process.exitCode = 1;
