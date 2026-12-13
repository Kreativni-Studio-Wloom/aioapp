# Škola: klient SIS UK v AIO appce (implementační plán)

Cíl: v AIO appce bude **celý SIS** (`is.cuni.cz/studium`) v hezčím, rychlejším a mobilním podání, s trvalým přihlášením, upozorněními na změny a bezpečně provedenými akcemi (přihlášení na termín, zápis, …). Modul se jmenuje **Škola** (`/school`).

Podklad: průzkum živého SISu (jádro verze 3180, FSV, prosinec 2026), čtením stránek přihlášeného studenta. Nic se neodesílalo.

---

## 0. Co jsme zjistili (fakta, na kterých plán stojí)

### 0.1 Přihlášení a session
| Fakt | Detail |
|---|---|
| Dvě cesty přihlášení | **CAS UK** (`/studium/index.php?sso` → `cas.cuni.cz/cas/login?service=…verif.php?sso_login=1…` → zpět s ticketem) a **přímé přihlášení SIS** (`/studium/login.php`, formulář POST `verif.php`: `login`, `heslo` + skrytá pole `pie`, `tstmp`, `accode`, `id`). |
| CAS formulář | Apereo CAS, POST `login`: `username`, `password`, `execution` (z formuláře), `_eventId=submit`, `geolocation`. Žádné „zapamatovat si mě“. MFA je volitelné (bezpečnostní klíč přes `ldapuser.cuni.cz/idportal/mfa`); uživatel ho zapnuté nemá. |
| Session = cookie + id | HttpOnly cookie `PHPSESSID` (path `/studium/`) **a** 32znakový `id` v každé URL. Samotné `id` bez cookie nefunguje. |
| Životnost | `sess_ext.php` (POST `id=…`) vrací `expire="3600" maxextend="28800"`: **1 h nečinnosti, max. 8 h celkem**, pak nutné nové přihlášení. Stránka sama prodlužuje přes AJAX. |
| Odhlašování „na jiném místě“ | Během průzkumu SIS session ukončil hláškou *„Vaše předchozí přihlášení bylo ukončeno, je možné, že jste se přihlásil na jiném místě“*. Stalo se to hned po otevření modulu `loginy` (přesměrovává na `ldap.cuni.cz/search/login`). **Hypotéza: SIS drží jednu session na uživatele**, takže každé nové přihlášení (jiný prohlížeč, telefon, náš server) shodí to předchozí. Tím se vysvětluje i to, proč tě SIS „po každém použití odhlásí“. Ověřit ve fázi 0. |
| Rychlost | Běžná stránka **≈5 s**, modul Rozvrh **10–45 s**. SIS je pomalý, takže appka musí číst z vlastní cache, nikdy „živě při kliknutí“. |
| Kódování | HTML UTF‑8; CSV exporty **windows‑1250**. |

### 0.2 Klíčový objev: kalendářní feedy přes token (bez přihlášení)
`harmonogram/index.php?do=exporty` dává trvalé iCal adresy `…/studium/ical.php?typ=<typ>&token=<32hex>`:

| typ | obsah | ověřeno |
|---|---|---|
| `rozvrhng` | **můj rozvrh**: každý výskyt hodiny jako samostatná událost (145 událostí na ZS), stabilní `UID` = `<lístek>_<id výskytu>@<fakulta>`, místnost s adresou, vyučující | 200 OK za 0,6 s, **bez session** |
| `term_st2` | **moje termíny zkoušek**: UID `ZTIDzktermin<ztid><kód><typ>`, popis, „Odhlásit do“, místo | 200 OK, bez session |
| `stev` | moje události SIS | OK (teď prázdné) |
| `komise`, `esc`, `term_uc2` | komise, služební cesty, učitelské termíny | pro studenta nepodstatné |

Token se dá „vygenerovat / zneplatnit“. Rozvrh a termíny tak synchronizujeme **bez přihlašování**: rychle, spolehlivě a bez rizika, že shodíme session v prohlížeči. Změny rozvrhu (zrušená či přesunutá hodina) poznáme porovnáním výskytů podle UID.

Doplňkově umí Rozvrh: CSV export (`roz_muj_macro.php?…&csv=1`: id lístku, kód, název, den, čas v minutách, místnost, délka, první týden, počet týdnů, čtrnáctidenní výuka, učitelé), PDF a „export pro externí aplikace“ (`do_set_export.php?enable=true`, u uživatele zatím vypnutý; feed výše ho nepotřebuje).

### 0.3 Akce v SISu jsou obyčejné GET odkazy
Například `term_st2/index.php?do=xskrt&ztid=…` **odhlásí z termínu**, `do=xzapsat` přihlásí, `do=xhlidat` nastaví hlídání. Konvence SISu: **`do=x…` = akce, která něco mění.** Klient proto nesmí nikdy automaticky následovat odkazy; akce poběží jen přes explicitní allowlist (viz §6).

### 0.4 Veřejné bez přihlášení
`predmety` (detail předmětu: anotace, sylabus, literatura, podmínky zakončení…), část `rozvrhng` (rozvrhy lístků, učeben, vyučujících), `harmonogram`, `szz` (pozvánky). Tyhle stránky lze stahovat bez účtu a cachovat sdíleně pro všechny uživatele.

---

## 1. Inventář SISu (každý modul, každá podstránka)

Legenda zdroje: **T** = token feed (bez session), **S** = vyžaduje přihlášení, **P** = veřejné. Priorita: **1** = jádro, **2** = důležité, **3** = občas, **4** = jen odkaz ven.

