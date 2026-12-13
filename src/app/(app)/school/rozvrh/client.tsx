"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CalendarPlus, ChevronLeft, ChevronRight } from "lucide-react";
import { Badge, buttonClass, Empty, Input } from "@/components/ui";
import { Segmented, Sheet, Spinner } from "@/components/ui/client";
import { addDays } from "@/lib/format";
import { sisLinks } from "@/lib/sis/links";
import { cn } from "@/lib/utils";
import { SisRow } from "../_components/client";
import { Updated } from "../_components/updated";
import { czDate, dayKey, durationText, hm, inText, mapsUrl, minutesOfDay, mondayOf, timeRange, wd, wdLong } from "../_lib/fmt";
import { getTicketOccurrences } from "./actions";

export type LessonDTO = {
  id: string;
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
  status: "active" | "cancelled" | "moved";
  prevStart: string | null;
  prevRoom: string | null;
  changedAt: string | null;
};
type View = "den" | "tyden" | "semestr";
type Occ = { id: string; start: string; end: string; room: string | null; status: string };

const isLecture = (l: LessonDTO) => !l.kind || l.kind === "Přednáška";
const isCancelled = (l: LessonDTO) => l.status === "cancelled";
const recentlyChanged = (l: LessonDTO, now: number) => l.status === "moved" && !!l.changedAt && now - new Date(l.changedAt).getTime() < 3 * 86400_000;
const place = (l: LessonDTO) => [l.room, l.address?.split(",")[0]?.trim()].filter(Boolean).join(" · ");
const hhmm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
const href = (d: string, v: View) => `/school/rozvrh?d=${d}&v=${v}`;

export function ScheduleClient({
  view,
  explicitView,
  date,
  today,
  nowIso,
  lessons,
  hasAny,
  weekLabel,
  semStart,
  updated,
}: {
  view: View;
  explicitView: boolean;
  date: string;
  today: string;
  nowIso: string;
  lessons: LessonDTO[];
  hasAny: boolean;
  weekLabel: string | null;
  semStart: string | null;
  updated: Date | null;
}) {
  const router = useRouter();
  const [pending, startNav] = useTransition();
  const [now, setNow] = useState(() => new Date(nowIso).getTime());
  const [sel, setSel] = useState<LessonDTO | null>(null);
  const [open, setOpen] = useState(false);
  const [occ, setOcc] = useState<Occ[] | null>(null);
  const [, startOcc] = useTransition();
  const touch = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  // desktop default = week view
  useEffect(() => {
    if (!explicitView && view === "den" && window.matchMedia("(min-width: 768px)").matches) router.replace(href(date, "tyden"));
  }, [explicitView, view, date, router]);

  const step = view === "den" ? 1 : view === "tyden" ? 7 : 0;
  const prev = step ? href(addDays(date, -step), view) : null;
  const next = step ? href(addDays(date, step), view) : null;

  function pick(l: LessonDTO) {
    setSel(l);
    setOpen(true);
    setOcc(null);
    if (l.ticket) startOcc(async () => setOcc(await getTicketOccurrences(l.ticket!)));
  }

  const monday = mondayOf(date);
  const heading =
    view === "den"
      ? czDate(new Date(date + "T12:00:00Z"), { weekday: false }).replace(/^/, `${wdLong(new Date(date + "T12:00:00Z"))} `)
      : view === "tyden"
        ? `${czDate(new Date(monday + "T12:00:00Z"), { weekday: false })} – ${czDate(new Date(addDays(monday, 6) + "T12:00:00Z"), { weekday: false })}`
        : "Celý semestr";

  return (
    <div
      onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
      onTouchEnd={(e) => {
        const s = touch.current;
        touch.current = null;
        if (!s || !prev || !next) return;
        const dx = e.changedTouches[0].clientX - s.x;
        const dy = e.changedTouches[0].clientY - s.y;
        if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6) startNav(() => router.push(dx < 0 ? next : prev));
      }}
    >
      <Updated at={updated} section="schedule" className="mb-3" />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          value={view}
          layoutId="school-rozvrh-view"
          onChange={(v) => startNav(() => router.push(href(date, v)))}
          options={[
            { value: "den", label: "Den" },
            { value: "tyden", label: "Týden" },
            { value: "semestr", label: "Semestr" },
          ]}
        />
        {pending && <Spinner className="text-muted" />}
        {date !== today && view !== "semestr" && (
          <Link href={href(today, view)} className="ml-auto inline-flex h-9 items-center rounded-lg px-3 text-sm text-muted hover:bg-card hover:text-fg">
            Dnes
          </Link>
        )}
      </div>

      <div className="mb-4 flex items-center justify-between gap-2">
        {prev ? (
          <Link href={prev} prefetch aria-label="Předchozí" className="grid h-11 w-11 place-items-center rounded-xl bg-card text-muted hover:bg-card-hover hover:text-fg">
            <ChevronLeft className="h-5 w-5" />
          </Link>
        ) : (
          <span className="h-11 w-11" />
        )}
        <div className="min-w-0 text-center">
          <div className="num truncate font-semibold first-letter:uppercase">{heading}</div>
          {weekLabel && view !== "semestr" && <div className="text-xs text-muted">{weekLabel}</div>}
        </div>
        {next ? (
          <Link href={next} prefetch aria-label="Další" className="grid h-11 w-11 place-items-center rounded-xl bg-card text-muted hover:bg-card-hover hover:text-fg">
            <ChevronRight className="h-5 w-5" />
          </Link>
        ) : (
          <span className="h-11 w-11" />
        )}
      </div>

      <div className={cn("transition-opacity", pending && "opacity-60")}>
        {!hasAny ? (
          <Empty title="Rozvrh zatím nemám">Po připojení SIS se načte automaticky. Zkus tlačítko Obnovit nahoře.</Empty>
        ) : view === "den" ? (
          <DayView date={date} today={today} lessons={lessons} now={now} onPick={pick} />
        ) : view === "tyden" ? (
          <WeekView monday={monday} today={today} lessons={lessons} now={now} onPick={pick} />
        ) : (
          <SemesterView lessons={lessons} today={today} semStart={semStart} />
        )}
      </div>

      <Sheet open={open} onClose={() => setOpen(false)} title={sel?.title}>
        {sel && <LessonDetail l={sel} occ={occ} now={now} />}
      </Sheet>
    </div>
  );
}

