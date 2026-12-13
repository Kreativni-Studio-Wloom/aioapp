/**
 * Export to Apple (or any) Calendar as .ics: one lesson ticket as a weekly recurring event, one exam
 * term as a single event. Room and place always go into the location, the title and the notes.
 * Times are written as Europe/Prague wall-clock (TZID) so the series stays put over DST changes.
 */
import { addDays } from "@/lib/format";
import { examTypeLabel } from "./ical";

type LessonLike = {
  id: string;
  ticket: string | null;
  courseCode: string | null;
  title: string;
  kind: string | null;
  start: Date;
  end: Date;
  room: string | null;
  address: string | null;
  teachers: string[];
  note: string | null;
  status: string;
};

type ExamLike = {
  ztid: string;
  courseCode: string | null;
  courseTitle: string | null;
  type: string | null;
  start: Date | null;
  end: Date | null;
  room: string | null;
  address: string | null;
  examiner: string | null;
  deregisterUntil: Date | null;
  note: string | null;
};

const PROD = "-//aio//Skola//CS";
const TZ = "Europe/Prague";

/* ── formatting ── */

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

/** RFC 5545 line folding at 75 octets. */
function fold(line: string) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let len = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (len + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      len = 0;
    }
    cur += ch;
    len += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

const pragueParts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** Date → `YYYY-MM-DD` + `HHMM` in Prague. */
function local(d: Date) {
  const p = Object.fromEntries(pragueParts.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}${p.minute}` };
}
const localStamp = (date: string, time: string) => `${date.replace(/-/g, "")}T${time}00`;
const utcStamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

const VTIMEZONE = [
  "BEGIN:VTIMEZONE",
  `TZID:${TZ}`,
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0200",
  "TZNAME:CEST",
  "DTSTART:19700329T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0200",
  "TZOFFSETTO:+0100",
  "TZNAME:CET",
  "DTSTART:19701025T030000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
];

function calendar(events: string[][], name: string) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", `PRODID:${PROD}`, "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${esc(name)}`, ...VTIMEZONE, ...events.flat(), "END:VCALENDAR"];
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** "S3, Celetná 20, Praha 1" – room first, then the place. */
export const locationOf = (room: string | null, address: string | null) => [room, address].filter(Boolean).join(", ");