### 1.1 Výuka
| Modul (`/studium/…`) | Podstránky (`do=`) | Data | Akce (zápis) | Zdroj | Pri |
|---|---|---|---|---|---|
| **Termíny zkoušek – přihlašování** `term_st2` | `zapsane` (moje termíny; filtr: zkoušky / nestudijní akce, denní/týdenní, i minulé), `zapsat` (vypsané termíny; filtr: typ = vybraný předmět / všechny nesplněné předměty / nesplněné části, předmět, vyučující, fakulta, katedra, budoucí, jen volné, stránkování `stev_page`, `pocet` 20–1000), `…&sub=detail&ztid=` (fakulta, garant, datum, hodina, konec, odhlásit do, zápis do, budova, místnost s adresou, učitel, **kapacita, počet přihlášených**, zkoušené předměty) | termíny, kapacity, lhůty, poznámky | `xzapsat` (Zapsat/Změnit termín), `xskrt` (Odhlásit), `xhlidat` (Nastav hlídání (n), tj. hlídání uvolnění místa v SISu) | S + T | 1 |
| **Výsledky zkoušek – prohlížení** `zkous_st` | `prehled` (výsledky: kód, název, typ examinace, pokus, výsledek, datum, zkoušející, typ, kredity, splněno za sem./celkem; filtr rok/semestr; součty kreditů P/PV/V, průměry), `studijni_plan` (celý plán: kód, název, typ, doporučený ročník, záměnnost, plnění; filtr; stromové zobrazení `xplan_strom`), `prehled_plneni_planu` (skupiny předmětů s minimy kreditů, plnění, vyučující, garant), `kontroly` (kontroly studijních povinností), `lhuty_sz` (evidence povinností k SZ, max. doba studia), `prehledpdf`, `redir.php?redir=pdf_vyspl[&cert=1]` (výpis splněných povinností, i s el. podpisem), export do Excelu | známky, kredity, plán | `xkontrola`/`xkontrola_vpp` (výpočet prospěchového a stipendijního průměru, kontrola pro vlastní potřebu podle ročníku), `zadost_akce`/`zadost_akce_szz` (**žádost na studijní oddělení**, tj. oficiální podání) | S | 1 |
| **Zápis předmětů a rozvrhu** `predm_st2` | `zapsane` (zapsané předměty: semestr, kredity, rozsah, typ zakončení, povinnost, rozvrhové lístky s časem a místem; součet kreditů), `zapis_plan` (zápis podle plánu: kapacita `zapsáno / limit / (celk.)`, doporučený ročník, záměnnost, začátek, rozsah, kredity, vyučující, garant; filtry jen volné / i nezapsatelné / všechny fakulty; strom), `zapis_filtr` (vlastní výběr), `kontrola` (žádost o kontrolu zápisu, datum a výsledek poslední kontroly, poslední změna), `ceka` (čekací listina), `nastaveni` (volba roku/semestru `xnastaveni`; tabulka fakult: povolen zápis / přednostní zápis / rozvrh) + `rozvrhng/redir.php?redir=rozvrh_zapis` (zápis na rozvrhové lístky) | zápis, kapacity | `xzapsat` (POST, zaškrtnuté předměty), zápis/odhlášení lístků v Rozvrhu, žádost o kontrolu, čekací listina, `xnastaveni` | S | 1 |
| **Rozvrh** `rozvrhng` | `roz_muj_macro` (týden: Normální), `roz_muj_blok` (Blokový, Celoroční), `roz_muj_micro` (Podrobný = každý týden s datem, číslem a paritou týdne), `roz_muj_export`; filtr režimu: všechny / nesplněné / košík / přihlašování na rozvrh / jen lístky, kde jsem přímo; přepínání semestrů ZS 23/24 … ZS 26/27; `roz_predmet_gl.php?gl=<lístek>` (detail lístku: typ, opakování, rozvržení, místo, délka, učitelé, studijní skupiny, **veřejná poznámka, vzkaz přihlášeným studentům**, aktuální/max. počet, přihlašování přes internet, katedra; tabulka výskytů týden/datum/čas/učebna/učitelé/poznámka); `roz_ucitel_macro`, `roz_ucebna_macro`, `roz_budova_macro`, `roz_student_macro`, `roz_predmet_find`, `roz_konzultace`, `sez_predmet` (přehledy), `roz_rezervace_prehled`, `roz_nastaveni` (výchozí fakulta a semestr) | rozvrh, lístky, změny | `do_add_bookmark` (košík), přihlašování na lístky, `do_set_export` | T (můj rozvrh), S/P (ostatní) | 1 |
| **Předměty** `predmety` | `search` (název, kód, shoda, hledat v anotaci/sylabu, fakulta, katedra, sekce, …), `ucit` (vyučující), `ustav` (katedry), `trida` (třídy), `klas` (klasifikace), `prohl` (prohlížení dle oborů/plánů), `setup`; **detail** `do=predmet&kod=` (anglický název, podoba výuky, zajišťuje, fakulta, platnost, semestr, kredity, rozsah/examinace, počet míst, kapacita, min. obsazenost, 4EU+, stav, jazyk, forma, další info (Moodle odkaz), opakovaný zápis, poznámka, garant, vyučující, třída, neslučitelnost, záměnnost; **Anotace, Podmínky zakončení, Sylabus, Literatura, Výsledky učení, Vstupní požadavky**; odkazy Zapsat, Termíny zkoušek, Rozvrh, Nástěnka; export charakteristiky do PDF) | katalog předmětů | – | P | 1 |
| **Studijní mezivýsledky** `grupicek` | seznam skupin (rok, kód, typ výuky, název, kdy a kde, lístek, poznámka; filtr aktuální/všechny roky, jen se mezivýsledky), `index_vysledky_inv.php?id_skupiny=` (body a dílčí výsledky), `index_seznam_inv.php` (seznam skupin předmětu) | průběžné body | – | S | 1 |
| **Státní závěrečné zkoušky** `szz_st` | `zkousky` (registrace na termíny SZZ: kód, název, datum splnění podmínek, pokus, termín, okruhy, výsledek, protokol; SZZ dle plánu; moje zapsané práce; předměty k práci; max. doba studia), `kontroly`, `pozvanky`, `tisk`, `seznam_kom` | SZZ, práce | přihlášení na termín SZZ (přes `term_st2`), zápis SZZ předmětu | S | 2 |
| **Témata prací** `dipl_st` | `main` (seznam prací, filtr fakulta/sekce/…), detail tématu | témata | výběr/přihlášení na téma | S | 2 |
| **Anketa** `anketa` | `predmety` (učitelské ankety: fakulta, předmět), `vysledky` (výsledky po letech 2002–2027) | ankety | **vyplnění ankety** (formuláře) | S | 3 |

### 1.2 Rozvrh, přijímačky, pomůcky
| Modul | Obsah | Akce | Zdroj | Pri |
|---|---|---|---|---|
| **Harmonogram** `harmonogram` | `filtr` (od, do, fakulta, název, poznámka; ~100 řádků na rok: zápis, zkouškové, prázdniny, lhůty), `exporty` (iCal tokeny, viz §0.2) | generovat/zneplatnit token, vybrat kalendáře `xexporty` | P + S | 1 |
| **Přijímací řízení** `prijimacky` | pro studenta prázdné / informační | – | S | 4 |
| **Evidence mobilit** `staze_uc` | `seznam` (moje stáže a výjezdy), `xnovy` (nová žádost), export XLS | nová žádost o mobilitu | S | 3 |
| **Komise** `komise` | `prehled` (komise dle fakulty, data) | – | S | 3 |
| **Pozvánky na SZZ a obhajoby** `szz` | `seznam`, `detail` (subkomise, datum, studenti) | – | P | 3 |
| **Přihlašování stáží** `prihlastaz` | samostatná aplikace s vlastním loginem | – | ven | 4 |

