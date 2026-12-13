/** Client-safe formatting helpers for the school module. All times Europe/Prague. */
import { addDays, isoDate } from "@/lib/format";

const TZ = "Europe/Prague";
type D = Date | string | number;
const dt = (d: D) => (d instanceof Date ? d : new Date(d));

const hmF = new Intl.DateTimeFormat("cs-CZ", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: false });
const wdF = new Intl.DateTimeFormat("cs-CZ", { timeZone: TZ, weekday: "short" });
const wdLongF = new Intl.DateTimeFormat("cs-CZ", { timeZone: TZ, weekday: "long" });

const monF = new Intl.DateTimeFormat("cs-CZ", { timeZone: TZ, month: "short" });
/** "led" */
export const monShort = (d: D) => monF.format(dt(d)).replace(/\.$/, "");

/** 9:30 (no leading zero) */
export const hm = (d: D) => hmF.format(dt(d)).replace(/^0(\d)/, "$1");
/** 9:30–10:50 */
export const timeRange = (a: D, b: D) => `${hm(a)}–${hm(b)}`;
/** weekday short, e.g. "st" */
export const wd = (d: D) => wdF.format(dt(d));
export const wdLong = (d: D) => wdLongF.format(dt(d));

/** YYYY-MM-DD in Prague */
export const dayKey = (d: D) => isoDate(dt(d));
/** minutes since midnight in Prague */
export function minutesOfDay(d: D) {
  const [h, m] = hmF.format(dt(d)).split(":").map(Number);
  return h * 60 + m;
}

/** "st 27. 1." – year only when it is not the current one */
export function czDate(d: D | null | undefined, opts: { weekday?: boolean } = {}) {
  if (d == null) return "";
  const x = dt(d);
  const [y, m, day] = dayKey(x).split("-").map(Number);
  const cur = Number(isoDate().slice(0, 4));
  const base = `${day}. ${m}.${y !== cur ? ` ${y}` : ""}`;
  return opts.weekday === false ? base : `${wd(x)} ${base}`;
}
export const czDateTime = (d: D | null | undefined) => (d == null ? "" : `${czDate(d)} ${hm(d)}`);

export function dayDiff(d: D) {
  const a = Date.parse(isoDate() + "T00:00:00Z");
  const b = Date.parse(dayKey(d) + "T00:00:00Z");
  return Math.round((b - a) / 86400_000);
}

/** dnes / zítra / za 3 dny / za 8 dní / včera / před 3 dny */
export function relDays(d: D) {
  const n = dayDiff(d);
  if (n === 0) return "dnes";
  if (n === 1) return "zítra";
  if (n === -1) return "včera";
  if (n > 1) return `za ${n} ${n < 5 ? "dny" : "dní"}`;
  return `před ${-n} dny`;
}

export function durationText(min: number) {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} min`;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/** "za 25 min", "za 2 h 10 min" */
export function inText(ms: number) {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "teď";
  if (min < 24 * 60) return `za ${durationText(min)}`;
  const days = Math.floor(min / 1440);
  return `za ${days} ${days < 5 ? "dny" : "dní"}`;
}

/** "před 3 min" */
export function agoText(d: D, now = Date.now()) {
  const min = Math.round((now - dt(d).getTime()) / 60_000);
  if (min < 1) return "právě teď";
  if (min < 60) return `před ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `před ${h} h`;
  const days = Math.round(h / 24);
  return `před ${days} dny`;
}

export function plural(n: number, one: string, few: string, many: string) {
  return n === 1 ? one : n >= 2 && n <= 4 ? few : many;
}

const EXAM_TYPES: Record<string, string> = { Zk: "Zkouška", KZ: "Klasifikovaný zápočet", Z: "Zápočet", Kv: "Kolokvium" };
/** Zk → Zkouška (same map as examTypeLabel in @/lib/sis/ical, which is server-only) */
export const examTypeWord = (t: string | null | undefined) => (t ? EXAM_TYPES[t] ?? t : null);

/** "Mgr. Martin Vranka, Ph.D." → "M. Vranka" */
export function shortTeacher(name: string) {
  const parts = name
    .split(/[\s,]+/)
    .filter((p) => p && !/\.$/.test(p) && !/^(Ph\.?D|CSc|DrSc|MBA|BBA|MSc|Bc|Mgr|Ing|PhDr|JUDr|MUDr|RNDr|Doc|Prof)\.?$/i.test(p));
  if (parts.length < 2) return parts[0] ?? name;
  return `${parts[0][0]}. ${parts[parts.length - 1]}`;
}

/** Monday (YYYY-MM-DD) of the week containing iso. */
export function mondayOf(iso: string) {
  const wdn = new Date(iso + "T12:00:00Z").getUTCDay();
  return addDays(iso, -((wdn + 6) % 7));
}

export const mapsUrl = (q: string) => `https://maps.google.com/?q=${encodeURIComponent(q)}`;
export const docHref = (href: string) => `/api/school/doc?href=${encodeURIComponent(href)}`;
