/**
 * SIS iCal feeds (`ical.php?typ=…&token=…`): work without a session, answer in < 1 s. Pure parsing
 * plus mapping to lessons / exam terms and the diff that finds cancelled and moved lessons.
 */
import { sisRequest, sisUrl } from "./http";
import { clean, czDate, pragueIso } from "./parse/dom";

export type FeedType = "rozvrhng" | "term_st2" | "stev";

export type IcsEvent = { uid: string; summary: string; description: string; location: string; start: string; end: string; status?: string; raw: Record<string, string> };

export async function fetchFeed(type: FeedType, token: string) {
  const res = await sisRequest(sisUrl("ical.php", { typ: type, token }), {}, { queue: `ical:${token.slice(0, 8)}`, timeoutMs: 20_000 });
  if (res.status !== 200 || !/BEGIN:VCALENDAR/.test(res.text)) throw new Error(`Kalendář SIS (${type}) nejde načíst – je token platný?`);
  return parseIcs(res.text);
}

const unescape = (v: string) => v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");

/** ICS date → ISO. Handles `…Z` (UTC), floating local time with TZID (taken as Prague) and all-day dates. */
export function icsDate(value: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return new Date(value).toISOString();
  const [, y, mo, d, h, mi, s, z] = m;
  if (z) return new Date(Date.UTC(+y, +mo - 1, +d, +(h ?? 0), +(mi ?? 0), +(s ?? 0))).toISOString();
  return pragueIso(+y, +mo, +d, +(h ?? 0), +(mi ?? 0));
}

export function parseIcs(ics: string): IcsEvent[] {
  const lines = ics.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/);
  const out: IcsEvent[] = [];
  let cur: Record<string, string> | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") cur = {};
    else if (line === "END:VEVENT" && cur) {
      if (cur.UID && cur.DTSTART)
        out.push({
          uid: cur.UID,
          summary: clean(unescape(cur.SUMMARY ?? "")),
          description: unescape(cur.DESCRIPTION ?? "").trim(),
          location: clean(unescape(cur.LOCATION ?? "")),
          start: icsDate(cur.DTSTART),
          end: icsDate(cur.DTEND ?? cur.DTSTART),
          status: cur.STATUS,
          raw: cur,
        });
      cur = null;
    } else if (cur) {
      const i = line.indexOf(":");
      if (i < 0) continue;
      const name = line.slice(0, i).split(";")[0].toUpperCase();
      cur[name] = line.slice(i + 1);
    }
  }
  return out;
}

/* ── lessons ── */

export type FeedLesson = {
  uid: string;
  ticket: string | null;
  courseCode: string | null;
  title: string;
  kind: string | null;
  start: string;
  end: string;
  room: string | null;
  address: string | null;
  teachers: string[];
  note: string | null;
  cancelled: boolean;
};

/** `26aJKB007p1` → JKB007 + Přednáška; `x` = cvičení (SIS ticket convention). */
export function parseTicket(ticket: string) {
  const m = /^\d{2}[a-z]([A-Za-z0-9]+?)([pxs])(\d+)$/.exec(ticket);
  if (!m) return { code: null, kind: null };
  return { code: m[1], kind: m[2] === "p" ? "Přednáška" : m[2] === "x" ? "Cvičení" : "Seminář" };
}

const KIND_WORDS: [RegExp, string][] = [
  [/přednáška|\(P\)/i, "Přednáška"],
  [/cvičení|seminář|\(Cv\)|\(S\)/i, "Cvičení"],
];

export function toLesson(e: IcsEvent): FeedLesson {
  const ticket = /^([^_@]+)_/.exec(e.uid)?.[1] ?? null;
  const t = ticket ? parseTicket(ticket) : { code: null, kind: null };
  const desc = e.description;
  const teachers = [...desc.matchAll(/(?:vyučující|učitel[ée]?)\s*:\s*([^\n]+)/gi)].flatMap((m) => m[1].split(/[,;]/)).map(clean).filter(Boolean);
  let title = e.summary;
  // "JKB007 Sociální psychologie (P)" / "Sociální psychologie - přednáška"
  const codeInTitle = /^([A-Z]{2,}[A-Z0-9]*\d{2,})\s*[-–:]?\s*/.exec(title);
  const courseCode = t.code ?? codeInTitle?.[1] ?? null;
  if (codeInTitle) title = title.slice(codeInTitle[0].length);
  const kind = t.kind ?? KIND_WORDS.find(([r]) => r.test(e.summary) || r.test(desc))?.[1] ?? null;
  title = title.replace(/\s*[-–]\s*(přednáška|cvičení|seminář)$/i, "").replace(/\s*\((P|Cv|S|X)\)$/, "").trim();
  const [room, ...addr] = e.location.split(/,\s*/);
  const note = /(?:poznámka)\s*:\s*([^\n]+)/i.exec(desc)?.[1]?.trim() ?? null;
  return {
    uid: e.uid,
    ticket,
    courseCode,
    title: title || e.summary,
    kind,
    start: e.start,
    end: e.end,
    room: room || null,
    address: addr.join(", ") || null,
    teachers,
    note,
    cancelled: /CANCELLED/i.test(e.status ?? "") || /zrušen/i.test(e.summary),
  };
}