function notes(parts: [string, string | null | undefined][]) {
  return parts
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

/* ── lessons ── */

const kindShort = (k: string | null) => (k === "Přednáška" ? "přednáška" : k === "Cvičení" ? "cvičení" : k === "Seminář" ? "seminář" : k?.toLowerCase() ?? null);

function lessonSummary(l: LessonLike) {
  const kind = kindShort(l.kind);
  return `${l.title}${kind ? ` (${kind})` : ""}${l.room ? ` · ${l.room}` : ""}`;
}

function lessonDescription(l: LessonLike) {
  return notes([
    ["Učebna", l.room],
    ["Místo", l.address],
    ["Typ", l.kind],
    ["Předmět", l.courseCode],
    ["Vyučující", l.teachers.join(", ") || null],
    ["Poznámka", l.note],
  ]);
}

/** Weekday + start time + end time + room: what has to match for an occurrence to be part of the series. */
const slotKey = (l: LessonLike) => {
  const s = local(l.start);
  return `${new Date(s.date + "T12:00:00Z").getUTCDay()}|${s.time}|${local(l.end).time}|${l.room ?? ""}`;
};

export type LessonSeriesInfo = { first: string; last: string; intervalWeeks: number; count: number; extra: number };

/**
 * Builds the series for one ticket. The most common slot (weekday, time, room) becomes the weekly
 * RRULE from its first occurrence until `until` (default: the last occurrence SIS knows). Weeks
 * without lesson inside SIS's range become EXDATEs (holidays, cancelled); occurrences off the
 * pattern (moved, other room) are added as separate events. A later `until` keeps repeating.
 */
export function lessonSeries(occurrences: LessonLike[], opts: { until?: string | null } = {}) {
  const active = occurrences.filter((o) => o.status !== "cancelled").sort((a, b) => +a.start - +b.start);
  if (!active.length) return null;

  const bySlot = new Map<string, LessonLike[]>();
  for (const o of active) bySlot.set(slotKey(o), [...(bySlot.get(slotKey(o)) ?? []), o]);
  const main = [...bySlot.values()].sort((a, b) => b.length - a.length || +a[0].start - +b[0].start)[0];
  const base = main[0];
  const firstLocal = local(base.start);
  const endLocal = local(base.end);

  // every other week (A/B parity) → INTERVAL=2
  const mainDates = main.map((o) => local(o.start).date);
  const gaps = mainDates.slice(1).map((d, i) => Math.round((Date.parse(d) - Date.parse(mainDates[i])) / (7 * 86400_000)));
  const intervalWeeks = gaps.length && gaps.every((g) => g % 2 === 0) ? 2 : 1;

  const lastKnown = local(active[active.length - 1].start).date;
  const until = opts.until && /^\d{4}-\d{2}-\d{2}$/.test(opts.until) && opts.until >= firstLocal.date ? opts.until : lastKnown;

  const mainSet = new Set(mainDates);
  const exdates: string[] = [];
  let last = firstLocal.date;
  for (let d = firstLocal.date; d <= until; d = addDays(d, 7 * intervalWeeks)) {
    last = d;
    if (d <= lastKnown && !mainSet.has(d)) exdates.push(d);
  }

  const stamp = utcStamp(new Date());
  const uidBase = `${base.ticket ?? base.id}`;
  // UNTIL is inclusive, in UTC: late evening of the chosen day in Prague (22:59 / 23:59 local)
  const untilUtc = utcStamp(new Date(`${until}T21:59:59Z`));

  const series = [
    "BEGIN:VEVENT",
    `UID:${uidBase}-serie@aio-skola`,
    `DTSTAMP:${stamp}`,
    `DTSTART;TZID=${TZ}:${localStamp(firstLocal.date, firstLocal.time)}`,
    `DTEND;TZID=${TZ}:${localStamp(firstLocal.date, endLocal.time)}`,
    `RRULE:FREQ=WEEKLY;INTERVAL=${intervalWeeks};UNTIL=${untilUtc}`,
    ...exdates.map((d) => `EXDATE;TZID=${TZ}:${localStamp(d, firstLocal.time)}`),
    `SUMMARY:${esc(lessonSummary(base))}`,
    `LOCATION:${esc(locationOf(base.room, base.address))}`,
    `DESCRIPTION:${esc(lessonDescription(base))}`,
    "END:VEVENT",
  ];

  const off = active.filter((o) => !main.includes(o) && local(o.start).date <= until);
  const extras = off.map((o) => [
    "BEGIN:VEVENT",
    `UID:${uidBase}-${utcStamp(o.start)}@aio-skola`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${utcStamp(o.start)}`,
    `DTEND:${utcStamp(o.end)}`,
    `SUMMARY:${esc(lessonSummary(o))}`,
    `LOCATION:${esc(locationOf(o.room, o.address))}`,
    `DESCRIPTION:${esc(lessonDescription(o))}`,
    "END:VEVENT",
  ]);

  const info: LessonSeriesInfo = { first: firstLocal.date, last, intervalWeeks, count: main.length, extra: off.length };
  return { ics: calendar([series, ...extras], base.title), info };
}

/* ── exams ── */

export function examEvent(e: ExamLike) {
  if (!e.start) return null;
  const end = e.end && e.end > e.start ? e.end : new Date(e.start.getTime() + 90 * 60_000);
  const type = examTypeLabel(e.type);
  const title = e.courseTitle ?? e.courseCode ?? "Zkouška";
  const summary = `${type ?? "Zkouška"}: ${title}${e.room ? ` · ${e.room}` : ""}`;
  const description = notes([
    ["Učebna", e.room],
    ["Místo", e.address ?? (e.room ? null : "online / neuvedeno")],
    ["Typ", type],
    ["Předmět", e.courseCode],
    ["Zkoušející", e.examiner],
    ["Odhlásit do", e.deregisterUntil ? e.deregisterUntil.toLocaleString("cs-CZ", { timeZone: TZ, day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : null],
    ["Poznámka", e.note],
  ]);
  const ev = [
    "BEGIN:VEVENT",
    `UID:zk-${e.ztid}@aio-skola`,
    `DTSTAMP:${utcStamp(new Date())}`,
    `DTSTART:${utcStamp(e.start)}`,
    `DTEND:${utcStamp(end)}`,
    `SUMMARY:${esc(summary)}`,
    `LOCATION:${esc(locationOf(e.room, e.address))}`,
    `DESCRIPTION:${esc(description)}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${esc(summary)}`,
    "TRIGGER:-P1D",
    "END:VALARM",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${esc(summary)}`,
    "TRIGGER:-PT1H",
    "END:VALARM",
    "END:VEVENT",
  ];
  return calendar([ev], title);
}