/* ─────────────────────────── day timeline ─────────────────────────── */

type Block = { parts: LessonDTO[]; start: number; end: number; lane: number; lanes: number };

function buildBlocks(lessons: LessonDTO[]): Block[] {
  const blocks: Block[] = [];
  for (const l of lessons) {
    const s = minutesOfDay(l.start);
    const e = minutesOfDay(l.end);
    const last = blocks[blocks.length - 1];
    const lp = last?.parts[last.parts.length - 1];
    const sameCourse = lp && ((l.courseCode && l.courseCode === lp.courseCode) || l.title === lp.title);
    if (last && lp && sameCourse && !isCancelled(l) && !isCancelled(lp) && s - last.end >= 0 && s - last.end <= 10 && l.kind !== lp.kind) {
      last.parts.push(l);
      last.end = Math.max(last.end, e);
    } else blocks.push({ parts: [l], start: s, end: e, lane: 0, lanes: 1 });
  }
  return blocks;
}

function layoutSegments(blocks: Block[]) {
  const segs: Block[][] = [];
  let maxEnd = -1;
  for (const b of blocks) {
    if (!segs.length || b.start - maxEnd > 60) segs.push([]);
    segs[segs.length - 1].push(b);
    maxEnd = Math.max(maxEnd, b.end);
    if (segs[segs.length - 1].length === 1) maxEnd = b.end;
  }
  // lanes per overlapping cluster
  for (const seg of segs) {
    let cluster: Block[] = [];
    let laneEnds: number[] = [];
    let clusterEnd = -1;
    const flush = () => {
      for (const c of cluster) c.lanes = Math.max(1, laneEnds.length);
      cluster = [];
      laneEnds = [];
    };
    for (const b of seg) {
      if (cluster.length && b.start >= clusterEnd) flush();
      let lane = laneEnds.findIndex((e) => e <= b.start);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = b.end;
      b.lane = lane;
      cluster.push(b);
      clusterEnd = cluster.length === 1 ? b.end : Math.max(clusterEnd, b.end);
    }
    flush();
  }
  return segs;
}