/* ── exam terms ── */

export type FeedExam = {
  ztid: string;
  courseCode: string | null;
  courseTitle: string;
  type: string | null;
  start: string;
  end: string;
  room: string | null;
  address: string | null;
  examiner: string | null;
  deregisterUntil: string | null;
  note: string | null;
};

const EXAM_TYPES: Record<string, string> = { Zk: "Zkouška", KZ: "Klasifikovaný zápočet", Z: "Zápočet", Kv: "Kolokvium" };
export const examTypeLabel = (t: string | null | undefined) => (t ? EXAM_TYPES[t] ?? t : null);

export function toExam(e: IcsEvent): FeedExam | null {
  const m = /^ZTIDzktermin(\d+)([A-Za-z0-9]+?)(Zk|KZ|Z|Kv)?(?:@.*)?$/.exec(e.uid);
  const ztid = m?.[1] ?? /(\d{4,})/.exec(e.uid)?.[1];
  if (!ztid) return null;
  const desc = e.description;
  const [room, ...addr] = e.location.split(/,\s*/);
  const until = /odhlásit\s+(?:se\s+)?do\s*:?\s*([0-9. :]+)/i.exec(desc)?.[1];
  const examiner = /(?:zkoušející|examinátor|vyučující)\s*:\s*([^\n]+)/i.exec(desc)?.[1]?.trim() ?? null;
  const title = e.summary.replace(/^(Zk|KZ|Z|zkouška|zápočet)\s*[-–:]\s*/i, "").replace(/^[A-Z]{2,}[A-Z0-9]*\d{2,}\s*[-–:]?\s*/, "");
  const noteLines = desc
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/odhlásit|zkoušející|examinátor|vyučující/i.test(l));
  return {
    ztid,
    courseCode: m?.[2] ?? /\b([A-Z]{2,}[A-Z0-9]*\d{2,})\b/.exec(e.summary)?.[1] ?? null,
    courseTitle: title || e.summary,
    type: m?.[3] ?? null,
    start: e.start,
    end: e.end,
    room: room || null,
    address: addr.join(", ") || null,
    examiner,
    deregisterUntil: czDate(until) ?? null,
    note: noteLines.join(" · ") || null,
  };
}

/* ── diff ── */

export type StoredLesson = { uid: string; start: string; room: string | null; status: string; title: string };
export type LessonDiff = { added: FeedLesson[]; moved: { lesson: FeedLesson; prevStart: string; prevRoom: string | null }[]; cancelled: StoredLesson[]; unchanged: FeedLesson[] };

/**
 * Compares the feed with what we stored. Only stored lessons inside the feed's time window can be
 * "cancelled" (a feed covers one semester; older occurrences are not missing, just out of range).
 */
export function diffLessons(stored: StoredLesson[], feed: FeedLesson[], now = new Date()): LessonDiff {
  const byUid = new Map(stored.map((s) => [s.uid, s]));
  const seen = new Set<string>();
  const res: LessonDiff = { added: [], moved: [], cancelled: [], unchanged: [] };
  for (const l of feed) {
    seen.add(l.uid);
    const s = byUid.get(l.uid);
    if (!s) res.added.push(l);
    else if (new Date(s.start).getTime() !== new Date(l.start).getTime() || (s.room ?? "") !== (l.room ?? "")) res.moved.push({ lesson: l, prevStart: s.start, prevRoom: s.room });
    else res.unchanged.push(l);
  }
  if (feed.length) {
    const min = Math.min(...feed.map((l) => +new Date(l.start)));
    const max = Math.max(...feed.map((l) => +new Date(l.start)));
    for (const s of stored) {
      const t = +new Date(s.start);
      if (!seen.has(s.uid) && s.status !== "cancelled" && t >= min && t <= max && t > now.getTime()) res.cancelled.push(s);
    }
  }
  return res;
}