### 1.3 Ostatní (osobní agenda)
| Modul | Obsah | Akce | Zdroj | Pri |
|---|---|---|---|---|
| **Osobní údaje a nastavení** `omne` | jméno, adresy, telefon, e‑maily, UKČO, login, číslo průkazu, číslo indexu, fakulta, program, plán, obor, ročník, druh a forma, stav, datum zápisu, max. doba studia; `show_pdf_evid.php` (zápisový list PDF) + nastavení | změna kontaktů/nastavení | S | 2 |
| **Poplatky a žádosti** `prezkumy_st` | `zadost` (moje žádosti: typ, rok, semestr, stav (15 stavů od „Podáno“ po „Vyřízeno“), datum, znění), `zadost&sub=xedit&n=new` (nová žádost: obecná, zanechání studia, doktorské stipendium, ukončení přerušení), `poplatky` (typ, platnost, částka, uhrazeno, zbývá, přezkum) | **podat žádost** | S | 2 |
| **Stipendia** `wstip_st` | `stip` (vyplacená / zadané návrhy, po roce akademickém/kalendářním), `prospech_stip` | – | S | 2 |
| **Ubytovací a sociální stipendia** `stipendia` | přesměrování na externí aplikaci | – | ven | 4 |
| **Dokumenty** `stev_tisky` | `prehled` (dokumenty ke stažení: potvrzení, rozhodnutí) | stáhnout PDF | S | 2 |
| **Nástěnka** `nastenka` | `s_index` (Moje nástěnka: lístky podle filtrů), `x_hledat` (prohlížení), `s_filtr_novy`, `s_filtr_zapis` (filtr ze zápisu), `redir.php?kod=` (nástěnka předmětu) | vytvořit filtr | S | 2 |
| **Hledání osob** `kdojekdo` | hledání studentů / učitelů (fakulta, jméno) | – | S | 3 |
| **Souborový manažer** `soub_mana` | adresáře učitelů se soubory (`do=ucitele`, ~2 100 učitelů, `xadresaruzivatele`) | stáhnout soubor | S | 3 |
| **Přehled školitelů** `skolitel` | školitelé (doktorandi) | – | S | 4 |
| **Promoce** `promoce` | `promoce_rozvrh` (místnost, rok, měsíc, fakulta), `promoce_termin` (promoce/imatrikulace) | – | S | 3 |
| **Záložky** `bookmarks` | vlastní a sdílené záložky, štítky | – | S | 4 (nahradí appka) |
| **Rozcestník** `rozcestnik` | seznam aplikací (prázdný) | – | S | 4 |
| **Notifikace SIS** `notify_archive.php` + AJAX lišta (interval 180 s) | historie upozornění SIS | – | S | 2 |
| **Aktuality** (úvodní stránka) | např. termíny SZZ | – | S | 1 |
| **SIS4** `index.php?do=sis4` | odkaz na novou verzi SIS | – | ven | 4 |

### 1.4 Jen odkazy ven (otevřít v prohlížeči)
Moodle (`dl.cuni.cz`), UK Forum, UK Point, Centrální katalog (`ckis.cuni.cz`), Portál elektronických zdrojů, UKAŽ, E‑diplom (`diploma.cuni.cz`), Centrum Carolina, Platforma doktorského studia, Klub Alumni, 4EU+, Evidence programů CŽV, Pořádání akce s mezinárodní účastí, **Vyhledávání loginů** (`ldap.cuni.cz`). Ten **ze serveru nikdy neotevírat**: po něm SIS ukončil session.

---

## 2. Architektura

```
Prohlížeč / PWA ──► AIO (Next.js na Vercelu)
                     ├─ /school/*                     UI (server components + klient)
                     ├─ /api/school/*                 JSON pro klienta (cache-first)
                     ├─ /api/cron/sis                 synchronizace (volá Supabase pg_cron)
                     └─ src/lib/sis/
                          http.ts       cookie jar, timeouty, kódování, rate limit, single-flight
                          auth.ts       login (SIS přímý / CAS), detekce odhlášení, relogin, keepalive
                          ical.ts       token feedy (rozvrh, termíny, události), diff podle UID
                          parse/*.ts    čisté parsery HTML → typy (1 soubor na modul), testy na fixtures
                          actions.ts    allowlist akcí (zapsat/odhlásit termín, zápis, …) + potvrzení
                          links.ts      hluboké odkazy „Dokončit v SISu“ na přesnou stránku SISu
                          service.ts    sync, cache, změny, notifikace (userId first, bez Next importů)
                          summary.ts    getSchoolSummary(userId) pro domovskou stránku
                     DB (Supabase Postgres) ◄── tabulky sis_* (§4)
SIS (is.cuni.cz) ◄── jen ze serveru; prohlížeč s SISem nikdy nemluví přímo
```

Zásady:
- **Nejdřív to, co jde bez přihlášení.** Rozvrh a moje termíny (token feedy), harmonogram a katalog předmětů (veřejné) jsou vidět okamžitě; data, která potřebují session, se dotahují postupně do skeletonů. Detail v §7A.
- **Cache-first.** UI vždy okamžitě ukáže poslední uložená data s časem „aktualizováno před 3 min“ a na pozadí je obnoví (stale-while-revalidate, stejně jako `email/mail-cache.ts`).
- **Jedna session na uživatele, jeden požadavek najednou.** Fronta na uživatele (PHP session lock: souběžné požadavky na SIS se stejně řadí a zpomalují). Single-flight: dvě obrazovky, které chtějí stejnou stránku, sdílí jeden fetch.
- **Šetrnost.** Max. ~1 požadavek za 2 s na uživatele, žádné paralelní crawlování, žádné zbytečné obnovy (viz plán synchronizace §5). Hlavička `User-Agent: AIO-school-client`.
- **Parsery jsou čisté funkce** (`(html: string) => Typ`) bez sítě, testované na uložených a anonymizovaných HTML (`src/lib/sis/__fixtures__/*.html`, `npm test`).
- **Odolnost proti změnám SISu.** Parser vrací i `warnings` (chybějící sloupec, neznámá hlavička). Když se parsování rozbije, sekce ukáže poslední platná data s poznámkou „SIS změnil stránku, zobrazuji data z 13. 12.“ a řádek **Dokončit v SISu ↗** (§7B); do logu jde upozornění. Nic se tedy „nerozbije úplně“.
- **Nová závislost:** potřebujeme HTML parser na serveru. Doporučuju `node-html-parser` (malý, bez závislostí, rychlý). Konvence žádá souhlas s novým balíčkem, takže to schválit ve fázi 0. Alternativou je `linkedom` (plné DOM API, větší).

