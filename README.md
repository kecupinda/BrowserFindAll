# Find All – panel hledání na stránce

Rozšíření pro **Brave / Chrome** a **Firefox**, které najde všechny výskyty hledané fráze
na stránce a zobrazí je v přehledném panelu podobném panelu hledání ve VS Code.

Rozhraní je **lokalizované česky a anglicky** – jazyk se automaticky řídí jazykem
uživatelského rozhraní prohlížeče.

![Výsledky hledání v dolním panelu](test/shots/01-bottom-results.png)

## Co umí

- Najde **všechny výskyty** hledané fráze v textu stránky (i napříč inline elementy,
  např. `hledaná <strong>fráze</strong>`).
- Výsledky zobrazí jako seznam s **číslem výskytu**, **textem před** a **textem za**
  hledanou frází a typem bloku (odstavec, položka seznamu, buňka tabulky…).
- **Kliknutí na výsledek** na stránce odscrolluje na dané místo – i v případě, že je
  výskyt hluboko dole nebo uvnitř posouvacího boxu.
- **Najetí myší na výsledek** zvýrazní frázi přímo na stránce a rámečkem ukáže celý
  okolní blok (odstavec, buňku, položku seznamu…), takže se ve „zdi textu“ neztratí.
- Volitelně může najetí myší na výsledek **odscrollovat na výskyt**, pokud není vidět.
  Zpoždění tohoto odscrollování lze nastavit v milisekundách (0 = okamžitě).
- Volitelná **mapa dokumentu** (minimap) v panelu: schematická miniatura celé stránky
  se značkami všech výskytů a výrazným modrým rámečkem právě viditelné části.
  Kliknutím na mapu se posunete, kliknutím na značku přejdete na výskyt a tažením
  rámečku (nebo kamkoli po mapě) plynule posouváte stránku.
- Volitelné **vycentrování obsahu** pro široké monitory (ve výchozím stavu zapnuté):
  horní/dolní panel omezí šířku na max. 1100 px, obsah vycentruje a přestane se
  roztahovat do stran.
- Všechny výskyty jsou na stránce **zvýrazněné žlutě**, aktuální oranžově.
- Pohyb mezi výsledky: **Enter / Shift+Enter**, **F3 / Shift+F3**, šipky nahoru/dolů.
- Volitelně **převezme Ctrl+F** (dá se vypnout v nastavení).
- Panel lze umístit **dole, nahoře, vpravo nebo vlevo**, velikost měnit tažením za okraj
  nebo v nastavení.
- V horním/dolním panelu je celé záhlaví na **jednom řádku** (přepínače hledání, pole,
  navigace, nastavení, zavření); v postranním panelu zůstává dvouřádkové.
- Přepínače přímo v panelu: rozlišovat velikost písmen, celá slova, regulární výraz,
  zobrazovat kontext, zvýraznit všechny výskyty.
- Tmavý / světlý motiv nebo motiv podle systému.
- Při otevření panelu se předvyplní právě označený text na stránce.

## Instalace

Nejprve si složku `dist/` sestavte (ta se do repozitáře necommituje):

```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

### Brave (a Chrome/Edge)

1. Otevřete `brave://extensions` (v Chrome `chrome://extensions`).
2. Zapněte **Vývojářský režim**.
3. Klikněte na **Načíst rozbalené** a vyberte složku `dist/brave`.
4. Rozšíření se objeví na liště; kliknutím na ikonu otevřete/zavřete panel.

Případně lze nainstalovat zabalený ZIP z `dist/find-all-panel-brave-v1.0.0.zip`
(rozbalte jej a načtěte jako rozbalené rozšíření).

### Firefox

1. Otevřete `about:debugging#/runtime/this-firefox`.
2. Klikněte na **Načíst dočasný doplněk…** (Load Temporary Add-on).
3. Vyberte soubor `dist/firefox/manifest.json` nebo `dist/find-all-panel-firefox-v1.0.0.xpi`.

