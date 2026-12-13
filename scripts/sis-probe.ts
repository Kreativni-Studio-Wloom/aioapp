/**
 * Fáze 0 (plán §11): ověření přihlášení do SIS a uložení fixtures pro parsery.
 *   SIS_LOGIN=… SIS_PASSWORD=… npx tsx scripts/sis-probe.ts [sis|cas|both]
 * - přihlásí se metodou A (přímý SIS) a/nebo B (CAS), změří čas
 * - stáhne hlavní stránky a uloží je ANONYMIZOVANÉ do src/lib/sis/__fixtures__/ (scripts/sis-anonymize.ts: jméno, adresy, datum
 *   a místo narození, rodné číslo, UKČO, čísla průkazu/indexu/účtu, e-maily, telefony, login, id session)
 * - test jedné session: nech otevřený SIS v prohlížeči, spusť skript a pak v prohlížeči klikni –
 *   pokud tě SIS odhlásí, drží jen jednu session na uživatele (plán §3.3).
 * Nic neodesílá (žádné `do=x…` akce).
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { loginWith } from "../src/lib/sis/auth";
import { sisRequest, sisUrl } from "../src/lib/sis/http";
import { parseIcalToken } from "../src/lib/sis/parse/misc";
import { anonymize, collectSecrets } from "./sis-anonymize";

const login = process.env.SIS_LOGIN;
const password = process.env.SIS_PASSWORD;
if (!login || !password) {
  console.error("Nastav SIS_LOGIN a SIS_PASSWORD.");
  process.exit(1);
}
const which = (process.argv[2] ?? "both") as "sis" | "cas" | "both";
const dir = join(process.cwd(), "src/lib/sis/__fixtures__");
mkdirSync(dir, { recursive: true });

const PAGES: [string, string, Record<string, string>][] = [
  ["home", "index.php", {}],
  ["term_zapsane", "term_st2/index.php", { do: "zapsane" }],
  ["term_zapsat", "term_st2/index.php", { do: "zapsat", typ: "mnp", pocet: "1000", btn_hledat: "Hledat" }],
  ["zkous_prehled", "zkous_st/index.php", { do: "prehled" }],
  ["zkous_plan", "zkous_st/index.php", { do: "studijni_plan" }],
  ["zkous_plneni", "zkous_st/index.php", { do: "prehled_plneni_planu" }],
  ["predm_zapsane", "predm_st2/index.php", { do: "zapsane" }],
  ["grupicek", "grupicek/index.php", {}],
  ["omne", "omne/index.php", {}],
  ["exporty", "harmonogram/index.php", { do: "exporty" }],
  ["zadost", "prezkumy_st/index.php", { do: "zadost" }],
  ["poplatky", "prezkumy_st/index.php", { do: "poplatky" }],
  ["stip", "wstip_st/index.php", { do: "stip" }],
  ["tisky", "stev_tisky/index.php", { do: "prehled" }],
];

async function main() {
let saved = false;
for (const m of which === "both" ? (["cas", "sis"] as const) : [which]) {
  const t0 = Date.now();
  try {
    const s = await loginWith(login!, password!, m);
    console.log(`login ${m}: OK za ${Date.now() - t0} ms`);
    if (saved) continue;
    saved = true;
    const pages: [string, string][] = [];
    for (const [name, path, params] of PAGES) {
      const t1 = Date.now();
      const r = await sisRequest(sisUrl(path, { ...params, id: s.sisId }), s.jar, { queue: "probe", timeoutMs: 90_000 });
      if (name === "term_zapsane") {
        const z = /do=zapsane&amp;sub=detail&amp;ztid=(\d+)/.exec(r.text)?.[1];
        if (z) {
          const d = await sisRequest(sisUrl("term_st2/index.php", { do: "zapsane", sub: "detail", ztid: z, id: s.sisId }), s.jar, { queue: "probe" });
          pages.push(["term_detail", d.text]);
          console.log("  term_detail:", d.status);
        }
      }
      if (name === "exporty") console.log("  iCal token nalezen:", !!parseIcalToken(r.text));
      pages.push([name, r.text]);
      console.log(`  ${name}: ${r.status} ${Date.now() - t1} ms`);
    }
    // personal values from omne are hidden on every page; nothing unanonymized touches the disk
    const omne = pages.find(([n]) => n === "omne")?.[1];
    const secrets = omne ? collectSecrets(omne) : [];
    for (const [name, html] of pages) writeFileSync(join(dir, `${name}.html`), anonymize(html, { sisId: s.sisId, login, secrets }));
  } catch (e) {
    console.log(`login ${m}: CHYBA ${e instanceof Error ? e.message : e}`);
  }
}
console.log(`Fixtures: ${dir} – před commitem zkontroluj, že v nich nejsou osobní údaje.`);
}

main();