---

## 3. Přihlášení: „pořád přihlášený“

### 3.1 Jak to bude pro uživatele
1. **Nastavení → Škola → Připojit SIS:** login (číslo osoby nebo login), heslo, volba metody (výchozí *automaticky*). Jasně napsáno, že heslo se ukládá šifrovaně a k čemu.
2. Appka se jednou přihlásí, ověří a ukáže „Připojeno jako …, FSV, Komunikační studia, 1. ročník“.
3. Dál už se uživatel nikdy nepřihlašuje. V AIO je přihlášený trvale (stávající session a passkey) a do SISu se server přihlašuje sám, kdykoli je potřeba.
4. Volitelně **zadat iCal token** (nebo ho appka sama přečte z `harmonogram?do=exporty` při prvním přihlášení), aby rozvrh a termíny jely bez session.

### 3.2 Jak to funguje uvnitř (`auth.ts`)
- **Uložení:** `login` + `heslo` šifrované AES‑256‑GCM (zobecnit `src/lib/email/crypto.ts` na `src/lib/crypto.ts` s vlastním klíčem `SIS_ENCRYPTION_KEY`, bez fallbacku na klíč e-mailu). Šifrovaně se ukládá i cookie jar a token feedu. Heslo nikdy nejde do logů, klienta ani AI.
- **Session se drží „líně“:** neudržujeme ji 24/7. SIS stejně povolí max. 8 h a každé přihlášení je 2–4 požadavky. Session vznikne, když je potřeba (sync nebo akce), používá se, dokud platí, a když vyprší, proběhne tiché nové přihlášení.
- **Detekce odhlášení:** odpověď neobsahuje „odhlásit se“, obsahuje „Neoprávněný přístup“ / „neplatné přihlašovací údaje“, nebo přišel redirect na `login.php` / `cas.cuni.cz`. Pak relogin a jeden opakovaný pokus, víc ne.
- **Keepalive:** během delší práce (např. hlídání volných míst každých 10 min) `POST lib_class/sess_ext.php` mezi požadavky, aby session nevypršela uprostřed.
- **Metody loginu:**
  - **A. Přímý SIS login** (`login.php` → POST `verif.php`). Jednodušší, 2 požadavky, bez CAS. Výchozí, pokud projde test ve fázi 0.
  - **B. CAS** (`index.php?sso` → `cas.cuni.cz/cas/login` GET kvůli `execution` → POST `username/password/execution/_eventId=submit` → redirect se `ticket` → `verif.php?sso_login=1…`). Záloha. Pozná MFA stránku a v tom případě ukáže uživateli „SIS vyžaduje bezpečnostní klíč, automatické přihlášení nejde“.
- **Chyby:** špatné heslo (zastavit, žádné opakování: hrozí zablokování účtu, notifikace „změnil sis heslo?“), SIS nedostupný (exponenciální odklad), MFA (viz výše).
- **Odpojení:** `logoff.php`, smazání hesla, cookies, tokenu i všech `sis_*` dat uživatele.

### 3.3 Konflikt jedné session (hypotéza z §0.1)
Pokud SIS opravdu drží jen jednu session, pak když se server přihlásí, prohlížeč s otevřeným SISem se odhlásí, a naopak. Řešení:
- **Appka je hlavní místo pro SIS.** Všechno, co v SISu jde, bude i v appce (vlastní obrazovky), a co ne, má přesný odkaz „Dokončit v SISu“ (§7B), takže do SISu v prohlížeči skoro nebude potřeba chodit.
- **Tlačítko „Otevřít v SISu“** u každé obrazovky: appka na 60 min **pozastaví synchronizaci se session** (feedy přes token jedou dál, ty session nepotřebují), aby prohlížeč nebyl odhlašován. Pak se sync obnoví.
- **Synchronizace se session jen když je potřeba** (§5). Většinu dne nic neběží, takže kolize budou vzácné.
- Ve fázi 0 se to změří: server se přihlásí a ověří se, jestli session v prohlížeči přežije.

---

## 4. Datový model (Drizzle, `src/db/schema.ts`, aditivně)

| Tabulka | Účel | Klíčové sloupce |
|---|---|---|
| `sis_accounts` | připojení | `userId` (PK), `login`, `passwordEnc`, `method` (`sis`/`cas`/`auto`), `cookiesEnc`, `sisIdEnc`, `sessionAt`, `icalTokenEnc`, `faculty` (11230), `studyLabel`, `status` (`ok`/`bad_password`/`mfa`/`down`), `lastOkAt`, `lastError`, `pausedUntil` |
| `sis_cache` | generická cache stránek a parsovaných dat | `userId` (null = veřejné), `key` (např. `term_st2:zapsat`), `data` jsonb, `hash`, `fetchedAt`, `parserVersion`, `warnings` |
| `sis_lessons` | výskyty rozvrhu z iCal | `userId`, `uid`, `ticket` (`26aJKB007p1`), `courseCode`, `title`, `kind` (P/Cv), `start`, `end`, `room`, `address`, `teachers`, `status` (`active`/`cancelled`/`moved`), `firstSeenAt`, `lastSeenAt` |
| `sis_exam_terms` | termíny (moje i vypsané) | `userId`, `ztid`, `courseCode`, `type` (Zk/KZ/Z), `start`, `room`, `examiner`, `capacity`, `enrolled`, `deregisterUntil`, `registerUntil`, `registerFrom`, `note`, `registered` bool, `watch` bool |
| `sis_results` | výsledky | `userId`, `year`, `semester`, `courseCode`, `title`, `examType`, `attempt`, `grade`, `date`, `examiner`, `credits`, `obligation` (P/PV/V), `passedSem`, `passedTotal` |
| `sis_courses` | moje zapsané předměty + plán | `userId`, `year`, `semester`, `code`, `title`, `credits`, `hours`, `completion`, `obligation`, `tickets[]`, `inPlan`, `planGroup`, `recommendedYear`, `fulfilled` |
| `sis_course_catalog` | veřejné detaily předmětů (sdílené) | `code` (PK), `year`, `data` jsonb (anotace, sylabus, literatura, podmínky, …), `fetchedAt` |
| `sis_changes` | **feed změn** (pro notifikace a „Co je nového“) | `userId`, `kind` (`grade`, `exam_new`, `exam_seat`, `exam_changed`, `lesson_cancelled`, `lesson_moved`, `deadline`, `notice`, `request_status`, `stipend`, …), `refKey`, `payload` jsonb, `createdAt`, `readAt`, `pushedAt` |
| `sis_watches` | hlídání | `userId`, `kind` (`seat` na ztid / `new_term` pro předmět / `capacity` předmětu při zápisu), `target`, `autoAction` (`none`/`register`), `active`, `lastCheckedAt` |
| `sis_actions` | audit zápisů do SISu | `userId`, `action`, `params` jsonb, `preview` jsonb, `status` (`prepared`/`done`/`failed`/`expired`), `resultText`, `createdAt`, `doneAt` |

