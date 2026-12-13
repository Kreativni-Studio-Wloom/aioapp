/**
 * Anonymization of saved SIS pages (fixtures for the parsers). Used by scripts/sis-probe.ts; run alone
 * it re-anonymizes the fixtures already on disk:
 *   npx tsx scripts/sis-anonymize.ts
 *
 * 1. On the personal-data page (omne) every sensitive value (name, birth date and place, birth number,
 *    addresses, phones, e-mails, login, UKČO, index, card and bank account numbers) is replaced.
 * 2. The same values (names, place, numbers, date) are then replaced on every other page too,
 *    together with the session id, login, iCal token, photo id, e-mails, phones and birth numbers.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SENSITIVE = /^(příjmení|jméno|rodné příjmení|datum narození|obec narození|stát narození|rodné číslo|.*adresa|.*telefon.*|.*e-mail.*|login|autentizace|číslo osoby.*|ukčo|číslo indexu|číslo průkazu.*|číslo účtu|číslo dokladu.*|státní občanství)\s*:?\s*$/i;
const ROW = /(<th[^>]*>\s*)([^<]*?)(\s*<\/th>\s*<td[^>]*>)([\s\S]*?)(<\/td>)/gi;

const strip = (s: string) => s.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Values worth hiding everywhere, read from the personal-data page. */
export function collectSecrets(omneHtml: string): string[] {
  const out = new Set<string>();
  for (const m of omneHtml.matchAll(ROW)) {
    if (!SENSITIVE.test(m[2])) continue;
    const v = strip(m[4]);
    if (!v || v === "-") continue;
    if (v.length >= 3) out.add(v);
    // single words of names and addresses, and long numbers (UKČO, PSČ, card…); short numbers stay
    for (const w of v.split(/[\s,;/]+/)) if ((/^\p{L}{3,}$/u.test(w) && !/^(CZ|ulice|obec)$/i.test(w)) || /^[0-9A-Z]{5,}$/.test(w)) out.add(w);
  }
  for (const m of omneHtml.matchAll(/oident=(\d{4,})/g)) out.add(m[1]);
  for (const s of out) if (/^(0+|X+)$/.test(s) || /^0+\/0+$/.test(s)) out.delete(s); // already anonymized
  return [...out].sort((a, b) => b.length - a.length);
}

export function anonymize(html: string, opts: { sisId?: string; login?: string; secrets?: string[] } = {}) {
  let out = html.replace(ROW, (all, a, label, b, _v, c) => (SENSITIVE.test(label) ? `${a}${label}${b}XXX${c}` : all));
  if (opts.sisId) out = out.replaceAll(opts.sisId, "0".repeat(32));
  if (opts.login) out = out.replace(new RegExp(`\\b${escapeRe(opts.login)}\\b`, "g"), "LOGIN");
  for (const s of opts.secrets ?? []) out = out.replace(new RegExp(`(?<![\\p{L}\\d])${escapeRe(s)}(?![\\p{L}\\d])`, "gu"), /^\d+$/.test(s) ? "0".repeat(s.length) : "XXX");
  return out
    .replace(/oident=\d+/g, "oident=0")
    .replace(/token=[0-9a-f]{32}/gi, `token=${"f".repeat(32)}`)
    .replace(/\b\d{6}\/?\d{3,4}\b/g, "000000/0000")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "student@example.cz")
    .replace(/(?<![\w=])(\+?420\s?)?\d{3}\s\d{3}\s\d{3}(?!\w)/g, "000 000 000");
}

/** CLI: re-anonymize src/lib/sis/__fixtures__/*.html in place, using omne.html for the secrets. */
if (process.argv[1]?.endsWith("sis-anonymize.ts")) {
  const dir = join(process.cwd(), "src/lib/sis/__fixtures__");
  const files = readdirSync(dir).filter((f) => f.endsWith(".html"));
  const secrets = files.includes("omne.html") ? collectSecrets(readFileSync(join(dir, "omne.html"), "utf8")) : [];
  for (const f of files) writeFileSync(join(dir, f), anonymize(readFileSync(join(dir, f), "utf8"), { secrets }));
  console.log(`Anonymizováno ${files.length} souborů (${secrets.length} citlivých hodnot).`);
}