const PPM = 1.5;
const GUTTER = "2.75rem";

function DayView({ date, today, lessons, now, onPick }: { date: string; today: string; lessons: LessonDTO[]; now: number; onPick: (l: LessonDTO) => void }) {
  const isToday = date === today;
  const segs = useMemo(() => layoutSegments(buildBlocks(lessons)), [lessons]);
  if (!lessons.length) return <Empty title={isToday ? "Dnes nemáš výuku" : "Tento den nemáš výuku"}>Užij si volno.</Empty>;

  const active = lessons.filter((l) => !isCancelled(l));
  const current = isToday ? active.find((l) => new Date(l.start).getTime() <= now && new Date(l.end).getTime() > now) : null;
  const nextL = isToday ? active.find((l) => new Date(l.start).getTime() > now) : null;
  const nowMin = isToday ? minutesOfDay(now) : -1;

  return (
    <div>
      {(current || nextL) && (
        <div className="mb-4 space-y-0.5 rounded-xl bg-card px-4 py-3 text-sm">
          {current && (
            <div>
              <span className="text-muted">Právě teď:</span> <span className="font-medium">{current.title}</span> <span className="num text-muted">· do {hm(current.end)}</span>
              {current.room && <span className="num text-muted"> · {current.room}</span>}
            </div>
          )}
          {nextL && (
            <div>
              <span className="text-muted">Další:</span> <span className="font-medium">{nextL.title}</span>{" "}
              <span className="num text-muted">
                {inText(new Date(nextL.start).getTime() - now)}
                {nextL.room ? ` · ${nextL.room}` : ""}
              </span>
            </div>
          )}
        </div>
      )}

      {segs.map((seg, si) => {
        const segStart = Math.floor(Math.min(...seg.map((b) => b.start)) / 30) * 30;
        const segEnd = Math.ceil(Math.max(...seg.map((b) => b.end)) / 30) * 30;
        const prevEnd = si ? Math.max(...segs[si - 1].map((b) => b.end)) : 0;
        const lines: number[] = [];
        for (let m = segStart; m <= segEnd; m += 30) lines.push(m);
        return (
          <div key={si}>
            {si > 0 && (
              <div className="my-3 flex items-center gap-3 text-xs text-subtle">
                <div className="h-px flex-1 bg-line" />
                pauza {durationText(Math.min(...seg.map((b) => b.start)) - prevEnd)}
                <div className="h-px flex-1 bg-line" />
              </div>
            )}
            <div className="relative" style={{ height: (segEnd - segStart) * PPM }}>
              {lines.map((m) => (
                <div key={m} className="pointer-events-none absolute inset-x-0 border-t border-line" style={{ top: (m - segStart) * PPM }}>
                  <span className="num absolute -top-2 left-0 w-10 text-[11px] leading-4 text-subtle">{hhmm(m)}</span>
                </div>
              ))}
              {isToday && nowMin >= segStart && nowMin <= segEnd && (
                <div className="pointer-events-none absolute z-20 border-t border-fg" style={{ top: (nowMin - segStart) * PPM, left: "2.25rem", right: 0 }}>
                  <span className="absolute -left-1 -top-[3px] h-1.5 w-1.5 rounded-full bg-fg" />
                </div>
              )}
              {seg.map((b) => (
                <BlockCard key={b.parts[0].id} b={b} segStart={segStart} now={now} onPick={onPick} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function BlockCard({ b, segStart, now, onPick }: { b: Block; segStart: number; now: number; onPick: (l: LessonDTO) => void }) {
  const first = b.parts[0];
  const merged = b.parts.length > 1;
  const cancelled = !merged && isCancelled(first);
  const live = b.parts.some((l) => !isCancelled(l) && new Date(l.start).getTime() <= now && new Date(l.end).getTime() > now);
  const changed = b.parts.some((l) => recentlyChanged(l, now));
  const filled = merged || isLecture(first);
  const style = {
    top: (b.start - segStart) * PPM,
    height: (b.end - b.start) * PPM - 3,
    left: `calc(${GUTTER} + (100% - ${GUTTER}) * ${b.lane} / ${b.lanes})`,
    width: `calc((100% - ${GUTTER}) / ${b.lanes} - 4px)`,
  };
  const progress = live ? Math.min(100, Math.max(0, ((now - new Date(first.start).getTime()) / (new Date(b.parts[b.parts.length - 1].end).getTime() - new Date(first.start).getTime())) * 100)) : 0;
  const shell = cn("absolute overflow-hidden rounded-xl text-left", filled ? "bg-card" : "border border-line-strong", live && "z-10");
  const bar = live && (
    <>
      <span className="absolute inset-y-0 left-0 w-1 bg-fg" />
      <span className="absolute bottom-0 left-0 h-0.5 bg-fg" style={{ width: `${progress}%` }} />
    </>
  );

  if (merged) {
    return (
      <div className={cn(shell, "flex flex-col")} style={style}>
        {bar}
        <div className="px-3 pt-2 font-medium leading-snug">{first.title}</div>
        {b.parts.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => onPick(l)}
            className="mt-1 flex min-h-0 flex-1 flex-col justify-center border-t border-line px-3 py-1 text-left text-sm hover:bg-card-hover"
            style={{ flexGrow: Math.max(1, minutesOfDay(l.end) - minutesOfDay(l.start)) }}
          >
            <span className="num text-muted">
              {timeRange(l.start, l.end)} · {l.kind ?? "Výuka"}
              {l.room ? ` · ${l.room}` : ""}
            </span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <button type="button" onClick={() => onPick(first)} className={cn(shell, "px-3 py-1.5 transition-colors", filled ? "hover:bg-card-hover" : "hover:bg-card/60")} style={style}>
      {bar}
      <div className="flex items-start justify-between gap-2">
        <div className={cn("font-medium leading-snug", cancelled && "text-subtle line-through")}>{first.title}</div>
        <span className="mt-0.5 flex shrink-0 items-center gap-1.5">
          {changed && (
            <span className="flex items-center gap-1 text-[11px] text-fg-soft">
              <span className="h-1.5 w-1.5 rounded-full bg-fg" />
              změna
            </span>
          )}
          {cancelled ? <Badge>zrušeno</Badge> : first.kind && <Badge>{first.kind}</Badge>}
        </span>
      </div>
      <div className={cn("num text-sm", cancelled ? "text-subtle" : "text-muted")}>
        <span className={cn(cancelled && "line-through")}>{timeRange(first.start, first.end)}</span>
        {place(first) ? ` · ${place(first)}` : ""}
        {changed && first.prevRoom && first.prevRoom !== first.room ? ` (dříve ${first.prevRoom})` : ""}
      </div>
    </button>
  );
}

/* ─────────────────────────── week ─────────────────────────── */

function WeekView({ monday, today, lessons, now, onPick }: { monday: string; today: string; lessons: LessonDTO[]; now: number; onPick: (l: LessonDTO) => void }) {
  const byDay = new Map<string, LessonDTO[]>();
  for (const l of lessons) {
    const k = dayKey(l.start);
    byDay.set(k, [...(byDay.get(k) ?? []), l]);
  }
  const weekend = [5, 6].some((i) => byDay.has(addDays(monday, i)));
  const hasSat = byDay.has(addDays(monday, 5));
  const hasSun = byDay.has(addDays(monday, 6));
  const n = hasSun ? 7 : hasSat || weekend ? 6 : 5;
  const days = Array.from({ length: n }, (_, i) => addDays(monday, i));
  if (!lessons.length) return <Empty title="Tento týden nemáš žádnou výuku" />;

  return (
    <div className={cn("grid gap-3 md:items-start", n === 5 ? "md:grid-cols-5" : n === 6 ? "md:grid-cols-6" : "md:grid-cols-7")}>
      {days.map((d) => {
        const ls = byDay.get(d) ?? [];
        const isToday = d === today;
        const date = new Date(d + "T12:00:00Z");
        return (
          <section key={d} className={cn("min-w-0 rounded-2xl p-2", isToday ? "border border-line-strong" : "border border-transparent")}>
            <h3 className={cn("num mb-2 px-1 text-sm", isToday ? "font-semibold text-fg" : "text-muted")}>
              <span className="capitalize md:hidden">{wdLong(date)} </span>
              <span className="hidden capitalize md:inline">{wd(date)} </span>
              {Number(d.slice(8))}. {Number(d.slice(5, 7))}.
            </h3>
            {ls.length ? (
              <div className="space-y-1.5">
                {ls.map((l) => {
                  const c = isCancelled(l);
                  return (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => onPick(l)}
                      className={cn("flex min-h-11 w-full items-baseline gap-3 rounded-xl px-3 py-2 text-left md:block", isLecture(l) ? "bg-card hover:bg-card-hover" : "border border-line-strong hover:bg-card/60")}
                    >
                      <span className={cn("num w-11 shrink-0 text-sm md:block md:w-auto md:text-xs", c ? "text-subtle line-through" : "text-muted")}>
                        {hm(l.start)}
                        <span className="hidden md:inline">–{hm(l.end)}</span>
                      </span>
                      <span className={cn("min-w-0 flex-1 text-[15px] leading-snug md:block md:text-sm", c && "text-subtle line-through")}>{l.title}</span>
                      <span className="num flex shrink-0 items-center gap-1.5 text-xs text-muted md:mt-0.5 md:flex">
                        {c ? "zrušeno" : l.room}
                        {recentlyChanged(l, now) && <span className="h-1.5 w-1.5 rounded-full bg-fg" aria-label="změna" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="px-1 pb-1 text-xs text-subtle">bez výuky</div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/* ─────────────────────────── semester overview ─────────────────────────── */

function SemesterView({ lessons, today, semStart }: { lessons: LessonDTO[]; today: string; semStart: string | null }) {
  const counts = new Map<string, number>();
  for (const l of lessons) if (!isCancelled(l)) counts.set(dayKey(l.start), (counts.get(dayKey(l.start)) ?? 0) + 1);
  if (!lessons.length || !semStart) return <Empty title="V semestru nemám žádné hodiny" />;
  const last = mondayOf(dayKey(lessons[lessons.length - 1].start));
  const weeks: string[] = [];
  for (let m = semStart; m <= last; m = addDays(m, 7)) weeks.push(m);
  const todayWeek = mondayOf(today);
  const NAMES = ["Po", "Út", "St", "Čt", "Pá", "So", "Ne"];
  return (
    <div>
      <div className="mb-1 flex items-center gap-1 pl-[5.5rem] text-center text-[11px] text-subtle">
        {NAMES.map((n) => (
          <span key={n} className="flex-1">
            {n}
          </span>
        ))}
      </div>
      {weeks.map((m, i) => (
        <div key={m} className="flex items-center gap-1 py-0.5">
          <Link href={href(m, "tyden")} className={cn("w-[5.5rem] shrink-0 pr-2 text-xs leading-tight", m === todayWeek ? "font-semibold text-fg" : "text-muted")}>
            <span className="num">{i + 1}. týden</span>
            <span className="num block text-[11px] text-subtle">
              {Number(m.slice(8))}. {Number(m.slice(5, 7))}.
            </span>
          </Link>
          {NAMES.map((_, di) => {
            const d = addDays(m, di);
            const c = counts.get(d) ?? 0;
            return (
              <Link
                key={d}
                href={href(d, "den")}
                aria-label={`${d}: ${c} hodin`}
                className={cn("num grid h-11 flex-1 place-items-center rounded-lg text-sm", c ? "bg-card font-medium hover:bg-card-hover" : "text-subtle hover:bg-card/50", d === today && "border border-fg")}
              >
                {c || "·"}
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/* ─────────────────────────── detail ─────────────────────────── */

function LessonDetail({ l, occ, now }: { l: LessonDTO; occ: Occ[] | null; now: number }) {
  const c = isCancelled(l);
  const where = [l.room, l.address].filter(Boolean).join(", ");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {l.kind && <Badge>{l.kind}</Badge>}
        {c && <Badge tone="solid">zrušeno</Badge>}
        {recentlyChanged(l, now) && <Badge>změna</Badge>}
        {l.courseCode && <span className="text-xs text-subtle">{l.courseCode}</span>}
      </div>
      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-2 text-[15px]">
        <dt className="text-muted">Kdy</dt>
        <dd className={cn("num", c && "line-through")}>
          {czDate(l.start)} · {timeRange(l.start, l.end)}
          {l.prevStart && recentlyChanged(l, now) && <span className="block text-sm text-muted">dříve {czDate(l.prevStart)} {hm(l.prevStart)}</span>}
        </dd>
        {where && (
          <>
            <dt className="text-muted">Kde</dt>
            <dd>
              {l.room && <span className="num font-medium">{l.room}</span>}
              {l.address && (
                <a href={mapsUrl(where)} target="_blank" rel="noopener noreferrer" className="block text-sm text-fg-soft underline underline-offset-4">
                  {l.address}
                </a>
              )}
              {l.prevRoom && l.prevRoom !== l.room && recentlyChanged(l, now) && <span className="block text-sm text-muted">dříve {l.prevRoom}</span>}
            </dd>
          </>
        )}
        {l.teachers.length > 0 && (
          <>
            <dt className="text-muted">Vyučující</dt>
            <dd>
              {l.teachers.map((t) => (
                <div key={t}>{t}</div>
              ))}
            </dd>
          </>
        )}
        {l.note && (
          <>
            <dt className="text-muted">Poznámka</dt>
            <dd className="whitespace-pre-line">{l.note}</dd>
          </>
        )}
      </dl>

      {l.ticket && (
        <div>
          <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted">Všechny výskyty</div>
          {occ ? (
            <div className="flex flex-wrap gap-1.5">
              {occ.map((o) => (
                <span
                  key={o.id}
                  className={cn("num rounded-lg border px-2 py-1 text-xs", o.id === l.id ? "border-fg" : "border-line", o.status === "cancelled" ? "text-subtle line-through" : "text-fg-soft")}
                >
                  {czDate(o.start, { weekday: false })}
                </span>
              ))}
            </div>
          ) : (
            <Spinner className="text-muted" />
          )}
        </div>
      )}

      <AddToCalendar l={l} occ={occ} />

      <div className="-mb-3">
        {l.courseCode && (
          <Link href={`/school/predmety/${l.courseCode}`} className="flex min-h-12 items-center justify-between border-b border-line py-3 text-[15px] hover:bg-card/50">
            Detail předmětu <ChevronRight className="h-4 w-4 text-muted" />
          </Link>
        )}
        {l.ticket && <SisRow title="Rozvrhový lístek" href={sisLinks.ticket(l.ticket)} hint="Otevřít v SISu" />}
      </div>
    </div>
  );
}

/* ─────────────────────────── Apple Calendar export ─────────────────────────── */

/** Weekly series of this lesson's ticket as .ics, repeating until the chosen day (default: last occurrence). */
function AddToCalendar({ l, occ }: { l: LessonDTO; occ: Occ[] | null }) {
  const lastKnown = useMemo(() => {
    const act = (occ ?? []).filter((o) => o.status !== "cancelled");
    return act.length ? dayKey(act[act.length - 1].start) : dayKey(l.start);
  }, [occ, l.start]);
  const [until, setUntil] = useState<string | null>(null);
  const end = until ?? lastKnown;
  const where = [l.room, l.address].filter(Boolean).join(", ");
  const href = `/api/school/ics?lesson=${encodeURIComponent(l.id)}&until=${end}`;
  return (
    <div className="rounded-xl bg-card p-3">
      <div className="mb-2 text-sm font-medium">Přidat do Kalendáře</div>
      <div className="mb-3 text-sm text-muted">
        Každý týden · {wdLong(l.start)} {timeRange(l.start, l.end)}
        {where ? ` · ${where}` : ""}
      </div>
      <label className="mb-3 grid grid-cols-[6rem_1fr] items-center gap-3 text-[15px]">
        <span className="text-muted">Opakovat do</span>
        <Input type="date" value={end} min={dayKey(l.start)} onChange={(e) => setUntil(e.target.value || null)} />
      </label>
      <a href={href} className={buttonClass("primary", "md", "w-full gap-2")}>
        <CalendarPlus className="h-4 w-4" /> Přidat opakování do Kalendáře
      </a>
      {l.ticket && !occ && <div className="mt-2 text-xs text-subtle">Načítám konec semestru…</div>}
    </div>
  );
}