Citlivé údaje: **rodné číslo, adresy a číslo průkazu neukládat.** Parser `omne` je vynechá. Zobrazí se jen na vyžádání živým načtením, nikdy se necachují ani neposílají AI.

---

## 5. Synchronizace a aktualizace (aby se rozvrh a vše ostatní samo hlídalo)

Spouští je **Supabase pg_cron → `POST /api/cron/sis`** (stejný vzor jako `scripts/rest-push-cron.sql` a `CRON_SECRET`), protože Vercel cron je jen denní. Endpoint dostane seznam úloh a zpracuje je v časovém rozpočtu (`maxDuration` 300 s, rozvrhové stránky trvají až 45 s).

| Úloha | Zdroj | Frekvence | Co hlídá |
|---|---|---|---|
| Rozvrh | iCal `rozvrhng` (token) | **každých 30 min** (6–22 h), jinak 3 h | nové, zrušené a přesunuté hodiny (diff podle UID a času); jiná místnost |
| Moje termíny | iCal `term_st2` (token) | každých 30 min | změna času/místa termínu, nový termín v kalendáři |
| Vypsané termíny + kapacity | `term_st2?do=zapsat&typ=nesplnene` (session) | ve zkouškovém (harmonogram) **každých 15 min**, jinak 2× denně; když běží hlídání místa: **každých 5–10 min** jen pro sledované termíny (detail `sub=detail`) | nový termín pro nesplněný předmět, uvolněné místo, změna lhůt |
| Výsledky | `zkous_st?do=prehled` | ve zkouškovém každou hodinu, jinak denně | nová známka / zápočet → push |
| Mezivýsledky | `grupicek` | 2× denně | nové body |
| Zapsané předměty | `predm_st2?do=zapsane` | denně + po každé akci zápisu | změny zápisu, kontrola zápisu |
| Studijní plán, plnění | `zkous_st?do=studijni_plan`, `prehled_plneni_planu` | týdně + po nové známce | kredity, splněné skupiny |
| Harmonogram | `harmonogram` (veřejné) | denně | blížící se lhůty (zápis, zkouškové, SZZ) → připomínky |
| Aktuality, notifikace SIS | úvodní stránka, `notify_archive.php` | 2× denně | nové aktuality |
| Žádosti, poplatky, stipendia, dokumenty | `prezkumy_st`, `wstip_st`, `stev_tisky` | denně | změna stavu žádosti, nové stipendium nebo dokument |
| Nástěnka | `nastenka/s_index` | denně | nové lístky |
| Katalog předmětů | `predmety?do=predmet` (veřejné) | při prvním zobrazení, pak týdně | – |
| Ostatní moduly | odkaz „Dokončit v SISu“ | nesynchronizuje se | – |

Navíc **„Obnovit“** (pull-to-refresh) na každé obrazovce vynutí okamžitou obnovu té jedné stránky. Vynucená obnova má rate limit 1× za 30 s.

---

## 6. Akce v SISu (bezpečně a jednoduše)

Vzor jako u e‑mailu (`email_prepare_*` → potvrzení → `email_send_prepared`):

1. **Připravit:** server načte aktuální stav (např. detail termínu: kapacita, lhůty, jestli už nejsem přihlášený jinde) a vytvoří záznam `sis_actions` s náhledem.
2. **Potvrdit:** uživatel vidí „Přihlásit na Zk – Digitální komunikace, 27. 1. 2027 8:30, Hollar H215, odhlásit lze do 25. 1. 23:59“ a stiskne „Přihlásit“. Pro AI/MCP platí to samé: výslovné potvrzení uživatele.
3. **Provést:** jediný požadavek na přesně danou URL/formulář z allowlistu, pak znovu načíst stránku a **ověřit výsledek** (termín je v „Zapsané“). Teprve pak hlásit „Hotovo“. Chybovou hlášku SISu ukázat doslova.

Allowlist (nic jiného klient neprovede):
| Akce | SIS | Pozn. |
|---|---|---|
| Přihlásit / změnit termín | `term_st2?do=xzapsat&ztid&povinn&typ&sem&rl=-1&ret=` | „Změnit“ = přehlášení z jiného termínu téhož předmětu, v náhledu ukázat, ze kterého |
| Odhlásit z termínu | `term_st2?do=xskrt&ztid&povinn&typ&sem&ret=` | jen do „Odhlásit do“ |
| Hlídání v SISu | `term_st2?do=xhlidat&…` | SIS pak sám posílá e-mail; vedle toho máme vlastní hlídání s push |
| Zápis předmětů | `predm_st2` POST `do=xzapsat`, `zf=plan` + zaškrtnuté předměty | náhled: kredity před a po, kolize rozvrhu |
| Zápis/odhlášení rozvrhových lístků | `rozvrhng` (přihlašování na rozvrh) | přesné URL zjistit, až bude zápis otevřený (teď je mimo období) |
| Čekací listina | `predm_st2?do=ceka` | dtto |
| Žádost o kontrolu zápisu / studijních povinností | `predm_st2?do=kontrola`, `zkous_st?do=zadost_akce[_szz]` | **oficiální podání na SO**, takže dvojité potvrzení |
| Výpočet průměrů, kontrola pro vlastní potřebu | `zkous_st` POST `do=xkontrola[_vpp]` | neškodné |
| Generovat/zneplatnit iCal token | `harmonogram?do=exporty` | při připojení / odpojení |
| Podání žádosti (`prezkumy_st`), vyplnění ankety, nástěnkové filtry | formuláře | zatím „Dokončit v SISu“; vlastní formulář jen když se vyplatí |

**Automatické přihlášení na uvolněné místo** (volitelné u hlídání): uživatel ho předem výslovně povolí pro konkrétní termín; server pak při uvolnění místa provede akci sám a pošle push „Přihlášen na …“. Výchozí je jen upozornit.

Všechny akce: audit v `sis_actions`, nikdy se neopakují automaticky, CSRF (server actions Next) a ověření `userId`.

---

## 7. UI (`/school`): česky, monochrom, mobile-first podle `docs/CONVENTIONS.md`