> Firefox Release nedovoluje trvalou instalaci nepodepsaných doplňků. Dočasný doplněk
> vydrží do restartu prohlížeče. Pro trvalou instalaci je potřeba doplněk podepsat
> (např. přes [AMO](https://addons.mozilla.org/developers/) a `web-ext sign`), nebo
> použít Firefox Developer Edition / Nightly s vypnutou kontrolou podpisů.

Manifest pro Firefox obsahuje `browser_specific_settings.gecko.data_collection_permissions`
s hodnotou `required: ["none"]` – rozšíření neshromažďuje ani neodesílá žádná data.
Tento údaj vyžaduje AMO u nově podávaných rozšíření.

## Ovládání

| Zkratka | Akce |
| --- | --- |
| `Ctrl` + `F` | Otevřít panel hledání (lze vypnout v nastavení) |
| `Ctrl` + `Shift` + `F` | Otevřít / zavřít panel |
| `Enter` | Další výskyt |
| `Shift` + `Enter` | Předchozí výskyt |
| `F3` / `Shift` + `F3` | Další / předchozí výskyt |
| `Esc` | Zavřít panel |

V panelu dále fungují tlačítka:

- `Aa` – rozlišovat velikost písmen
- `slova` – pouze celá slova
- `.*` – regulární výraz
- `kontext` – zobrazovat text před a za výskytem
- `vše` – zvýraznit všechny výskyty na stránce
- ikona sliderů – nastavení
- ikona šipky v kroužku – znovu prohledat stránku (užitečné u dynamických stránek)

## Nastavení

Nastavení se otevírá ikonou v panelu nebo z nabídky rozšíření.

- **Umístění panelu** – dole / nahoře / vpravo / vlevo.
- **Výška / šířka panelu** – výchozí velikost; tažením za okraj ji lze změnit i přímo.
- **Vycentrovat obsah panelu** – ve výchozím stavu zapnuto. Na širokých monitorech
  omezí šířku horního/dolního panelu na max. 1100 px a vycentruje toolbar i výsledky.
  Postranní panel se nemění.
- **Délka kontextu** – kolik znaků před a za výskytem se zobrazí.
- **Zobrazovat kontext**, **Zvýraznit všechny výskyty**.
- **Převzít Ctrl+F** – vypněte, pokud chcete používat nativní hledání prohlížeče
  (panel pak otevřete přes `Ctrl+Shift+F` nebo ikonu).
- **Předvyplnit označený text**.
- **Odscrollovat na výskyt při najetí myší** – pokud výsledek není na stránce vidět,
  najetí myší na něj odscrolluje. Výchozí stav je vypnuto.
- **Zpoždění odscrollování při najetí myší** – v milisekundách; `0` znamená okamžitě,
  vyšší hodnota brání skákání při rychlém přejíždění seznamem.
- **Zobrazit mapu dokumentu** – zapne svislou miniaturu celé stránky se značkami výskytů.
- **Maximální počet výskytů** – ochrana proti extrémně dlouhým stránkám.
- **Motiv** – podle systému / světlý / tmavý.

![Stránka nastavení](test/shots/07-options.png)

## Ukázky

Připravené **anglické screenshoty 1280 × 800** pro Chrome Web Store a Firefox AMO
jsou ve složce `store-assets/` (včetně doporučeného pořadí a popisků).

| Pravý panel | Tmavý motiv |
| --- | --- |
| ![Pravý panel](test/shots/04-right-dock.png) | ![Tmavý motiv](test/shots/05-dark.png) |

| Zvýraznění při najetí myší (Firefox) | Odscrollování na poslední výskyt (Firefox) |
| --- | --- |
| ![Hover ve Firefoxu](test/shots/firefox-02-hover.png) | ![Scroll ve Firefoxu](test/shots/firefox-03-scrolled.png) |

![Mapa dokumentu s vyznačenými výskyty](test/shots/08-minimap.png)

![Detail mapy dokumentu se zvýrazněnou viditelnou částí](test/shots/minimap-crop.png)

![Vycentrované rozložení na širokém monitoru](test/shots/09-centered-wide.png)

## Jak to funguje

1. Při hledání se projde DOM stránky a z viditelných textových uzlů se sestaví index
   po blocích (odstavec, položka seznamu, buňka tabulky…). Díky tomu funguje hledání
   i pro frázi rozdělenou mezi více elementů.
2. Hledaný výraz se hledá jako regulární výraz (s volitelnou case-insensitive variantou,
   celými slovy nebo uživatelským regexem).
3. Zvýraznění na stránce používá **CSS Custom Highlight API** (`::highlight`), takže
   se nijak nemění DOM stránky a stránka se nerozbije.
4. Panel je izolovaný ve **shadow DOM**, takže jej neovlivňují styly stránky.
5. Při otevření panelu dole/nahoře se do dokumentu vloží neviditelný spacer, aby se
   i poslední výskyt na stránce dal odscrollovat nad panel (jinak by zůstal pod ním).
6. Mapa dokumentu je schematická: z textových bloků se vykreslí miniatura rozložení
   stránky, do ní se zakreslí značky výskytů a rámeček viditelné části. Kliknutí na
   mapu nebo na značku odpovídajícím způsobem posune stránku.

## Omezení

- Hledá se pouze v **hlavním rámci** stránky; text v `iframe` se neprohledává.
- Neprohledává se text v **uzavřeném shadow DOM** a v `canvas`/PDF prohlížeči.
- Vynechává se text ve skrytých prvcích, formulářových polích (`input`, `textarea`),
  skriptech a podobně – stejně jako nativní hledání.
- Fráze, která by přesahovala mezi dva samostatné bloky (např. mezi dva odstavce),
  se nenajde; uvnitř jednoho bloku (i přes inline elementy) ano.
- Postranní panel obsah stránky **překrývá** (jako postranní lišta). Pokud vadí,
  použijte dolní panel nebo panel zmenšete/zavřete.
- Mapa dokumentu je **schematická miniatura** složená z textových bloků, ne skutečný
  screenshot stránky. Nezobrazuje obrázky ani přesné rozložení grafiky.
- Ve starších Firefoxech bez CSS Custom Highlight API (před verzí 140) funguje
  zvýraznění při najetí a kliknutí přes překryvné rámečky, ale trvalé žluté
  zvýraznění všech výskytů se nezobrazí.
- Na stránkách, které samy obsluhují `Ctrl+F` (např. Google Docs), může být vhodné
  převzetí `Ctrl+F` vypnout v nastavení.

## Struktura projektu

```
src/                 zdrojové soubory rozšíření
  content.js         panel, index textu, hledání, zvýrazňování
  page.css           styly pro ::highlight na stránce
  background.js      toolbar, klávesová zkratka, otevření nastavení
  options.html/css/js nastavení
  icons/             ikony
  _locales/cs/       české texty (messages.json)
  _locales/en/       anglické texty (messages.json)
manifests/
  chrome.json        manifest pro Brave/Chrome (MV3, service worker)
  firefox.json       manifest pro Firefox (MV3, background scripts)
dist/                výstup buildu (brave/, firefox/, ZIPy, XPI)
test/                ukázková stránka a automatické testy
build.ps1            sestaví dist/ a ZIPy
```

## Vývoj a build

```powershell
# sestavení dist\brave, dist\firefox a ZIPů
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

Zdroje se needitují v `dist/`; po změně v `src/` nebo `manifests/` je potřeba spustit
build (nebo v prohlížeči znovu načíst rozšíření).

### Automatické testy

Testy používají ukázkovou stránku `test/demo.html` a prohlížeče spouštějí na pozadí.

```powershell
# lokální HTTP server (v jednom okně)
python -m http.server 8765 --bind 127.0.0.1 --directory test

# Brave/Chrome kompatibilní test v Microsoft Edge (Chromium) přes CDP
node test/test-edge.mjs

# Firefox test přes Marionette (vyžaduje nainstalovaný Firefox)
node test/test-firefox.mjs

# statická kontrola překladů (parita klíčů cs/en, použité klíče)
node test/test-i18n.mjs

# běhový test lokalizace v Edge pro cs-CZ i en-US
node test/test-i18n-browser.mjs
```

Testy ověřují otevření panelu, počet výskytů, kontext, zvýraznění, hover, kliknutí
a odscrollování, mapu dokumentu, tažení v mapě, zpoždění hover-scrollu, centrované
rozložení, přepínání nastavení, tmavý motiv, otevření stránky nastavení a lokalizaci
do češtiny i angličtiny. Vyžadují Node.js 22+ (kvůli globálnímu `WebSocket`).

## Oprávnění

Rozšíření používá:

- `storage` – uložení nastavení,
- přístup ke všem stránkám (`<all_urls>`) – aby mohl panel běžet na libovolné stránce
  a mohl přeskočit `Ctrl+F`.

Data se nikam neposílají; vše běží lokálně v prohlížeči.

## Licence

[Mozilla Public License 2.0](LICENSE) – zdrojové kódy lze volně používat, upravovat
i šířit, včetně komerčního použití; upravené soubory musí zůstat pod MPL 2.0.
