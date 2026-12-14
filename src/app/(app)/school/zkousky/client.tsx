"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { AlertCircle, CalendarPlus, Check, ChevronDown } from "lucide-react";
import { Badge, Button, buttonClass, Empty, ProgressBar } from "@/components/ui";
import { Segmented, Sheet, Spinner } from "@/components/ui/client";
import { sisLinks } from "@/lib/sis/links";
import type { ActionPreview } from "@/lib/sis/actions";
import type { SisActionKind } from "@/lib/sis/actions";
import { cn } from "@/lib/utils";
import { confirmSisAction, prepareExam, unwatch, watchCourse, watchTerm } from "../actions";
import { SisRow } from "../_components/client";
import { Updated } from "../_components/updated";
import { agoText, czDate, czDateTime, dayKey, examTypeWord, hm, mapsUrl, monShort, plural, relDays, wd } from "../_lib/fmt";

export type Tab = "moje" | "vypsane" | "hlidani" | "historie";
export type ExamDTO = {
  ztid: string;
  courseCode: string | null;
  courseTitle: string | null;
  type: string | null;
  start: string | null;
  end: string | null;
  room: string | null;
  address: string | null;
  examiner: string | null;
  capacity: number | null;
  enrolled: number | null;
  deregisterUntil: string | null;
  registerFrom: string | null;
  note: string | null;
  registered: boolean;
};
export type WatchDTO = { id: string; kind: string; target: string; label: string | null; autoRegister: boolean; active: boolean; lastCheckedAt: string | null };
type Group = { courseCode: string | null; courseTitle: string | null; terms: ExamDTO[] };

type Flow =
  | { phase: "preparing"; action: SisActionKind; ztid: string }
  | { phase: "error"; action: SisActionKind; ztid: string; error: string }
  | { phase: "preview" | "executing"; action: SisActionKind; ztid: string; preview: ActionPreview }
  | { phase: "done"; action: SisActionKind; ztid: string; preview: ActionPreview; ok: boolean; text: string };

type Filter = "all" | "open" | "free" | "watched";
const isFull = (e: ExamDTO) => e.capacity != null && e.capacity > 0 && (e.enrolled ?? 0) >= e.capacity;
const title = (e: ExamDTO) => e.courseTitle ?? e.courseCode ?? "Zkouška";