Navigace: **Škola** v hlavním menu (ikona `GraduationCap`), na mobilu místo méně používané položky nebo v „Více“. Uvnitř segmentové záložky:

1. **Přehled** (`/school`): teď a dál (probíhající / další hodina s místností a odpočtem), dnešní a zítřejší rozvrh, nejbližší zkoušky s odpočtem a lhůtou odhlášení, **Co je nového** (feed `sis_changes`: nové známky, zrušené hodiny, nové termíny, uvolněná místa), blížící se lhůty z harmonogramu, aktuality SIS. Karta na domovské stránce AIO (`getSchoolSummary`).
2. **Rozvrh** (`/school/rozvrh`): den / týden / semestr, swipe mezi týdny, číslo a parita týdne, barevně odlišené přednášky a cvičení (v rámci monochromu: plná vs. obrysová karta), zrušené hodiny přeškrtnuté, změny zvýrazněné, tap = detail lístku (vyučující, místnost s mapou, vzkaz studentům, poznámka, výskyty, odkaz na předmět). Konflikty. Přepínač semestrů. Volitelně lze přidat vlastní události (konzultace).
3. **Zkoušky** (`/school/zkousky`): *Moje termíny* (karty s datem, místem, zkoušejícím, „odhlásit do“, tlačítko Odhlásit), *Vypsané* (seskupené podle předmětu: kapacita `obsazeno/kapacita` jako progress bar, filtr jen volné, Přihlásit / Změnit, **Hlídat místo**), *Hlídání* (aktivní watche), *Historie*.
4. **Výsledky** (`/school/vysledky`): známky podle semestru, kredity (P/PV/V) vs. cíl, **vážený průměr a průměr z ročníku** (počítané lokálně + výpočet SIS), pokusy, graf vývoje; mezivýsledky (body) u předmětů.
5. **Předměty** (`/school/predmety`): moje předměty (karta: kredity, zakončení, rozvrh, stav plnění, nejbližší termín, mezivýsledky, odkaz Moodle), **detail předmětu** (anotace, sylabus, literatura, podmínky zakončení, výsledky učení, vyučující, kapacita, záměnnosti a neslučitelnosti, rozvrh, termíny, nástěnka), vyhledávání v katalogu (fulltext v anotaci a sylabu).
6. **Studium** (`/school/studium`): studijní plán jako strom se skupinami a minimy kreditů, **progress k absolvování**, kontroly, SZZ (registrace, okruhy, termíny), kvalifikační práce, max. doba studia.
7. **Zápis** (`/school/zapis`): zapsané předměty a kredity, zápis podle plánu (kapacita, kolize s rozvrhem, kredity po zápisu), vlastní výběr, kontrola zápisu, čekací listina. Aktivní jen v období zápisu (podle tabulky „Povolen zápis“ v nastavení).
8. **Agenda** (`/school/agenda`): žádosti a jejich stavy, poplatky, stipendia, dokumenty ke stažení (PDF proxy), výpis splněných povinností, zápisový list, osobní údaje (živě, necachované), harmonogram.
9. **Další v SISu** (`/school/vice`): jednoduchý seznam všeho, co nemá vlastní obrazovku (anketa, hledání osob, souborový manažer, komise, promoce, mobility, pozvánky na SZZ, Moodle, knihovna…), každá položka jako řádek **Dokončit v SISu ↗** (§7B). Seznam je seskupený jako v SISu (Výuka, Pomůcky, Ostatní, Mimo SIS) a postupně se zkracuje, jak přibývají vlastní obrazovky.
10. **Nastavení** (`/settings` → Škola): připojení a odpojení, stav session, metoda přihlášení, token kalendáře, výběr notifikací, frekvence, „pozastavit sync na 1 h“ (otevírám SIS jinde), export vlastního iCal (rozvrh + zkoušky + lhůty), jazyk (CZ/EN, SIS má `/studium/eng/`).

Mikrointerakce: skeletony při prvním načtení, `AnimatedNumber` pro kredity a průměr, `Sheet` pro detaily, haptika při akcích, offline zobrazení z cache (PWA).

---

## 7A. Načítání: co je vidět hned a co se dotahuje

Nejčastější cesta je „otevřu appku → rozvrh nebo zkoušky“. Ta nesmí nikdy čekat na SIS.

### Tři vrstvy dat
| Vrstva | Co | Odkud | Kdy je k dispozici |
|---|---|---|---|
| **0 – okamžitě** | poslední známý stav všeho | localStorage/IndexedDB v zařízení + DB AIO | první vykreslení, i offline |
| **1 – bez přihlášení** | rozvrh, moje termíny zkoušek, moje události (token feedy), harmonogram, katalog předmětů (veřejné) | cron je stahuje **automaticky na pozadí** (§5) do DB, takže při otevření se SIS vůbec nevolá; při otevření se jen tiše zkontroluje stáří a feed (0,6 s) se případně obnoví | do ~300 ms z DB, i bez uloženého hesla |
| **2 – s přihlášením** | vypsané termíny a kapacity, výsledky, mezivýsledky, zapsané předměty, plán, agenda | session požadavky v pořadí podle priority (níže), každá sekce zvlášť | postupně, 5–45 s na stránku SISu; mezitím skeleton nebo poslední data |

### Pravidla
- **Nikdy prázdná obrazovka.** Má-li sekce uložená data, ukáže je hned (s jemným „aktualizováno před 2 h“ a malým spinnerem v rohu, když běží obnova). Skeleton jen když data nikdy nebyla.
- **Každá sekce se streamuje samostatně** (React `<Suspense>` po sekcích, server components). Pomalá sekce neblokuje ostatní ani navigaci.
- **Pořadí session požadavků** (fronta na uživatele, §2): to, na co se právě díváš, má přednost. Na Zkouškách: vypsané termíny → detail hlídaných termínů. Na Přehledu: nové výsledky → vypsané termíny → mezivýsledky. Zbytek (plán, agenda, nástěnka) jen na pozadí, až nic jiného nečeká.
- **Přihlášení do SISu se spouští spekulativně** hned při otevření `/school`, souběžně s vykreslením vrstvy 1, aby session byla připravená, než uživatel klepne na sekci, která ji potřebuje.
- **Prefetch:** po otevření appky se na pozadí (po vykreslení domovské stránky, `requestIdleCallback`) načte JSON Přehledu, Rozvrhu a Zkoušek; odkazy v navigaci Školy mají `prefetch`. Přepnutí mezi záložkami je tak okamžité.
- **Malé payloady:** API vrací jen to, co obrazovka zobrazí (rozvrh po týdnech, ne celý semestr), komprimované, s `ETag`; klient posílá `If-None-Match`.
- **Service worker** (Serwist) cachuje shell `/school` a poslední JSONy, takže appka z plochy ukáže rozvrh i v metru bez signálu.
- **Optimistické akce:** po potvrzení „Přihlásit na termín“ se karta hned přesune do Moje termíny se stavem „Odesílám…“ a po ověření v SISu se potvrdí nebo vrátí s chybou.

### Cíle (měřit v DevTools/Vercel Analytics)
| Metrika | Cíl |
|---|---|
| Rozvrh / Moje termíny, první obsah (s cache) | < 300 ms |
| Totéž bez cache v zařízení (data z DB) | < 1 s |
| Přepnutí záložky ve Škole | < 100 ms (prefetch) |
| Sekce se session, kde už jsou data v DB | okamžitě, obnova na pozadí |
| Žádný požadavek na SIS | blokuje vykreslení |

---

## 7B. „Dokončit v SISu“

Co nemá (zatím) vlastní obrazovku nebo akci, nebudeme napodobovat napůl. Ukáže se jako **jeden minimalistický řádek** přesně v místě, kde by to uživatel hledal:

```
┌───────────────────────────────────────────────┐
│ Vyplnění ankety                      SIS ↗    │
│ Tohle zatím uděláš v SISu.                    │
└───────────────────────────────────────────────┘
```
- Vzhled: `Row` s `text-muted` popiskem a malou ikonou `ArrowUpRight`; žádný rámeček navíc, žádné varovné barvy. Na detailu předmětu např. „Nástěnka předmětu · SIS ↗“, u zápisu mimo podporovaný režim „Zápis na rozvrhové lístky · SIS ↗“.
- Odkaz vede na **přesnou stránku** SISu (`links.ts` skládá URL: modul, `do=`, kód předmětu, `ztid`, semestr), ne na úvodní stránku. Přes `index.php?sso&ret=…`, aby se prohlížeč přihlásil jedním klepnutím přes CAS.
- Při kliknutí appka **pozastaví na 60 min synchronizaci se session** (§3.3), aby tě SIS v prohlížeči neodhlásil. Feedy bez přihlášení jedou dál. Po návratu do appky se zeptá jen nenápadným toastem „Hotovo v SISu? Obnovit data“.
- Stejný řádek se ukáže i jako **záchrana**, když parser některé stránky selže (§2).

---

## 7C. Design rozvrhu a zkoušek

Společné: monochrom podle tokenů (`bg-card`, `border-line`, `text-fg`/`text-muted`), font Geist, čísla `num` (tabulkové číslice), časy vždy `9:30–10:50` (pomlčka bez mezer, bez nul na začátku hodiny), data česky `st 27. 1.` (rok jen když není letošní), relativně kde to pomáhá („zítra“, „za 3 dny“). Názvy předmětů vždy celé (zalomit na 2 řádky, nezkracovat), kód předmětu jen jako drobný `text-subtle` doplněk. Jména vyučujících bez titulů v seznamech (`M. Vranka`), s tituly v detailu.

### Rozvrh
- **Den (výchozí na mobilu):** svislá časová osa jen od první do poslední hodiny dne (ne 6:30–20:00), řádky po 30 min v `border-line`. Hodina = karta přes svou délku: **název** (font-medium), pod ním `9:30–10:50 · C117 · Jinonice` v `text-muted`; typ výuky jako malý `Badge` („Přednáška“ / „Cvičení“). Přednáška = plná karta (`bg-card`), cvičení = obrysová (`border-line-strong`, průhledná): rozlišení bez barev.
- **Teď a dál:** probíhající hodina má tenkou plnou čáru vlevo (`bg-fg`) a progress, nad osou je vodorovná čára „teď“. Nad dnem pruh „Další: Sociální psychologie za 25 min · C117“.
- **Navazující přednáška + cvičení** téhož předmětu (např. 15:00–15:40 P, 15:40–16:20 Cv) se spojí do jedné karty s dělicí čarou, aby rozvrh nebyl rozdrobený.
- **Volna** delší než 60 min se zobrazí jako tichý řádek „pauza 1 h 40 min“.
- **Týden:** na desktopu mřížka Po–Pá (So/Ne jen když je výuka), na mobilu přehled dnů pod sebou s kompaktními řádky `9:30  Angličtina pro marketing I  H020`. Nahoře „11. týden · lichý“ a šipky / swipe mezi týdny; dnešní den zvýrazněný.
- **Změny:** zrušená hodina přeškrtnutá v `text-subtle` s popiskem „zrušeno“; přesunutá ukáže novou místnost nebo čas a malou tečku „změna“ (po zobrazení zmizí). Prázdný den: `Empty` „Dnes nemáš výuku“.
- **Detail (Sheet):** název, typ, čas, místnost s adresou (odkaz do Map), vyučující, vzkaz studentům a poznámka z lístku, všechny výskyty v semestru (zrušené přeškrtnuté), odkaz na detail předmětu a Moodle.

### Zkoušky
- **Moje termíny:** karty seřazené podle data, vlevo blok s datem (`27` velkým, `led · st` pod tím), vpravo název předmětu, `8:30 · Hollar H215`, zkoušející, typ (`Zkouška`, `Klasifikovaný zápočet`, `Zápočet` slovy, ne zkratky). Dole řádek lhůty „Odhlásit do ne 25. 1. 23:59“, který zčerná a ztuční, když zbývá < 48 h. Odpočet „za 6 dní“. Online termín (bez místnosti, odkaz na Moodle) má štítek „online“ a odkaz místo místnosti. Akce „Odhlásit“ schovaná v detailu (ne nahodilým klepnutím).
- **Vypsané termíny:** seskupené **podle předmětu** (sbalitelné, nesplněné předměty nahoře), uvnitř řádky termínů: datum, čas, místo, `obsazeno 88/90` s tenkým `ProgressBar`; plno = `text-muted` + tlačítko **Hlídat**; přihlášený termín má `Badge` „přihlášen“. Filtr `Segmented`: Vše / Volné / Hlídané. Přihlašování od (budoucí) jako „otevře se po 5. 1. 9:00“.
- **Hlídání:** chip „hlídám“ na kartě termínu, seznam aktivních hlídání s časem poslední kontroly.
- **Prázdné stavy** jsou lidské: „Na nic nejsi přihlášený. Vypsané termíny máš u 3 předmětů.“

### Výsledky (stejný jazyk)
Seznam podle semestru: název, typ, výsledek velkým písmem (`1`, `Z`, `A`, nesplněno = `—`), datum a zkoušející malým. Nahoře `Stat`y: kredity tento semestr / celkem, vážený průměr (`AnimatedNumber`), `ProgressBar` k 180 kreditům.