export function ExamsClient({
  initialTab,
  nowIso,
  mine,
  past,
  available,
  passedCourses,
  watches,
  updatedMine,
  updatedAvailable,
  availableError,
}: {
  initialTab: Tab;
  nowIso: string;
  mine: ExamDTO[];
  past: ExamDTO[];
  available: Group[];
  passedCourses: string[];
  watches: WatchDTO[];
  updatedMine: Date | null;
  updatedAvailable: Date | null;
  availableError: string | null;
}) {
  const router = useRouter();
  const now = new Date(nowIso).getTime();
  const [tab, setTabState] = useState<Tab>(initialTab);
  const [filter, setFilter] = useState<Filter>("all");
  const [flow, setFlow] = useState<Flow | null>(null);
  const [detail, setDetail] = useState<ExamDTO | null>(null);
  const [watchFor, setWatchFor] = useState<ExamDTO | null>(null);

  const setTab = (t: Tab) => {
    setTabState(t);
    window.history.replaceState(null, "", t === "moje" ? "/school/zkousky" : `/school/zkousky?tab=${t}`);
  };

  const activeWatches = watches.filter((w) => w.active);
  const watched = new Set(activeWatches.filter((w) => w.kind === "seat").map((w) => w.target));
  const courseWatched = new Set(activeWatches.filter((w) => w.kind === "new_term").map((w) => w.target));
  // course code → my upcoming term (earliest), so the Vypsané list can show it per course
  const myTermByCourse = new Map<string, ExamDTO>();
  for (const m of mine) if (m.courseCode && !myTermByCourse.has(m.courseCode)) myTermByCourse.set(m.courseCode, m);
  const passed = new Set(passedCourses);

  async function begin(action: SisActionKind, ztid: string) {
    setDetail(null);
    setFlow({ phase: "preparing", action, ztid });
    const r = await prepareExam(action, ztid);
    setFlow(r.ok ? { phase: "preview", action, ztid, preview: r.preview } : { phase: "error", action, ztid, error: r.error });
  }
  async function confirm() {
    if (!flow || flow.phase !== "preview") return;
    const { preview } = flow;
    setFlow({ ...flow, phase: "executing" });
    const r = await confirmSisAction(preview.actionId);
    setFlow({ phase: "done", action: flow.action, ztid: flow.ztid, preview, ok: r.ok, text: r.message });
    router.refresh();
  }
  const busyZtid = flow && (flow.phase === "executing" || flow.phase === "done") ? (flow.phase === "executing" ? flow.ztid : null) : null;

  return (
    <div>
      {tab === "vypsane" ? (
        <Updated at={updatedAvailable} error={availableError} section="availableExams" className="mb-3" />
      ) : (
        <Updated at={updatedMine} section="myExams" className="mb-3" />
      )}
      <div className="mb-5 overflow-x-auto [scrollbar-width:none]">
        <Segmented
          value={tab}
          onChange={setTab}
          layoutId="school-exam-tab"
          options={[
            { value: "moje", label: "Moje" },
            { value: "vypsane", label: "Vypsané" },
            { value: "hlidani", label: `Hlídání${activeWatches.length ? ` (${activeWatches.length})` : ""}` },
            { value: "historie", label: "Historie" },
          ]}
        />
      </div>

      {tab === "moje" && (
        <>
          {mine.length ? (
            <div className="grid gap-3 md:grid-cols-2">
              {mine.map((e) => (
                <MineCard key={e.ztid} e={e} now={now} busy={busyZtid === e.ztid} onOpen={() => setDetail(e)} />
              ))}
            </div>
          ) : (
            <Empty
              title="Na nic nejsi přihlášený"
              action={
                available.length ? (
                  <Button variant="secondary" onClick={() => setTab("vypsane")}>
                    Zobrazit vypsané termíny
                  </Button>
                ) : undefined
              }
            >
              {available.length ? `Vypsané termíny máš u ${available.length} ${plural(available.length, "předmětu", "předmětů", "předmětů")}.` : "Vypsané termíny se objeví po obnovení ze SISu."}
            </Empty>
          )}
        </>
      )}

      {tab === "vypsane" && (
        <>
          <div className="mb-4">
            <Segmented
              value={filter}
              onChange={setFilter}
              layoutId="school-exam-filter"
              options={[
                { value: "all", label: "Vše" },
                { value: "open", label: "Bez přihlášení" },
                { value: "free", label: "Volné" },
                { value: "watched", label: "Hlídané" },
              ]}
            />
          </div>
          <Available
            groups={available}
            filter={filter}
            watched={watched}
            courseWatched={courseWatched}
            myTermByCourse={myTermByCourse}
            passed={passed}
            now={now}
            busyZtid={busyZtid}
            onAction={begin}
            onWatch={setWatchFor}
          />
        </>
      )}

      {tab === "hlidani" && <Watches watches={activeWatches} terms={[...mine, ...available.flatMap((g) => g.terms), ...past]} />}

      {tab === "historie" &&
        (past.length ? (
          <div className="space-y-2">
            {past.map((e) => (
              <div key={e.ztid} className="flex items-start gap-4 rounded-2xl bg-card p-4">
                <div className="num w-14 shrink-0 text-center text-sm text-muted">{e.start ? czDate(e.start, { weekday: false }) : "–"}</div>
                <div className="min-w-0">
                  <div className="font-medium">{title(e)}</div>
                  <div className="text-sm text-muted">{[examTypeWord(e.type), e.room, e.examiner].filter(Boolean).join(" · ")}</div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Empty title="Žádné proběhlé termíny" />
        ))}

      <Sheet open={!!detail} onClose={() => setDetail(null)} title={detail ? title(detail) : undefined}>
        {detail && <ExamDetail e={detail} now={now} onUnregister={() => begin("exam_unregister", detail.ztid)} />}
      </Sheet>

      <Sheet open={!!flow} onClose={() => flow?.phase !== "executing" && setFlow(null)} title={flow && "preview" in flow ? flow.preview.label : flow?.action === "exam_unregister" ? "Odhlásit z termínu" : "Přihlásit na termín"}>
        {flow && <FlowBody flow={flow} onConfirm={confirm} onClose={() => setFlow(null)} />}
      </Sheet>

      <Sheet open={!!watchFor} onClose={() => setWatchFor(null)} title="Hlídat místo">
        {watchFor && (
          <WatchForm
            e={watchFor}
            onDone={() => {
              setWatchFor(null);
              router.refresh();
            }}
          />
        )}
      </Sheet>
    </div>
  );
}

/* ───────── my terms ───────── */

function MineCard({ e, now, busy, onOpen }: { e: ExamDTO; now: number; busy: boolean; onOpen: () => void }) {
  const left = e.deregisterUntil ? new Date(e.deregisterUntil).getTime() - now : null;
  const urgent = left != null && left > 0 && left < 48 * 3600_000;
  const online = !e.room && !e.address;
  return (
    <button type="button" onClick={onOpen} className="block w-full rounded-2xl bg-card p-4 text-left transition-colors hover:bg-card-hover active:scale-[0.99]">
      <div className="flex gap-4">
        <div className="w-14 shrink-0 text-center">
          <div className="num text-3xl font-semibold leading-none tracking-tight">{e.start ? Number(dayKey(e.start).slice(8)) : "–"}</div>
          {e.start && (
            <div className="mt-1.5 text-xs text-muted">
              {monShort(e.start)} · {wd(e.start)}
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="font-medium leading-snug">{title(e)}</div>
            {e.start && <span className="num shrink-0 text-sm text-muted">{relDays(e.start)}</span>}
          </div>
          <div className="num mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted">
            {e.start && <span>{hm(e.start)}</span>}
            {e.room && <span>· {e.room}</span>}
            {online && <Badge>online</Badge>}
          </div>
          {e.examiner && <div className="text-sm text-muted">{e.examiner}</div>}
          <div className="text-sm text-muted">{examTypeWord(e.type)}</div>
        </div>
      </div>
      {(e.deregisterUntil || busy) && (
        <div className="num mt-3 border-t border-line pt-2.5 text-sm">
          {busy ? (
            <span className="flex items-center gap-2 text-muted">
              <Spinner /> Odesílám…
            </span>
          ) : left != null && left > 0 ? (
            <span className={urgent ? "font-semibold text-fg" : "text-muted"}>Odhlásit do {czDateTime(e.deregisterUntil)}</span>
          ) : (
            <span className="text-subtle">Lhůta pro odhlášení uplynula</span>
          )}
        </div>
      )}
    </button>
  );
}

function ExamDetail({ e, now, onUnregister }: { e: ExamDTO; now: number; onUnregister: () => void }) {
  const canUnregister = e.registered && (!e.deregisterUntil || new Date(e.deregisterUntil).getTime() > now);
  const where = [e.room, e.address].filter(Boolean).join(", ");
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-2 text-[15px]">
        <dt className="text-muted">Typ</dt>
        <dd>{examTypeWord(e.type) ?? "–"}</dd>
        {e.start && (
          <>
            <dt className="text-muted">Termín</dt>
            <dd className="num">
              {czDate(e.start)} · {hm(e.start)}
              {e.end ? `–${hm(e.end)}` : ""} <span className="text-muted">({relDays(e.start)})</span>
            </dd>
          </>
        )}
        {where ? (
          <>
            <dt className="text-muted">Místo</dt>
            <dd>
              {e.room && <span className="num font-medium">{e.room}</span>}
              {e.address && (
                <a href={mapsUrl(where)} target="_blank" rel="noopener noreferrer" className="block text-sm text-fg-soft underline underline-offset-4">
                  {e.address}
                </a>
              )}
            </dd>
          </>
        ) : (
          <>
            <dt className="text-muted">Místo</dt>
            <dd>online</dd>
          </>
        )}
        {e.examiner && (
          <>
            <dt className="text-muted">Zkoušející</dt>
            <dd>{e.examiner}</dd>
          </>
        )}
        {e.deregisterUntil && (
          <>
            <dt className="text-muted">Odhlásit do</dt>
            <dd className="num">{czDateTime(e.deregisterUntil)}</dd>
          </>
        )}
        {e.note && (
          <>
            <dt className="text-muted">Poznámka</dt>
            <dd className="whitespace-pre-line">{e.note}</dd>
          </>
        )}
      </dl>
      {e.registered && e.start && (
        <a href={`/api/school/ics?exam=${encodeURIComponent(e.ztid)}`} className={buttonClass("primary", "md", "w-full gap-2")}>
          <CalendarPlus className="h-4 w-4" /> Přidat do Kalendáře
        </a>
      )}
      {canUnregister && (
        <Button variant="outline" className="w-full" onClick={onUnregister}>
          Odhlásit z termínu
        </Button>
      )}
      <div className="-mb-3">
        <SisRow title="Termín v SISu" href={sisLinks.termDetail(e.ztid)} hint={null} />
      </div>
    </div>
  );
}

/* ───────── available ───────── */

function Available({
  groups,
  filter,
  watched,
  courseWatched,
  myTermByCourse,
  passed,
  now,
  busyZtid,
  onAction,
  onWatch,
}: {
  groups: Group[];
  filter: Filter;
  watched: Set<string>;
  courseWatched: Set<string>;
  myTermByCourse: Map<string, ExamDTO>;
  passed: Set<string>;
  now: number;
  busyZtid: string | null;
  onAction: (a: SisActionKind, ztid: string) => void;
  onWatch: (e: ExamDTO) => void;
}) {
  const router = useRouter();
  const [, start] = useTransition();
  const shown = groups
    .filter((g) => filter !== "open" || !(g.courseCode && myTermByCourse.has(g.courseCode)))
    .map((g) => ({ ...g, terms: g.terms.filter((e) => (filter === "free" ? !isFull(e) || e.registered : filter === "watched" ? watched.has(e.ztid) : true)) }))
    .filter((g) => g.terms.length);
  if (!groups.length) return <Empty title="Žádné vypsané termíny">Až se u tvých předmětů nějaké vypíšou, uvidíš je tady. Můžeš zapnout hlídání nových termínů.</Empty>;
  if (!shown.length)
    return <Empty title={filter === "watched" ? "Nic nehlídáš" : filter === "open" ? "Všude máš termín" : "Žádný volný termín"}>{filter === "open" ? "U všech předmětů s vypsanými termíny už jsi přihlášený." : undefined}</Empty>;
  return (
    <div className="space-y-3">
      {shown.map((g, gi) => {
        const my = g.courseCode ? myTermByCourse.get(g.courseCode) : undefined;
        const myTerm = !!my;
        const done = !!g.courseCode && passed.has(g.courseCode);
        const others = g.terms.filter((e) => !e.registered).length;
        return (
          <details key={g.courseCode ?? g.courseTitle} open={gi < 3 || filter !== "all"} className={cn("group rounded-2xl bg-card", myTerm && "ring-1 ring-line-strong")}>
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={cn("font-medium leading-snug", done && "text-muted")}>{g.courseTitle ?? g.courseCode}</span>
                  {done && <Badge tone="pos">splněno</Badge>}
                </div>
                <div className="num text-xs text-subtle">
                  {g.courseCode} · {others} {plural(others, "další termín", "další termíny", "dalších termínů")}
                </div>
                {my && (
                  <div className="num mt-1.5 flex items-center gap-1.5 text-sm font-medium">
                    <Check className="h-3.5 w-3.5 shrink-0" />
                    Přihlášen{my.start ? ` · ${czDate(my.start)} · ${hm(my.start)}` : ""}
                  </div>
                )}
              </div>
              <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
            </summary>
            <div className="px-4 pb-3">
              {g.terms.map((e) => {
                const full = isFull(e);
                const future = e.registerFrom && new Date(e.registerFrom).getTime() > now;
                return (
                  <div key={e.ztid} className={cn("border-t border-line py-3", e.registered && "-mx-4 border-l-2 border-l-fg bg-card-hover pl-[14px] pr-4")}>
                    <div className="flex items-center justify-between gap-3">
                      <div className={cn("min-w-0", full && !e.registered && "text-muted")}>
                        {e.registered && <div className="mb-0.5 text-xs font-semibold uppercase tracking-wide">Tvůj termín</div>}
                        <div className="num text-[15px] font-medium">
                          {e.start ? `${czDate(e.start)} · ${hm(e.start)}` : "bez data"}
                          {e.room ? ` · ${e.room}` : ""}
                        </div>
                        <div className="text-sm text-muted">{[examTypeWord(e.type), e.examiner].filter(Boolean).join(" · ")}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {watched.has(e.ztid) && <Badge>hlídám</Badge>}
                        {busyZtid === e.ztid ? (
                          <span className="flex items-center gap-1.5 text-sm text-muted">
                            <Spinner /> Odesílám…
                          </span>
                        ) : e.registered ? (
                          <Badge tone="solid">přihlášen</Badge>
                        ) : future ? null : full ? (
                          !watched.has(e.ztid) && (
                            <Button variant="outline" size="md" onClick={() => onWatch(e)}>
                              Hlídat
                            </Button>
                          )
                        ) : (
                          <Button variant="secondary" size="md" onClick={() => onAction("exam_register", e.ztid)}>
                            {myTerm ? "Změnit" : "Přihlásit"}
                          </Button>
                        )}
                      </div>
                    </div>
                    {e.capacity != null && e.capacity > 0 && (
                      <div className="mt-2 flex items-center gap-3">
                        <ProgressBar value={e.enrolled ?? 0} max={e.capacity} className="h-1" />
                        <span className={cn("num shrink-0 text-xs", full ? "text-muted" : "text-fg-soft")}>
                          obsazeno {e.enrolled ?? 0}/{e.capacity}
                        </span>
                      </div>
                    )}
                    {future && <div className="num mt-1.5 text-xs text-muted">otevře se po {czDateTime(e.registerFrom)}</div>}
                  </div>
                );
              })}
              {g.courseCode && !courseWatched.has(g.courseCode) && (
                <button
                  type="button"
                  onClick={() =>
                    start(async () => {
                      await watchCourse(g.courseCode!);
                      router.refresh();
                    })
                  }
                  className="mt-1 inline-flex h-10 items-center text-sm text-muted hover:text-fg"
                >
                  Hlídat nové termíny tohoto předmětu
                </button>
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}

/* ───────── watches ───────── */

function Watches({ watches, terms }: { watches: WatchDTO[]; terms: ExamDTO[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  if (!watches.length)
    return (
      <Empty title="Nic nehlídáš">U plného termínu ve Vypsaných klepni na Hlídat. Až se uvolní místo, pošlu ti upozornění (a když chceš, rovnou tě přihlásím).</Empty>
    );
  return (
    <div className="space-y-2">
      {watches.map((w) => {
        const term = w.kind === "seat" ? terms.find((t) => t.ztid === w.target) : null;
        return (
          <div key={w.id} className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4">
            <div className="min-w-0">
              <div className="font-medium leading-snug">{w.kind === "seat" ? (term ? title(term) : (w.label ?? `Termín ${w.target}`)) : `Nové termíny: ${w.label ?? w.target}`}</div>
              {term?.start && (
                <div className="num text-sm text-muted">
                  {czDate(term.start)} · {hm(term.start)}
                  {term.room ? ` · ${term.room}` : ""}
                </div>
              )}
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-subtle">
                <span suppressHydrationWarning>{w.lastCheckedAt ? `zkontrolováno ${agoText(w.lastCheckedAt)}` : "zatím nezkontrolováno"}</span>
                {w.autoRegister && <Badge>automaticky přihlásit</Badge>}
              </div>
            </div>
            <Button
              variant="ghost"
              disabled={pending && busy === w.id}
              onClick={() => {
                setBusy(w.id);
                start(async () => {
                  await unwatch(w.id);
                  router.refresh();
                });
              }}
            >
              {pending && busy === w.id ? <Spinner /> : "Zrušit"}
            </Button>
          </div>
        );
      })}
    </div>
  );
}

function WatchForm({ e, onDone }: { e: ExamDTO; onDone: () => void }) {
  const [auto, setAuto] = useState(false);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-4">
      <div>
        <div className="font-medium">{title(e)}</div>
        <div className="num text-sm text-muted">{e.start ? `${czDate(e.start)} · ${hm(e.start)}` : ""}{e.room ? ` · ${e.room}` : ""}</div>
      </div>
      <p className="text-sm text-muted">Termín je plný. Jakmile se uvolní místo, pošlu ti upozornění.</p>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-line p-3">
        <input type="checkbox" checked={auto} onChange={(x) => setAuto(x.target.checked)} className="mt-1 h-4 w-4 accent-[var(--fg)]" />
        <span>
          <span className="block text-[15px]">a automaticky přihlásit, až se uvolní místo</span>
          <span className="block text-sm text-muted">Aplikace tě na termín sama přihlásí hned, jak místo najde. Bez zaškrtnutí dostaneš jen upozornění.</span>
        </span>
      </label>
      <Button
        className="w-full"
        disabled={pending}
        onClick={() =>
          start(async () => {
            await watchTerm(e.ztid, auto);
            onDone();
          })
        }
      >
        {pending ? <Spinner /> : "Hlídat"}
      </Button>
    </div>
  );
}

/* ───────── action flow sheet ───────── */

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

function PreviewBody({ p }: { p: ActionPreview }) {
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-2 text-[15px]">
        <Line label="Předmět">
          <span className="font-medium">{p.course}</span>
        </Line>
        {p.type && <Line label="Typ">{examTypeWord(p.type)}</Line>}
        {p.start && (
          <Line label="Termín">
            <span className="num">
              {czDate(p.start)} · {hm(p.start)}
            </span>
          </Line>
        )}
        {p.room && <Line label="Místnost">{p.room}</Line>}
        {p.examiner && <Line label="Zkoušející">{p.examiner}</Line>}
        {p.seats && (
          <Line label="Obsazeno">
            <span className="num">{p.seats}</span>
          </Line>
        )}
        {p.deregisterUntil && (
          <Line label="Odhlásit do">
            <span className="num">{czDateTime(p.deregisterUntil)}</span>
          </Line>
        )}
      </dl>
      {p.replaces && (
        <div className="rounded-xl border border-line-strong p-3 text-sm">
          Přehlásí tě z termínu <span className="num font-medium">{p.replaces.start ? czDateTime(p.replaces.start) : p.replaces.ztid}</span>. Původní místo se uvolní.
        </div>
      )}
      {p.warnings.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-card p-3 text-sm text-fg-soft">
          {p.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FlowBody({ flow, onConfirm, onClose }: { flow: Flow; onConfirm: () => void; onClose: () => void }) {
  if (flow.phase === "preparing")
    return (
      <div className="flex items-center gap-3 py-6 text-muted">
        <Spinner /> Načítám aktuální stav v SISu…
      </div>
    );
  if (flow.phase === "error")
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-line-strong p-3 text-[15px]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {flow.error}
        </div>
        <Button variant="secondary" className="w-full" onClick={onClose}>
          Zavřít
        </Button>
      </div>
    );
  if (flow.phase === "done")
    return (
      <div className="space-y-4">
        <div className={cn("flex items-start gap-3 rounded-xl p-3 text-[15px]", flow.ok ? "bg-card" : "border border-line-strong")}>
          {flow.ok ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
          <span className="whitespace-pre-line">{flow.text}</span>
        </div>
        <Button variant="secondary" className="w-full" onClick={onClose}>
          Hotovo
        </Button>
      </div>
    );
  const busy = flow.phase === "executing";
  const label = flow.action === "exam_unregister" ? "Odhlásit" : flow.preview.replaces ? "Změnit termín" : "Přihlásit";
  return (
    <div className="space-y-5">
      <PreviewBody p={flow.preview} />
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" disabled={busy} onClick={onClose}>
          Zpět
        </Button>
        <Button className="flex-[2]" disabled={busy} onClick={onConfirm}>
          {busy ? (
            <>
              <Spinner /> Odesílám…
            </>
          ) : (
            label
          )}
        </Button>
      </div>
    </div>
  );
}