Před implementací obrazovek: návrh v kódu na skutečných datech z fixtures, ověřit světlý i tmavý režim a šířku 375 px; screenshot před a po.

---

## 8. Notifikace (web push, `src/lib/push.ts`)
Nastavitelné po typech: nová známka / zápočet · nové body v mezivýsledcích · nový termín pro nesplněný předmět · uvolněné místo na hlídaném termínu · změna nebo zrušení hodiny (dnes/zítra) · změna termínu zkoušky · připomínka „zítra zkouška v 8:30, H215“ (večer předem) · připomínka lhůty odhlášení (24 h předem) · lhůty z harmonogramu (zápis, SZZ) · změna stavu žádosti · nové stipendium nebo dokument · selhání přihlášení do SIS (změněné heslo). Ranní souhrn „Dnes máš 3 hodiny, první v 9:00 v C117“ (volitelně).

---

## 9. AI asistent a MCP (`src/lib/ai-tools.ts`)
Čtení: `school_today`, `school_schedule(from,to)`, `school_exams(view: mine|available)`, `school_results(year?)`, `school_course(code)`, `school_plan_progress`, `school_changes(since)`.
Zápis (prepare → potvrzení → execute): `school_prepare_exam_register`, `school_prepare_exam_unregister`, `school_watch_seat`, `school_execute_prepared`. Instrukce: vždy ukázat náhled a čekat na výslovné „ano“. Osobní údaje z `omne` AI nikdy nedostane.

---

## 10. Bezpečnost a soukromí
- Heslo, cookies, `id` session a iCal token jsou **šifrované v DB** (AES‑256‑GCM, klíč jen v env Vercelu), dešifrují se jen v paměti při požadavku.
- **SIS se volá jen ze serveru.** Klient nikdy nevidí cookies ani token, pouze naše API s `requireUser()` a filtrem `userId`.
- Allowlist akcí, potvrzení a audit (§6). Klient nikdy nenásleduje `do=x…` odkazy sám, neposílá formuláře bez potvrzení a ze serveru **nikdy neotevírá moduly, které shazují session** (`loginy`) ani externí přesměrování.
- Sanitizace HTML z SISu (odstranit `<script>`, `on*` atributy, iframe sandbox bez `allow-scripts`).
- Logy neobsahují HTML s osobními údaji. Chyby se logují jen jako `modul + status + warning`.
- Rate limit a šetrnost (§2): chráníme SIS i účet uživatele před podezřením z automatizace. Žádné hromadné stahování cizích dat (hledání osob jen na dotaz).
- Odpojení smaže všechna SIS data uživatele. GDPR: doplnit do zásad v `pravni/` (zpracovatel: vlastní server, data jen pro uživatele).
- Osobní použití: klient přistupuje jen k vlastnímu účtu, stejně jako prohlížeč. Respektovat pravidla IT UK.

---

## 11. Fáze implementace

| Fáze | Obsah | Hotovo, když |
|---|---|---|
| **0 – Ověření** (½ dne) | skript `scripts/sis-probe.ts`: přihlášení metodou A i B, test „přežije session v prohlížeči přihlášení serveru?“, rychlosti, uložení fixtures (anonymizovat!), schválení `node-html-parser` | víme metodu loginu a chování jedné session |
| **1 – Jádro** | `lib/sis/http.ts`, `auth.ts`, šifrování, `sis_accounts`, `sis_cache`, připojení v Nastavení, token feedy, `links.ts` + `/school/vice` (vše z SISu dostupné aspoň odkazem „Dokončit v SISu“) | přihlásím se jednou, appka drží session, každý modul SISu je v appce aspoň jako přesný odkaz |
| **2 – Rozvrh + přehled** | iCal sync (token), `sis_lessons`, diff změn, `/school` přehled, `/school/rozvrh` podle §7C, vrstvy načítání a skeletony podle §7A (Suspense po sekcích, lokální cache, prefetch, service worker), cron `/api/cron/sis` + pg_cron SQL, karta na domovské stránce | rozvrh se sám aktualizuje, zrušená hodina se ukáže a přijde push |
| **3 – Zkoušky** | Moje termíny z token feedu hned, vypsané termíny ze session do skeletonu; parsery `term_st2` (zapsané, zapsat, detail), `sis_exam_terms`, design §7C, akce přihlásit/odhlásit/změnit s potvrzením, hlídání míst a nových termínů, push | přihlásím se na termín z appky; při uvolnění místa přijde push do 10 min |
| **4 – Výsledky, předměty, studium** | `zkous_st` (přehled, plán, plnění, kontroly), `grupicek`, `predmety` detail a hledání, `predm_st2` zapsané, `/school/vysledky`, `/school/predmety`, `/school/studium` | průměr, kredity a progress plánu sedí se SISem |
| **5 – Zápis a agenda** | `predm_st2` zápis (v období zápisu ověřit přesné formuláře), rozvrhové lístky, čekací listina, SZZ, práce, žádosti, poplatky, stipendia, dokumenty, nástěnka, harmonogram a lhůty | vše z §1 s prioritou 1–3 má vlastní obrazovku, nebo přesný odkaz „Dokončit v SISu“ tam, kde ho uživatel hledá |
| **6 – AI, MCP, doladění** | AI nástroje, vlastní iCal feed ven, EN verze, offline, canary job (denně parsuje fixtures i živé stránky a hlásí změnu struktury SIS) | asistent umí „kdy mám zkoušku z metodologie?“ a „přihlas mě na volný termín“ (s potvrzením) |

Testy: parser na každou stránku (`*.test.ts`, `npm test`), unit test diffu rozvrhu, test detekce odhlášení a reloginu (mock SIS), `npx tsc --noEmit`, `npx eslint`. Ruční ověření akcí jen na skutečných termínech po potvrzení uživatele.

---

## 12. Otevřené otázky (k rozhodnutí před fází 1)
1. **Uložení hesla do SIS** (šifrovaně na serveru). Bez něj nejde „pořád přihlášený“ ani hlídání míst. Alternativa: jen token feedy (rozvrh a termíny) + ruční přihlášení pro zbytek.
2. **Nová závislost `node-html-parser`**: OK?
3. **Automatické přihlášení na uvolněné místo**: chceme vůbec (opt-in u každého hlídání)?
4. Pozice **Škola** v mobilní navigaci (spodní lišta má 5 míst: nahradit něco, nebo „Více“)?
5. Pokud se potvrdí jedna session na uživatele: stačí řešení z §3.3 (pozastavení syncu při otevření SISu)?
