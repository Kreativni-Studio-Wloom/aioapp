/**
 * Škola (SIS UK): connect/disconnect, sync jobs, change feed + push, and read models for the UI,
 * the AI tools and the dashboard. userId first, no Next imports.
 *
 * Data layers (plan §7A): token feeds (schedule, my exams) and public pages need no session and are
 * synced by cron; session pages are synced in priority order and cached in sis_cache, so screens
 * always render from the DB and never wait for SIS.
 */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { sisCipher } from "@/lib/crypto";
import { sendPush } from "@/lib/push";
import { getAccount, logoff, loginWith, SisAuthError, sisFetch } from "./auth";
import { sisRequest, sisUrl, SisVerificationError } from "./http";
import { diffLessons, examTypeLabel, fetchFeed, toExam, toLesson } from "./ical";
import { parseAvailableTerms, parseMyTerms, parseTermDetail, EXAMS_PARSER_VERSION, type ExamTerm } from "./parse/exams";
import { parseEnrolled, parseInterimGroups, parseInterimResults, parsePlan, parseResults, STUDY_PARSER_VERSION, type InterimResult, type PlanGroup } from "./parse/study";
import {
  MISC_PARSER_VERSION,
  parseCourseDetail,
  parseCourseSearch,
  parseGenericTable,
  parseHarmonogram,
  parseIcalToken,
  parseNews,
  parseStudyInfo,
  studyLabel,
  type CourseDetail,
  type Deadline,
  type GenericTable,
  type NewsItem,
  type StudyInfo,
} from "./parse/misc";
import { sisLinks, SIS_VERIFICATION } from "./links";

export type Lesson = typeof t.sisLessons.$inferSelect;
export type ExamRow = typeof t.sisExamTerms.$inferSelect;
export type ResultRow = typeof t.sisResults.$inferSelect;
export type ChangeRow = typeof t.sisChanges.$inferSelect;
export type WatchRow = typeof t.sisWatches.$inferSelect;

/* ───────────────────────── cache ───────────────────────── */

export type CacheEntry<T> = { data: T; fetchedAt: Date; warnings: string[]; error: string | null } | null;

const hashOf = (v: unknown) => createHash("sha1").update(JSON.stringify(v)).digest("hex");

export async function readCache<T>(userId: string | null, key: string): Promise<CacheEntry<T>> {
  const [r] = await db.select().from(t.sisCache).where(and(eq(t.sisCache.scope, userId ?? "public"), eq(t.sisCache.key, key)));
  return r ? { data: r.data as T, fetchedAt: r.fetchedAt, warnings: r.warnings, error: r.error } : null;
}

/** Stores parsed data. Returns whether it changed. A parser that found nothing never overwrites good data. */
async function writeCache(userId: string | null, key: string, data: unknown, warnings: string[], version: number, opts: { keepIfEmpty?: boolean } = {}) {
  const hash = hashOf(data);
  const prev = await readCache(userId, key);
  const empty = Array.isArray(data) ? !data.length : data && typeof data === "object" && "rows" in data ? !(data as GenericTable).rows.length : !data;
  const prevHad = prev && (Array.isArray(prev.data) ? prev.data.length > 0 : !!prev.data);
  if (prevHad && empty && opts.keepIfEmpty !== false && warnings.length) {
    // SIS probably changed the page: keep the last good data, remember the warning
    await db.update(t.sisCache).set({ warnings, error: "SIS změnil stránku" }).where(and(eq(t.sisCache.scope, userId ?? "public"), eq(t.sisCache.key, key)));
    if (warnings.length) console.warn("sis parser", key, warnings.join("; "));
    return false;
  }
  await db
    .insert(t.sisCache)
    .values({ userId, scope: userId ?? "public", key, data, hash, warnings, parserVersion: version, error: null })
    .onConflictDoUpdate({ target: [t.sisCache.scope, t.sisCache.key], set: { data, hash, warnings, parserVersion: version, error: null, fetchedAt: new Date() } });
  return !!prev && hashOf(prev.data) !== hash;
}

async function cacheError(userId: string | null, key: string, error: string) {
  await db.update(t.sisCache).set({ error }).where(and(eq(t.sisCache.scope, userId ?? "public"), eq(t.sisCache.key, key)));
}

/* ───────────────────────── changes + push ───────────────────────── */

export const CHANGE_KINDS = {
  grade: "Nová známka / zápočet",
  interim: "Nové body v mezivýsledcích",
  exam_new: "Nový termín zkoušky",
  exam_seat: "Uvolněné místo na hlídaném termínu",
  exam_changed: "Změna termínu zkoušky",
  lesson_cancelled: "Zrušená hodina",
  lesson_moved: "Přesunutá hodina",
  lesson_new: "Nová hodina v rozvrhu",
  exam_reminder: "Připomínka zkoušky (večer předem)",
  deregister_reminder: "Lhůta odhlášení (24 h předem)",
  deadline: "Lhůty z harmonogramu",
  request_status: "Změna stavu žádosti",
  stipend: "Nové stipendium nebo dokument",
  notice: "Aktuality SIS",
  auth: "Selhání přihlášení do SIS",
  action: "Provedené akce (automatické přihlášení)",
} as const;
export type ChangeKind = keyof typeof CHANGE_KINDS;

/** Kinds that are only shown in the feed (no push) unless turned on. */
const QUIET_BY_DEFAULT = new Set<ChangeKind>(["lesson_new", "notice"]);

async function addChange(userId: string, kind: ChangeKind, refKey: string, title: string, body?: string, url?: string, payload: Record<string, unknown> = {}) {
  await db.insert(t.sisChanges).values({ userId, kind, refKey, title, body, url, payload }).onConflictDoNothing();
}

/** Push every not-yet-pushed change of the last 24 h that the user wants notified. */
export async function pushChanges(userId: string) {
  const a = await getAccount(userId);
  const prefs = a?.notify ?? {};
  const pending = await db
    .select()
    .from(t.sisChanges)
    .where(and(eq(t.sisChanges.userId, userId), isNull(t.sisChanges.pushedAt), gte(t.sisChanges.createdAt, new Date(Date.now() - 24 * 3600_000))))
    .orderBy(asc(t.sisChanges.createdAt))
    .limit(20);
  let sent = 0;
  for (const c of pending) {
    const kind = c.kind as ChangeKind;
    const on = prefs[kind] ?? !QUIET_BY_DEFAULT.has(kind);
    if (on) sent += await sendPush(userId, { title: c.title, body: c.body ?? "", url: c.url ?? "/school", tag: `sis-${c.kind}-${c.refKey}`.slice(0, 64) });
  }
  if (pending.length) await db.update(t.sisChanges).set({ pushedAt: new Date() }).where(inArray(t.sisChanges.id, pending.map((p) => p.id)));
  return sent;
}

/* ───────────────────────── account ───────────────────────── */

export type SchoolStatus = {
  connected: boolean;
  login?: string;
  method?: "auto" | "sis" | "cas";
  status?: string;
  displayName?: string | null;
  studyLabel?: string | null;
  lastOkAt?: Date | null;
  lastError?: string | null;
  pausedUntil?: Date | null;
  hasPassword?: boolean;
  hasToken?: boolean;
  sessionAlive?: boolean;
  notify: Record<string, boolean>;
  encryption: boolean;
};

export async function getStatus(userId: string): Promise<SchoolStatus> {
  const a = await getAccount(userId);
  if (!a) return { connected: false, notify: {}, encryption: sisCipher.configured() };
  const alive = !!(a.cookiesEnc && a.sessionUsedAt && Date.now() - a.sessionUsedAt.getTime() < 55 * 60_000);
  return {
    connected: true,
    login: a.login,
    method: a.method,
    status: a.status,
    displayName: a.displayName,
    studyLabel: a.studyLabel,
    lastOkAt: a.lastOkAt,
    lastError: a.lastError,
    pausedUntil: a.pausedUntil && a.pausedUntil > new Date() ? a.pausedUntil : null,
    hasPassword: !!a.passwordEnc,
    hasToken: !!a.icalTokenEnc,
    sessionAlive: alive,
    notify: a.notify,
    encryption: sisCipher.configured(),
  };
}

export type ConnectInput = { login: string; password?: string; method?: "auto" | "sis" | "cas"; icalToken?: string };

/**
 * Logs in once (verifies the password), reads the iCal token and the study info, stores everything
 * encrypted and runs the first sync of the token feeds. Without a password only the token feeds work.
 */
export async function connect(userId: string, input: ConnectInput) {
  if (!sisCipher.configured()) throw new Error("Na serveru chybí SIS_ENCRYPTION_KEY.");
  const method = input.method ?? "auto";
  let token = input.icalToken?.trim().match(/[0-9a-f]{32}/i)?.[0];
  let info: StudyInfo = {};
  let session: { jar: Record<string, string>; sisId: string } | null = null;
  if (input.password) {
    session = await loginWith(input.login.trim(), input.password, method, `u:${userId}`);
    if (!token) {
      const ex = await sisRequest(sisUrl("harmonogram/index.php", { do: "exporty", id: session.sisId }), session.jar, { queue: `u:${userId}` });
      token = parseIcalToken(ex.text);
    }
    try {
      const om = await sisRequest(sisUrl("omne/index.php", { id: session.sisId }), session.jar, { queue: `u:${userId}` });
      info = parseStudyInfo(om.text).data;
    } catch {
      /* optional */
    }
  } else if (!token) throw new Error("Zadej heslo, nebo aspoň token kalendáře.");
  else await fetchFeed("rozvrhng", token); // validates the token

  const now = new Date();
  // only a token was given: keep the stored password (and its session) of the same login instead of wiping it
  const prev = !input.password ? await getAccount(userId) : undefined;
  const keep = prev && prev.login === input.login.trim() && prev.passwordEnc ? prev : undefined;
  const values = {
    login: input.login.trim(),
    passwordEnc: input.password ? sisCipher.encrypt(input.password) : (keep?.passwordEnc ?? null),
    method,
    cookiesEnc: session ? sisCipher.encrypt(JSON.stringify(session.jar)) : (keep?.cookiesEnc ?? null),
    sisIdEnc: session ? sisCipher.encrypt(session.sisId) : (keep?.sisIdEnc ?? null),
    sessionAt: session ? now : (keep?.sessionAt ?? null),
    sessionUsedAt: session ? now : (keep?.sessionUsedAt ?? null),
    icalTokenEnc: token ? sisCipher.encrypt(token) : null,
    displayName: info.name ?? keep?.displayName ?? null,
    faculty: info.faculty ?? keep?.faculty ?? null,
    studyLabel: studyLabel(info) || keep?.studyLabel || null,
    status: keep ? keep.status : ("ok" as const),
    lastOkAt: now,
    lastError: keep?.lastError ?? null,
    failCount: keep?.failCount ?? 0,
    pausedUntil: null,
  };
  await db.insert(t.sisAccounts).values({ userId, ...values }).onConflictDoUpdate({ target: t.sisAccounts.userId, set: values });
  if (info.faculty) await writeCache(userId, "omne:info", info, [], MISC_PARSER_VERSION);
  if (token) {
    await syncSchedule(userId, { silent: true }).catch(() => {});
    await syncMyExams(userId, { silent: true }).catch(() => {});
  }
  return getStatus(userId);
}

/** Logs off in SIS and deletes the password, cookies, token and every sis_* row of the user. */
export async function disconnect(userId: string) {
  await logoff(userId);
  await db.transaction(async (tx) => {
    for (const tb of [t.sisCache, t.sisLessons, t.sisExamTerms, t.sisResults, t.sisCourses, t.sisChanges, t.sisWatches, t.sisActions]) await tx.delete(tb).where(eq(tb.userId, userId));
    await tx.delete(t.sisAccounts).where(eq(t.sisAccounts.userId, userId));
  });
}

/** "Otevírám SIS jinde": no session requests for `minutes` (token feeds keep running). */
export async function pauseSessionSync(userId: string, minutes = 60) {
  await db.update(t.sisAccounts).set({ pausedUntil: minutes > 0 ? new Date(Date.now() + minutes * 60_000) : null }).where(eq(t.sisAccounts.userId, userId));
}

export async function setNotify(userId: string, notify: Record<string, boolean>) {
  const clean = Object.fromEntries(Object.entries(notify).filter(([k]) => k in CHANGE_KINDS));
  await db.update(t.sisAccounts).set({ notify: clean }).where(eq(t.sisAccounts.userId, userId));
}

export async function setMethod(userId: string, method: "auto" | "sis" | "cas") {
  await db.update(t.sisAccounts).set({ method, cookiesEnc: null, sisIdEnc: null }).where(eq(t.sisAccounts.userId, userId));
}

async function token(userId: string) {
  const a = await getAccount(userId);
  return a?.icalTokenEnc ? sisCipher.decrypt(a.icalTokenEnc) : undefined;
}

/* ───────────────────────── sync: token feeds ───────────────────────── */

const fmtTime = (d: Date) => d.toLocaleTimeString("cs-CZ", { timeZone: "Europe/Prague", hour: "numeric", minute: "2-digit" });
const fmtDay = (d: Date) => d.toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague", weekday: "short", day: "numeric", month: "numeric" });

type SyncOpts = { silent?: boolean };

export async function syncSchedule(userId: string, opts: SyncOpts = {}) {
  const tok = await token(userId);
  if (!tok) return { skipped: "no token" };
  const feed = (await fetchFeed("rozvrhng", tok)).map(toLesson);
  const stored = await db.select().from(t.sisLessons).where(eq(t.sisLessons.userId, userId));
  const diff = diffLessons(
    stored.map((s) => ({ uid: s.uid, start: s.start.toISOString(), room: s.room, status: s.status, title: s.title })),
    feed,
  );
  const now = new Date();
  const soon = now.getTime() + 2 * 86400_000; // changes today/tomorrow are pushed
  const isFirst = stored.length === 0;
  await db.transaction(async (tx) => {
    for (const l of feed) {
      const moved = diff.moved.find((m) => m.lesson.uid === l.uid);
      const base = {
        ticket: l.ticket,
        courseCode: l.courseCode,
        title: l.title,
        kind: l.kind,
        start: new Date(l.start),
        end: new Date(l.end),
        room: l.room,
        address: l.address,
        teachers: l.teachers,
        note: l.note,
        lastSeenAt: now,
      };
      const prevStatus = stored.find((x) => x.uid === l.uid)?.status;
      const status: "active" | "cancelled" | "moved" = l.cancelled ? "cancelled" : moved || prevStatus === "moved" ? "moved" : "active";
      await tx
        .insert(t.sisLessons)
        .values({ userId, uid: l.uid, ...base, status })
        .onConflictDoUpdate({
          target: [t.sisLessons.userId, t.sisLessons.uid],
          set: { ...base, status, ...(moved ? { prevStart: new Date(moved.prevStart), prevRoom: moved.prevRoom, changedAt: now } : {}) },
        });
    }
    if (diff.cancelled.length)
      await tx
        .update(t.sisLessons)
        .set({ status: "cancelled", changedAt: now })
        .where(and(eq(t.sisLessons.userId, userId), inArray(t.sisLessons.uid, diff.cancelled.map((c) => c.uid))));
  });
  if (!isFirst && !opts.silent) {
    for (const c of diff.cancelled) {
      const d = new Date(c.start);
      if (d.getTime() < soon) await addChange(userId, "lesson_cancelled", c.uid, `Zrušeno: ${c.title}`, `${fmtDay(d)} ${fmtTime(d)}`, "/school/rozvrh");
    }
    for (const m of diff.moved) {
      const d = new Date(m.lesson.start);
      if (d.getTime() < soon || new Date(m.prevStart).getTime() < soon)
        await addChange(
          userId,
          "lesson_moved",
          `${m.lesson.uid}:${m.lesson.start}:${m.lesson.room}`,
          `Změna: ${m.lesson.title}`,
          `${fmtDay(d)} ${fmtTime(d)} · ${m.lesson.room ?? ""}${m.prevRoom && m.prevRoom !== m.lesson.room ? ` (dřív ${m.prevRoom})` : ""}`,
          "/school/rozvrh",
        );
    }
    for (const a of diff.added.filter((x) => new Date(x.start).getTime() < soon && new Date(x.start) > now))
      await addChange(userId, "lesson_new", a.uid, `Nová hodina: ${a.title}`, `${fmtDay(new Date(a.start))} ${fmtTime(new Date(a.start))} · ${a.room ?? ""}`, "/school/rozvrh");
  }
  await markJob(userId, "schedule");
  return { lessons: feed.length, added: diff.added.length, moved: diff.moved.length, cancelled: diff.cancelled.length };
}

export async function syncMyExams(userId: string, opts: SyncOpts = {}) {
  const tok = await token(userId);
  if (!tok) return { skipped: "no token" };
  const feed = (await fetchFeed("term_st2", tok)).map(toExam).filter((x) => !!x);
  const stored = await db.select().from(t.sisExamTerms).where(eq(t.sisExamTerms.userId, userId));
  const byZtid = new Map(stored.map((s) => [s.ztid, s]));
  const now = new Date();
  const seen = new Set<string>();
  for (const e of feed) {
    seen.add(e.ztid);
    const prev = byZtid.get(e.ztid);
    const values = {
      courseCode: e.courseCode ?? prev?.courseCode ?? null,
      courseTitle: e.courseTitle || prev?.courseTitle || null,
      type: e.type ?? prev?.type ?? null,
      start: new Date(e.start),
      end: new Date(e.end),
      room: e.room,
      address: e.address,
      examiner: e.examiner ?? prev?.examiner ?? null,
      deregisterUntil: e.deregisterUntil ? new Date(e.deregisterUntil) : (prev?.deregisterUntil ?? null),
      note: e.note,
      registered: true,
      source: "ical" as const,
      lastSeenAt: now,
    };
    await db.insert(t.sisExamTerms).values({ userId, ztid: e.ztid, ...values }).onConflictDoUpdate({ target: [t.sisExamTerms.userId, t.sisExamTerms.ztid], set: values });
    if (!opts.silent && prev?.registered && prev.start && (prev.start.getTime() !== values.start.getTime() || (prev.room ?? "") !== (values.room ?? "")))
      await addChange(userId, "exam_changed", `${e.ztid}:${e.start}:${e.room}`, `Změna termínu: ${values.courseTitle}`, `${fmtDay(values.start)} ${fmtTime(values.start)} · ${values.room ?? ""}`, "/school/zkousky");
  }
  // registered terms that left my feed = I was deregistered (or the term was cancelled)
  const gone = stored.filter((s) => s.registered && s.source === "ical" && !seen.has(s.ztid) && s.start && s.start > now);
  if (gone.length && feed.length)
    await db
      .update(t.sisExamTerms)
      .set({ registered: false })
      .where(and(eq(t.sisExamTerms.userId, userId), inArray(t.sisExamTerms.ztid, gone.map((g) => g.ztid))));
  await markJob(userId, "myExams");
  return { terms: feed.length };
}

/* ───────────────────────── sync: session pages ───────────────────────── */

/** Runs a session sync step; auth problems are recorded as one change (push) and rethrown. */
async function withSession<T>(userId: string, key: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof SisAuthError && e.kind === "bad_password") await addChange(userId, "auth", `bad_password:${new Date().toISOString().slice(0, 10)}`, "SIS: přihlášení selhalo", "Změnil(a) jsi heslo do SIS? Zadej ho znovu v Nastavení.", "/settings#skola");
    if (!(e instanceof SisAuthError && (e.kind === "paused" || e.kind === "not_connected"))) await cacheError(userId, key, e instanceof Error ? e.message : String(e)).catch(() => {});
    throw e;
  }
}

export async function syncAvailableExams(userId: string, opts: SyncOpts = {}) {
  return withSession(userId, "term_st2:zapsat", async () => {
    const res = await sisFetch(userId, "term_st2/index.php", { do: "zapsat", typ: "mnp", pocet: 1000, btn_hledat: "Hledat" }, { timeoutMs: 90_000 });
    const parsed = parseAvailableTerms(res.text);
    const mine = await sisFetch(userId, "term_st2/index.php", { do: "zapsane" }).then((r) => parseMyTerms(r.text)).catch(() => null);
    await writeCache(userId, "term_st2:zapsat", parsed.data, parsed.warnings, EXAMS_PARSER_VERSION);
    const stored = await db.select().from(t.sisExamTerms).where(eq(t.sisExamTerms.userId, userId));
    const known = new Map(stored.map((s) => [s.ztid, s]));
    const knownCourses = new Set(stored.filter((s) => s.source === "list").map((s) => s.courseCode));
    const isFirst = !stored.some((s) => s.source === "list");
    const all: (ExamTerm & { fromMine?: boolean })[] = [...parsed.data, ...(mine?.data ?? []).map((m) => ({ ...m, fromMine: true }))];
    const now = new Date();
    for (const e of all) {
      const prev = known.get(e.ztid);
      const values = {
        courseCode: e.courseCode ?? prev?.courseCode ?? null,
        courseTitle: e.courseTitle || prev?.courseTitle || null,
        type: e.type ?? prev?.type ?? null,
        start: e.start ? new Date(e.start) : (prev?.start ?? null),
        room: e.room ?? prev?.room ?? null,
        examiner: e.examiner ?? prev?.examiner ?? null,
        capacity: e.capacity,
        enrolled: e.enrolled,
        deregisterUntil: e.deregisterUntil ? new Date(e.deregisterUntil) : (prev?.deregisterUntil ?? null),
        registerUntil: e.registerUntil ? new Date(e.registerUntil) : (prev?.registerUntil ?? null),
        registerFrom: e.registerFrom ? new Date(e.registerFrom) : (prev?.registerFrom ?? null),
        note: e.note ?? prev?.note ?? null,
        registered: e.registered || (prev?.source === "ical" && prev.registered) || !!e.fromMine,
        actionParams: Object.values(e.actions)[0] ?? prev?.actionParams ?? {},
        source: prev?.source === "ical" ? ("ical" as const) : ("list" as const),
        lastSeenAt: now,
      };
      await db.insert(t.sisExamTerms).values({ userId, ztid: e.ztid, ...values }).onConflictDoUpdate({ target: [t.sisExamTerms.userId, t.sisExamTerms.ztid], set: values });
      if (!prev && !isFirst && !opts.silent && !e.fromMine && values.start && values.start > now)
        await addChange(
          userId,
          "exam_new",
          e.ztid,
          `Nový termín: ${values.courseTitle ?? values.courseCode}`,
          `${fmtDay(values.start)} ${fmtTime(values.start)}${values.room ? ` · ${values.room}` : ""}${e.capacity ? ` · ${e.enrolled ?? 0}/${e.capacity}` : ""}`,
          "/school/zkousky",
          { courseCode: values.courseCode, newCourse: !knownCourses.has(values.courseCode) },
        );
    }
    await markJob(userId, "availableExams");
    return { available: parsed.data.length, warnings: parsed.warnings };
  });
}

export async function syncResults(userId: string, opts: SyncOpts = {}) {
  return withSession(userId, "zkous_st:prehled", async () => {
    const res = await sisFetch(userId, "zkous_st/index.php", { do: "prehled" });
    const parsed = parseResults(res.text);
    await writeCache(userId, "zkous_st:prehled", { count: parsed.data.length }, parsed.warnings, STUDY_PARSER_VERSION);
    if (!parsed.data.length) return { results: 0, warnings: parsed.warnings };
    const key = (r: { courseCode: string; examType: string | null; attempt: number | null; year: string | null; grade: string | null }) => `${r.courseCode}|${r.examType}|${r.attempt}|${r.year}|${r.grade}`;
    const prev = await db.select().from(t.sisResults).where(eq(t.sisResults.userId, userId));
    const prevKeys = new Set(prev.map(key));
    await db.transaction(async (tx) => {
      await tx.delete(t.sisResults).where(eq(t.sisResults.userId, userId));
      await tx.insert(t.sisResults).values(parsed.data.map((r) => ({ userId, ...r })));
    });
    if (prev.length && !opts.silent)
      for (const r of parsed.data.filter((r) => r.grade && !prevKeys.has(key(r))))
        await addChange(userId, "grade", key(r), `${r.title}: ${r.grade}`, [examTypeLabel(r.examType), r.examiner].filter(Boolean).join(" · "), "/school/vysledky");
    await markJob(userId, "results");
    return { results: parsed.data.length, warnings: parsed.warnings };
  });
}

export async function syncInterim(userId: string, opts: SyncOpts = {}) {
  return withSession(userId, "grupicek", async () => {
    const res = await sisFetch(userId, "grupicek/index.php");
    const groups = parseInterimGroups(res.text);
    const details: Record<string, InterimResult[]> = {};
    for (const g of groups.data.slice(0, 15)) {
      try {
        const r = await sisFetch(userId, "grupicek/index_vysledky_inv.php", { id_skupiny: g.id });
        details[g.id] = parseInterimResults(r.text).data;
      } catch {
        /* next */
      }
    }
    const prev = await readCache<{ details: Record<string, InterimResult[]> }>(userId, "grupicek");
    await writeCache(userId, "grupicek", { groups: groups.data, details }, groups.warnings, STUDY_PARSER_VERSION);
    if (prev && !opts.silent)
      for (const g of groups.data) {
        const before = hashOf(prev.data.details?.[g.id] ?? []);
        const after = details[g.id];
        if (after?.length && before !== hashOf(after)) await addChange(userId, "interim", `${g.id}:${hashOf(after).slice(0, 10)}`, `Nové body: ${g.title}`, after.slice(-2).map((x) => `${x.label} ${x.value}`).join(" · "), "/school/vysledky");
      }
    await markJob(userId, "interim");
    return { groups: groups.data.length };
  });
}

export async function syncEnrolled(userId: string) {
  return withSession(userId, "predm_st2:zapsane", async () => {
    const res = await sisFetch(userId, "predm_st2/index.php", { do: "zapsane" });
    const parsed = parseEnrolled(res.text);
    await writeCache(userId, "predm_st2:zapsane", parsed.data, parsed.warnings, STUDY_PARSER_VERSION);
    if (parsed.data.length)
      await db.transaction(async (tx) => {
        await tx.update(t.sisCourses).set({ enrolled: false }).where(eq(t.sisCourses.userId, userId));
        for (const c of parsed.data) {
          const v = { title: c.title, semester: c.semester, credits: c.credits, hours: c.hours, completion: c.completion, obligation: c.obligation, tickets: c.tickets, enrolled: true, updatedAt: new Date() };
          await tx.insert(t.sisCourses).values({ userId, code: c.code, year: currentAcademicYear(), ...v }).onConflictDoUpdate({ target: [t.sisCourses.userId, t.sisCourses.code, t.sisCourses.year], set: v });
        }
      });
    await markJob(userId, "enrolled");
    return { courses: parsed.data.length };
  });
}

export async function syncPlan(userId: string) {
  return withSession(userId, "zkous_st:plan", async () => {
    const res = await sisFetch(userId, "zkous_st/index.php", { do: "prehled_plneni_planu" });
    let parsed = parsePlan(res.text);
    if (!parsed.data.length) parsed = parsePlan((await sisFetch(userId, "zkous_st/index.php", { do: "studijni_plan" })).text);
    await writeCache(userId, "zkous_st:plan", parsed.data, parsed.warnings, STUDY_PARSER_VERSION);
    try {
      const om = parseStudyInfo((await sisFetch(userId, "omne/index.php")).text);
      if (om.data.faculty) {
        await writeCache(userId, "omne:info", om.data, om.warnings, MISC_PARSER_VERSION);
        await db.update(t.sisAccounts).set({ displayName: om.data.name ?? null, faculty: om.data.faculty, studyLabel: studyLabel(om.data) || null }).where(eq(t.sisAccounts.userId, userId));
      }
    } catch {
      /* optional */
    }
    await markJob(userId, "plan");
    return { groups: parsed.data.length };
  });
}

export async function syncEnrolPlan(userId: string) {
  return withSession(userId, "predm_st2:zapis_plan", async () => {
    const res = await sisFetch(userId, "predm_st2/index.php", { do: "zapis_plan" }, { timeoutMs: 90_000 });
    const parsed = parsePlan(res.text);
    await writeCache(userId, "predm_st2:zapis_plan", parsed.data, parsed.warnings, STUDY_PARSER_VERSION);
    const open = /povolen\s+zápis|zapsat\s+vybrané|xzapsat/i.test(res.text);
    await writeCache(userId, "predm_st2:open", { open }, [], STUDY_PARSER_VERSION);
    return { groups: parsed.data.length, open };
  });
}

export const AGENDA_PAGES = {
  requests: { label: "Žádosti", path: "prezkumy_st/index.php", params: { do: "zadost" }, kind: "request_status" as ChangeKind, link: sisLinks.requests },
  fees: { label: "Poplatky", path: "prezkumy_st/index.php", params: { do: "poplatky" }, kind: null, link: sisLinks.fees },
  stipends: { label: "Stipendia", path: "wstip_st/index.php", params: { do: "stip" }, kind: "stipend" as ChangeKind, link: sisLinks.stipends },
  documents: { label: "Dokumenty", path: "stev_tisky/index.php", params: { do: "prehled" }, kind: "stipend" as ChangeKind, link: sisLinks.documents },
  board: { label: "Nástěnka", path: "nastenka/index.php", params: { do: "s_index" }, kind: null, link: sisLinks.board },
  szz: { label: "Státní závěrečné zkoušky", path: "szz_st/index.php", params: { do: "zkousky" }, kind: null, link: sisLinks.szz },
  theses: { label: "Kvalifikační práce", path: "dipl_st/index.php", params: { do: "main" }, kind: null, link: sisLinks.theses },
} as const;
export type AgendaKey = keyof typeof AGENDA_PAGES;

export async function syncAgenda(userId: string, only?: AgendaKey[], opts: SyncOpts = {}) {
  const out: Record<string, number> = {};
  for (const [k, p] of Object.entries(AGENDA_PAGES) as [AgendaKey, (typeof AGENDA_PAGES)[AgendaKey]][]) {
    if (only && !only.includes(k)) continue;
    try {
      await withSession(userId, `agenda:${k}`, async () => {
        const res = await sisFetch(userId, p.path, p.params);
        const parsed = parseGenericTable(res.text);
        const prev = await readCache<GenericTable>(userId, `agenda:${k}`);
        const changed = await writeCache(userId, `agenda:${k}`, parsed.data, parsed.warnings, MISC_PARSER_VERSION, { keepIfEmpty: false });
        if (changed && prev && p.kind && !opts.silent) {
          const before = new Set(prev.data.rows.map((r) => r.cells.join("|")));
          const fresh = parsed.data.rows.filter((r) => !before.has(r.cells.join("|")));
          for (const r of fresh.slice(0, 3)) await addChange(userId, p.kind, `${k}:${hashOf(r.cells).slice(0, 12)}`, `${p.label}: změna`, r.cells.filter(Boolean).slice(0, 4).join(" · "), "/school/agenda");
        }
        out[k] = parsed.data.rows.length;
      });
    } catch (e) {
      if (e instanceof SisAuthError) throw e;
      out[k] = -1;
    }
  }
  await markJob(userId, "agenda");
  return out;
}

export async function syncNews(userId: string, opts: SyncOpts = {}) {
  return withSession(userId, "news", async () => {
    const res = await sisFetch(userId, "index.php");
    const parsed = parseNews(res.text);
    const prev = await readCache<NewsItem[]>(userId, "news");
    await writeCache(userId, "news", parsed.data, parsed.warnings, MISC_PARSER_VERSION, { keepIfEmpty: false });
    if (prev && !opts.silent) {
      const old = new Set(prev.data.map((n) => n.title));
      for (const n of parsed.data.filter((n) => !old.has(n.title)).slice(0, 2)) await addChange(userId, "notice", hashOf(n.title).slice(0, 16), `SIS: ${n.title}`, n.text.slice(0, 140), "/school");
    }
    await markJob(userId, "news");
    return { news: parsed.data.length };
  });
}

/* ───────────────────────── public pages ───────────────────────── */

export async function syncHarmonogram() {
  // default filter = the current academic year
  const res = await sisRequest(sisUrl("harmonogram/index.php", { do: "filtr" }), {}, { timeoutMs: 45_000 });
  const parsed = parseHarmonogram(res.text);
  await writeCache(null, "harmonogram", parsed.data, parsed.warnings, MISC_PARSER_VERSION);
  return { items: parsed.data.length };
}

const COURSE_TTL = 7 * 86400_000;

export async function getCourseDetail(code: string, opts: { force?: boolean } = {}): Promise<{ data: CourseDetail; fetchedAt: Date; warnings: string[] } | null> {
  const c = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{3,16}$/.test(c)) return null;
  const [row] = await db.select().from(t.sisCourseCatalog).where(eq(t.sisCourseCatalog.code, c));
  if (row && !opts.force && Date.now() - row.fetchedAt.getTime() < COURSE_TTL) return { data: row.data as CourseDetail, fetchedAt: row.fetchedAt, warnings: [] };
  try {
    const res = await sisRequest(sisUrl("predmety/index.php", { do: "predmet", kod: c }), {}, { timeoutMs: 30_000 });
    const parsed = parseCourseDetail(res.text, c);
    if (!parsed.data.sections.length && row) return { data: row.data as CourseDetail, fetchedAt: row.fetchedAt, warnings: parsed.warnings };
    await db
      .insert(t.sisCourseCatalog)
      .values({ code: c, data: parsed.data, year: currentAcademicYear() })
      .onConflictDoUpdate({ target: t.sisCourseCatalog.code, set: { data: parsed.data, fetchedAt: new Date() } });
    return { data: parsed.data, fetchedAt: new Date(), warnings: parsed.warnings };
  } catch (e) {
    if (row) return { data: row.data as CourseDetail, fetchedAt: row.fetchedAt, warnings: [e instanceof Error ? e.message : "SIS nedostupný"] };
    throw e;
  }
}

/** Catalog search (public). Searches title and code; `fulltext` also annotation and syllabus. */
export async function searchCourses(q: string, opts: { fulltext?: boolean } = {}) {
  const query = q.trim();
  if (query.length < 2) return [];
  const isCode = /^[A-Z]{2,}[A-Z0-9]*\d/i.test(query) && !/\s/.test(query);
  const res = await sisRequest(
    sisUrl("predmety/index.php", {
      do: "search",
      nazev: isCode ? undefined : query,
      kod: isCode ? query.toUpperCase() : undefined,
      match: "substring",
      srch_nazev: 1,
      ...(opts.fulltext ? { srch_pam_a: 1, srch_pam_s: 1 } : {}),
      pocet: 100,
      b: "Hledej",
    }),
    {},
    { timeoutMs: 30_000 },
  );
  return parseCourseSearch(res.text).data.slice(0, 100);
}

/* ───────────────────────── watches ───────────────────────── */

export async function listWatches(userId: string) {
  return db.select().from(t.sisWatches).where(and(eq(t.sisWatches.userId, userId), eq(t.sisWatches.active, true))).orderBy(desc(t.sisWatches.createdAt));
}

export async function addWatch(userId: string, kind: "seat" | "new_term", target: string, opts: { autoRegister?: boolean; label?: string } = {}) {
  const autoAction = opts.autoRegister && kind === "seat" ? "register" : "none";
  const label = opts.label ?? (kind === "seat" ? (await db.select().from(t.sisExamTerms).where(and(eq(t.sisExamTerms.userId, userId), eq(t.sisExamTerms.ztid, target))))[0]?.courseTitle : target);
  await db
    .insert(t.sisWatches)
    .values({ userId, kind, target, autoAction, label: label ?? target })
    .onConflictDoUpdate({ target: [t.sisWatches.userId, t.sisWatches.kind, t.sisWatches.target], set: { active: true, autoAction } });
}

export async function removeWatch(userId: string, id: string) {
  await db.update(t.sisWatches).set({ active: false }).where(and(eq(t.sisWatches.userId, userId), eq(t.sisWatches.id, id)));
}

/** Seat watches: reads each watched term's detail; a freed seat → push (and opt-in auto registration). */
export async function checkWatches(userId: string) {
  const watches = (await listWatches(userId)).filter((w) => w.kind === "seat");
  if (!watches.length) return { checked: 0 };
  let checked = 0;
  for (const w of watches) {
    const [term] = await db.select().from(t.sisExamTerms).where(and(eq(t.sisExamTerms.userId, userId), eq(t.sisExamTerms.ztid, w.target)));
    if (term?.registered || (term?.start && term.start < new Date())) {
      await db.update(t.sisWatches).set({ active: false }).where(eq(t.sisWatches.id, w.id));
      continue;
    }
    const res = await withSession(userId, `watch:${w.target}`, () => sisFetch(userId, "term_st2/index.php", { do: "zapsat", sub: "detail", ztid: w.target }));
    const d = parseTermDetail(res.text, w.target).data;
    checked++;
    const free = d.capacity != null && d.enrolled != null && d.enrolled < d.capacity;
    const wasFree = (w.lastState as { free?: boolean } | null)?.free ?? false;
    await db.update(t.sisWatches).set({ lastCheckedAt: new Date(), lastState: { free, enrolled: d.enrolled, capacity: d.capacity } }).where(eq(t.sisWatches.id, w.id));
    if (term) await db.update(t.sisExamTerms).set({ capacity: d.capacity ?? term.capacity, enrolled: d.enrolled ?? term.enrolled }).where(eq(t.sisExamTerms.id, term.id));
    if (free && !wasFree) {
      const title = term?.courseTitle ?? w.label ?? "termín";
      const when = term?.start ? `${fmtDay(term.start)} ${fmtTime(term.start)}` : "";
      if (w.autoAction === "register") {
        const { autoRegister } = await import("./actions");
        const r = await autoRegister(userId, w.target).catch((e: Error) => ({ ok: false, message: e.message }));
        await addChange(userId, "action", `auto:${w.target}:${Date.now()}`, r.ok ? `Přihlášen(a): ${title}` : `Automatické přihlášení selhalo: ${title}`, r.ok ? when : r.message, "/school/zkousky");
        if (r.ok) await db.update(t.sisWatches).set({ active: false }).where(eq(t.sisWatches.id, w.id));
      } else await addChange(userId, "exam_seat", `${w.target}:${Date.now()}`, `Volné místo: ${title}`, `${when} · ${d.enrolled}/${d.capacity}`, "/school/zkousky");
    }
  }
  return { checked };
}

/* ───────────────────────── reminders ───────────────────────── */

async function reminders(userId: string) {
  const now = new Date();
  const hour = Number(now.toLocaleString("en-GB", { timeZone: "Europe/Prague", hour: "2-digit", hour12: false }));
  const mine = await db
    .select()
    .from(t.sisExamTerms)
    .where(and(eq(t.sisExamTerms.userId, userId), eq(t.sisExamTerms.registered, true), gte(t.sisExamTerms.start, now), lte(t.sisExamTerms.start, new Date(now.getTime() + 2 * 86400_000))));
  for (const e of mine) {
    if (!e.start) continue;
    const tomorrow = dayKey(e.start) === dayKey(new Date(now.getTime() + 86400_000));
    if (tomorrow && hour >= 18) await addChange(userId, "exam_reminder", e.ztid, `Zítra: ${e.courseTitle ?? "zkouška"}`, `${fmtTime(e.start)}${e.room ? ` · ${e.room}` : ""}`, "/school/zkousky");
  }
  const dereg = await db
    .select()
    .from(t.sisExamTerms)
    .where(and(eq(t.sisExamTerms.userId, userId), eq(t.sisExamTerms.registered, true), gte(t.sisExamTerms.deregisterUntil, now), lte(t.sisExamTerms.deregisterUntil, new Date(now.getTime() + 24 * 3600_000))));
  for (const e of dereg)
    await addChange(userId, "deregister_reminder", e.ztid, `Odhlásit lze do ${fmtDay(e.deregisterUntil!)} ${fmtTime(e.deregisterUntil!)}`, e.courseTitle ?? "", "/school/zkousky");
  const h = await readCache<Deadline[]>(null, "harmonogram");
  for (const d of h?.data ?? []) {
    const at = d.from ? new Date(d.from) : null;
    if (at && at > now && at.getTime() - now.getTime() < 3 * 86400_000 && /zápis|zkouškov|szz|státní|přihlaš|lhůta|odevzd/i.test(d.title))
      await addChange(userId, "deadline", hashOf(d).slice(0, 16), d.title, `od ${fmtDay(at)}${d.to ? ` do ${fmtDay(new Date(d.to))}` : ""}`, "/school");
  }
}

const dayKey = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Prague" });

/* ───────────────────────── scheduler ───────────────────────── */

export function currentAcademicYear(d = new Date()) {
  const y = d.getFullYear();
  return d.getMonth() >= 8 ? `${y}/${y + 1}` : `${y - 1}/${y}`;
}

async function markJob(userId: string | null, job: string) {
  await db
    .insert(t.sisCache)
    .values({ userId, scope: userId ?? "public", key: `job:${job}`, data: {}, hash: "" })
    .onConflictDoUpdate({ target: [t.sisCache.scope, t.sisCache.key], set: { fetchedAt: new Date() } });
}

async function jobTimes(userId: string | null) {
  const rows = await db
    .select({ key: t.sisCache.key, at: t.sisCache.fetchedAt })
    .from(t.sisCache)
    .where(and(eq(t.sisCache.scope, userId ?? "public"), sql`${t.sisCache.key} like 'job:%'`));
  return Object.fromEntries(rows.map((r) => [r.key.slice(4), r.at.getTime()]));
}

export async function isExamPeriod(now = new Date()) {
  const h = await readCache<Deadline[]>(null, "harmonogram");
  return !!h?.data.some((d) => /zkouškov/i.test(d.title) && d.from && new Date(d.from) <= now && (!d.to || new Date(d.to) >= now));
}

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Due jobs for one user per plan §5. Called every ~5 min by /api/cron/sis. */
export async function runDue(userId: string, deadline: number) {
  const a = await getAccount(userId);
  if (!a) return [];
  const now = Date.now();
  const hour = Number(new Date().toLocaleString("en-GB", { timeZone: "Europe/Prague", hour: "2-digit", hour12: false }));
  const day = hour >= 6 && hour < 22;
  const exam = await isExamPeriod();
  const last = await jobTimes(userId);
  const due = (job: string, every: number) => now - (last[job] ?? 0) >= every - 2 * MIN;
  const log: string[] = [];
  let needsVerification = !due("verification", 30 * MIN);
  const step = async (name: string, fn: () => Promise<unknown>) => {
    if (Date.now() > deadline) return log.push(`${name}: skipped (budget)`);
    try {
      log.push(`${name}: ${(JSON.stringify(await fn()) ?? "ok").slice(0, 120)}`);
    } catch (e) {
      log.push(`${name}: ERROR ${e instanceof Error ? e.message : e}`);
      if (e instanceof SisVerificationError || (e instanceof SisAuthError && e.message === SIS_VERIFICATION)) {
        needsVerification = true;
        await markJob(userId, "verification");
        // A calendar challenge can happen before the first login attempt.
        if (e instanceof SisVerificationError && a.passwordEnc) {
          await db.update(t.sisAccounts).set({ status: "down", lastError: SIS_VERIFICATION })
            .where(and(eq(t.sisAccounts.userId, userId), inArray(t.sisAccounts.status, ["ok", "down", "new"])));
        }
      }
      if (e instanceof SisAuthError) return "auth";
    }
  };

  // layer 1 – token feeds (no session)
  if (a.icalTokenEnc && !needsVerification) {
    if (due("schedule", day ? 30 * MIN : 3 * HOUR)) await step("schedule", () => syncSchedule(userId));
    if (!needsVerification && due("myExams", 30 * MIN)) await step("myExams", () => syncMyExams(userId));
  }
  await step("reminders", () => reminders(userId));

  // layer 2 – session (only with a stored password, not paused, not broken)
  const sessionOk = !needsVerification && a.passwordEnc && a.status !== "bad_password" && a.status !== "mfa" && !(a.pausedUntil && a.pausedUntil.getTime() > now);
  // An expired pause stays recorded until a session succeeds, even outside daytime sync hours.
  let resumeFailed = false;
  if (sessionOk && (a.pausedUntil || a.status === "down")) {
    resumeFailed = (await step("resume", () => verifySession(userId, a.lastError === SIS_VERIFICATION))) === "auth" || needsVerification;
  }
  if (sessionOk && day && !resumeFailed) {
    const watches = (await listWatches(userId)).filter((w) => w.kind === "seat");
    const jobs: [string, number, () => Promise<unknown>][] = [
      ["watches", 8 * MIN, () => checkWatches(userId)],
      ["availableExams", exam ? 15 * MIN : 12 * HOUR, () => syncAvailableExams(userId)],
      ["results", exam ? HOUR : 24 * HOUR, () => syncResults(userId)],
      ["interim", 12 * HOUR, () => syncInterim(userId)],
      ["enrolled", 24 * HOUR, () => syncEnrolled(userId)],
      ["news", 12 * HOUR, () => syncNews(userId)],
      ["agenda", 24 * HOUR, () => syncAgenda(userId)],
      ["plan", 7 * 24 * HOUR, () => syncPlan(userId)],
    ];
    for (const [name, every, fn] of jobs) {
      if (name === "watches" && !watches.length) continue;
      if (!due(name, every)) continue;
      const r = await step(name, async () => {
        const out = await fn();
        if (name === "watches") await markJob(userId, "watches");
        return out;
      });
      if (r === "auth" || needsVerification) break;
    }
  }
  await step("push", () => pushChanges(userId));
  return log;
}

export async function runPublicDue() {
  const last = await jobTimes(null);
  if (Date.now() - (last.harmonogram ?? 0) < 24 * HOUR) return "fresh";
  const r = await syncHarmonogram();
  await markJob(null, "harmonogram");
  return r;
}

/* ───────────────────────── manual refresh ───────────────────────── */

export const REFRESH_SECTIONS = ["schedule", "myExams", "availableExams", "results", "interim", "enrolled", "plan", "agenda", "news", "harmonogram", "enrolPlan"] as const;
export type RefreshSection = (typeof REFRESH_SECTIONS)[number];

/** Pull-to-refresh: forces one section, rate limited to 1× / 30 s. */
export async function refreshSection(userId: string, section: RefreshSection) {
  const last = await jobTimes(userId);
  const key = `manual:${section}`;
  if (Date.now() - (last[key] ?? 0) < 30_000) return { ok: false, message: "Obnoveno před chvílí." };

  const map: Record<RefreshSection, () => Promise<unknown>> = {
    schedule: () => syncSchedule(userId),
    myExams: () => syncMyExams(userId),
    availableExams: () => syncAvailableExams(userId),
    results: () => syncResults(userId),
    interim: () => syncInterim(userId),
    enrolled: () => syncEnrolled(userId),
    plan: () => syncPlan(userId),
    agenda: () => syncAgenda(userId),
    news: () => syncNews(userId),
    harmonogram: () => syncHarmonogram(),
    enrolPlan: () => syncEnrolPlan(userId),
  };
  try {
    let loginFailed = false;
    // Calendar feeds work independently, even during the one-hour pause.
    if (section === "schedule" || section === "myExams") {
      const a = await getAccount(userId);
      if (a?.passwordEnc && !(a.pausedUntil && a.pausedUntil > new Date())) {
        try {
          await verifySession(userId, true);
        } catch (e) {
          if (e instanceof Error && e.message === SIS_VERIFICATION) throw e;
          loginFailed = true;
        }
      }
      if (!a?.icalTokenEnc) return { ok: false, message: "Chybí token kalendáře. Znovu připoj SIS v Nastavení." };
    }
    await map[section]();
    await markJob(userId, key);
    await pushChanges(userId);
    if (loginFailed) return { ok: false, message: "Kalendář aktualizován. Přihlášení do SISu se nezdařilo." };
    return { ok: true, message: "Aktualizováno." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Obnovení selhalo." };
  }
}

/** A recently used cookie can already be invalid after a login on another device. */
export async function verifySession(userId: string, manual = false) {
  await sisFetch(userId, "index.php", {}, { manual });
  return true;
}

/* ───────────────────────── read models ───────────────────────── */

export async function getLessons(userId: string, from: Date, to: Date) {
  return db
    .select()
    .from(t.sisLessons)
    .where(and(eq(t.sisLessons.userId, userId), gte(t.sisLessons.start, from), lt(t.sisLessons.start, to)))
    .orderBy(asc(t.sisLessons.start));
}

/** All occurrences of one ticket (lesson detail sheet). */
export async function getTicketLessons(userId: string, ticket: string) {
  return db.select().from(t.sisLessons).where(and(eq(t.sisLessons.userId, userId), eq(t.sisLessons.ticket, ticket))).orderBy(asc(t.sisLessons.start));
}

export async function getSemesterRange(userId: string) {
  const [r] = await db
    .select({ min: sql<Date | null>`min(${t.sisLessons.start})`, max: sql<Date | null>`max(${t.sisLessons.start})` })
    .from(t.sisLessons)
    .where(eq(t.sisLessons.userId, userId));
  return { min: r?.min ? new Date(r.min) : null, max: r?.max ? new Date(r.max) : null };
}

/** ISO week number and parity of a date ("11. týden · lichý" is the semester week, see semesterWeek). */
export function semesterWeek(start: Date | null, d = new Date()) {
  if (!start) return null;
  const monday = (x: Date) => {
    const c = new Date(x);
    c.setHours(0, 0, 0, 0);
    c.setDate(c.getDate() - ((c.getDay() + 6) % 7));
    return c;
  };
  const n = Math.floor((monday(d).getTime() - monday(start).getTime()) / (7 * 86400_000)) + 1;
  return n >= 1 ? { week: n, parity: n % 2 ? ("lichý" as const) : ("sudý" as const) } : null;
}

export type ExamsView = {
  mine: ExamRow[];
  past: ExamRow[];
  available: { courseCode: string | null; courseCodes: string[]; courseTitle: string | null; terms: ExamRow[] }[];
  passedCourses: string[];
  watches: WatchRow[];
  updated: { mine: Date | null; available: Date | null };
  availableError: string | null;
};

export async function getExams(userId: string): Promise<ExamsView> {
  const rows = await db.select().from(t.sisExamTerms).where(eq(t.sisExamTerms.userId, userId)).orderBy(asc(t.sisExamTerms.start));
  const now = new Date();
  const mine = rows.filter((r) => r.registered && (!r.start || r.start >= new Date(now.getTime() - 3 * HOUR)));
  const past = rows.filter((r) => r.registered && r.start && r.start < new Date(now.getTime() - 3 * HOUR)).reverse();
  // every upcoming term, my own included, so each course group shows which term I'm on
  const listed = rows.filter((r) => !r.start || r.start >= now);
  const groups = new Map<string, ExamsView["available"][number]>();
  // group by title: SIS lists one course under several codes (e.g. JKB013 and the combined-study JKB013K)
  for (const r of listed) {
    const k = (r.courseTitle ?? r.courseCode ?? "?").trim().toLocaleLowerCase("cs");
    if (!groups.has(k)) groups.set(k, { courseCode: r.courseCode, courseCodes: [], courseTitle: r.courseTitle, terms: [] });
    const g = groups.get(k)!;
    if (r.courseCode && !g.courseCodes.includes(r.courseCode)) g.courseCodes.push(r.courseCode);
    g.terms.push(r);
  }
  const passed = new Set((await db.select({ c: t.sisResults.courseCode }).from(t.sisResults).where(and(eq(t.sisResults.userId, userId), eq(t.sisResults.passed, true)))).map((x) => x.c));
  const isPassed = (g: ExamsView["available"][number]) => g.courseCodes.some((c) => passed.has(c));
  const available = [...groups.values()].sort((a, b) => Number(isPassed(a)) - Number(isPassed(b)) || (a.courseTitle ?? "").localeCompare(b.courseTitle ?? "", "cs"));
  const last = await jobTimes(userId);
  const avail = await readCache(userId, "term_st2:zapsat");
  return {
    mine,
    past,
    available,
    passedCourses: [...passed].filter((c): c is string => !!c),
    watches: await listWatches(userId),
    updated: { mine: last.myExams ? new Date(last.myExams) : null, available: avail?.fetchedAt ?? null },
    availableError: avail?.error ?? null,
  };
}

const NUMERIC: Record<string, number> = { "1": 1, "2": 2, "3": 3, "4": 4, A: 1, B: 1.5, C: 2, D: 2.5, E: 3, F: 4 };

export type ResultsView = {
  results: ResultRow[];
  semesters: { key: string; year: string | null; semester: string | null; results: ResultRow[]; credits: number }[];
  stats: { creditsTotal: number; creditsSemester: number; average: number | null; weightedAverage: number | null; yearAverage: number | null; goal: number };
  interim: { groups: { id: string; title: string; code: string | null; when: string | null }[]; details: Record<string, InterimResult[]> } | null;
  updated: Date | null;
  error: string | null;
};

export async function getResults(userId: string): Promise<ResultsView> {
  const results = await db.select().from(t.sisResults).where(eq(t.sisResults.userId, userId)).orderBy(desc(t.sisResults.year), desc(t.sisResults.semester), asc(t.sisResults.title));
  // last attempt per course+exam type counts
  const best = new Map<string, ResultRow>();
  for (const r of results) {
    const k = `${r.courseCode}|${r.examType}`;
    const p = best.get(k);
    if (!p || (r.attempt ?? 0) > (p.attempt ?? 0)) best.set(k, r);
  }
  const passedCourses = new Map<string, ResultRow>();
  for (const r of results) if (r.passed && !passedCourses.has(r.courseCode)) passedCourses.set(r.courseCode, r);
  const creditsTotal = [...passedCourses.values()].reduce((s, r) => s + (r.credits ?? 0), 0);
  const graded = [...best.values()].filter((r) => r.grade && NUMERIC[r.grade.trim().toUpperCase()] != null);
  const avg = (rs: ResultRow[], weighted: boolean) => {
    const w = rs.reduce((s, r) => s + (weighted ? (r.credits ?? 0) : 1), 0);
    return w ? rs.reduce((s, r) => s + NUMERIC[r.grade!.trim().toUpperCase()] * (weighted ? (r.credits ?? 0) : 1), 0) / w : null;
  };
  const year = currentAcademicYear();
  const semMap = new Map<string, ResultsView["semesters"][number]>();
  for (const r of results) {
    const k = `${r.year ?? "?"} ${r.semester ?? ""}`.trim();
    if (!semMap.has(k)) semMap.set(k, { key: k, year: r.year, semester: r.semester, results: [], credits: 0 });
    const s = semMap.get(k)!;
    s.results.push(r);
    if (r.passed) s.credits += r.credits ?? 0;
  }
  const semesters = [...semMap.values()];
  const interim = await readCache<NonNullable<ResultsView["interim"]>>(userId, "grupicek");
  const cache = await readCache(userId, "zkous_st:prehled");
  return {
    results,
    semesters,
    stats: {
      creditsTotal,
      creditsSemester: semesters[0]?.credits ?? 0,
      average: avg(graded, false),
      weightedAverage: avg(graded, true),
      yearAverage: avg(graded.filter((r) => r.year === year), true),
      goal: 180,
    },
    interim: interim?.data ?? null,
    updated: cache?.fetchedAt ?? null,
    error: cache?.error ?? null,
  };
}

export async function getCourses(userId: string) {
  const courses = await db.select().from(t.sisCourses).where(and(eq(t.sisCourses.userId, userId), eq(t.sisCourses.enrolled, true))).orderBy(asc(t.sisCourses.title));
  const now = new Date();
  const exams = await db.select().from(t.sisExamTerms).where(and(eq(t.sisExamTerms.userId, userId), gte(t.sisExamTerms.start, now))).orderBy(asc(t.sisExamTerms.start));
  const results = await db.select().from(t.sisResults).where(eq(t.sisResults.userId, userId));
  // fall back to the schedule when the enrolled list was never synced
  let fromSchedule: { code: string; title: string }[] = [];
  if (!courses.length) {
    const ls = await db
      .selectDistinctOn([t.sisLessons.courseCode], { code: t.sisLessons.courseCode, title: t.sisLessons.title })
      .from(t.sisLessons)
      .where(and(eq(t.sisLessons.userId, userId), sql`${t.sisLessons.courseCode} is not null`));
    fromSchedule = ls.filter((l): l is { code: string; title: string } => !!l.code);
  }
  const cache = await readCache(userId, "predm_st2:zapsane");
  const list = courses.length
    ? courses.map((c) => ({ code: c.code, title: c.title, credits: c.credits, completion: c.completion, obligation: c.obligation, hours: c.hours, tickets: c.tickets }))
    : fromSchedule.map((c) => ({ code: c.code, title: c.title, credits: null, completion: null, obligation: null, hours: null, tickets: [] as string[] }));
  return {
    courses: list.map((c) => ({
      ...c,
      nextExam: exams.find((e) => e.courseCode === c.code && e.registered) ?? null,
      availableTerms: exams.filter((e) => e.courseCode === c.code && !e.registered).length,
      result: results.find((r) => r.courseCode === c.code && r.passed) ?? results.find((r) => r.courseCode === c.code) ?? null,
    })),
    updated: cache?.fetchedAt ?? null,
    error: cache?.error ?? null,
    fromSchedule: !courses.length,
  };
}

export async function getCourseView(userId: string, code: string) {
  const c = code.toUpperCase();
  const [detail, lessons, exams, results, interim] = await Promise.all([
    getCourseDetail(c).catch(() => null),
    db.select().from(t.sisLessons).where(and(eq(t.sisLessons.userId, userId), eq(t.sisLessons.courseCode, c))).orderBy(asc(t.sisLessons.start)),
    db.select().from(t.sisExamTerms).where(and(eq(t.sisExamTerms.userId, userId), eq(t.sisExamTerms.courseCode, c))).orderBy(asc(t.sisExamTerms.start)),
    db.select().from(t.sisResults).where(and(eq(t.sisResults.userId, userId), eq(t.sisResults.courseCode, c))),
    readCache<NonNullable<ResultsView["interim"]>>(userId, "grupicek"),
  ]);
  const groups = interim?.data.groups.filter((g) => g.code === c) ?? [];
  return { code: c, detail, lessons, exams, results, interim: groups.map((g) => ({ ...g, results: interim!.data.details[g.id] ?? [] })) };
}

export async function getStudy(userId: string) {
  const [plan, info, results] = await Promise.all([readCache<PlanGroup[]>(userId, "zkous_st:plan"), readCache<StudyInfo>(userId, "omne:info"), getResults(userId)]);
  const agenda = await Promise.all((["szz", "theses"] as const).map(async (k) => [k, await readCache<GenericTable>(userId, `agenda:${k}`)] as const));
  return {
    plan: plan?.data ?? [],
    planUpdated: plan?.fetchedAt ?? null,
    planError: plan?.error ?? null,
    info: info?.data ?? null,
    credits: results.stats.creditsTotal,
    goal: results.stats.goal,
    szz: agenda[0][1],
    theses: agenda[1][1],
  };
}

export async function getEnrolment(userId: string) {
  const [enrolled, plan, open] = await Promise.all([
    readCache<{ code: string; title: string; credits: number | null; semester: string | null; completion: string | null }[]>(userId, "predm_st2:zapsane"),
    readCache<PlanGroup[]>(userId, "predm_st2:zapis_plan"),
    readCache<{ open: boolean }>(userId, "predm_st2:open"),
  ]);
  return {
    enrolled: enrolled?.data ?? [],
    enrolledUpdated: enrolled?.fetchedAt ?? null,
    credits: (enrolled?.data ?? []).reduce((s, c) => s + (c.credits ?? 0), 0),
    plan: plan?.data ?? [],
    planUpdated: plan?.fetchedAt ?? null,
    open: open?.data.open ?? false,
    error: enrolled?.error ?? plan?.error ?? null,
  };
}

export async function getAgenda(userId: string) {
  const tables = await Promise.all(
    (Object.keys(AGENDA_PAGES) as AgendaKey[])
      .filter((k) => k !== "szz" && k !== "theses")
      .map(async (k) => ({ key: k, label: AGENDA_PAGES[k].label, sisUrl: AGENDA_PAGES[k].link(), cache: await readCache<GenericTable>(userId, `agenda:${k}`) })),
  );
  const harmonogram = await readCache<Deadline[]>(null, "harmonogram");
  return { tables, harmonogram: harmonogram?.data ?? [], harmonogramUpdated: harmonogram?.fetchedAt ?? null };
}

export async function getChanges(userId: string, opts: { since?: Date; limit?: number } = {}) {
  return db
    .select()
    .from(t.sisChanges)
    .where(and(eq(t.sisChanges.userId, userId), opts.since ? gte(t.sisChanges.createdAt, opts.since) : undefined))
    .orderBy(desc(t.sisChanges.createdAt))
    .limit(opts.limit ?? 30);
}

export async function markChangesRead(userId: string, ids?: string[]) {
  await db
    .update(t.sisChanges)
    .set({ readAt: new Date() })
    .where(and(eq(t.sisChanges.userId, userId), isNull(t.sisChanges.readAt), ids?.length ? inArray(t.sisChanges.id, ids) : undefined));
}

export type Overview = {
  status: SchoolStatus;
  current: Lesson | null;
  next: Lesson | null;
  today: Lesson[];
  tomorrow: Lesson[];
  exams: ExamRow[];
  changes: ChangeRow[];
  unread: number;
  deadlines: Deadline[];
  news: NewsItem[];
  week: { week: number; parity: "lichý" | "sudý" } | null;
  updated: Date | null;
};

export async function getOverview(userId: string): Promise<Overview> {
  const now = new Date();
  const start = startOfPragueDay(now);
  const [status, lessons, exams, changes, unread, h, news, range, last] = await Promise.all([
    getStatus(userId),
    getLessons(userId, start, new Date(start.getTime() + 2 * 86400_000 + 2 * HOUR)),
    db
      .select()
      .from(t.sisExamTerms)
      .where(and(eq(t.sisExamTerms.userId, userId), eq(t.sisExamTerms.registered, true), gte(t.sisExamTerms.start, new Date(now.getTime() - 3 * HOUR))))
      .orderBy(asc(t.sisExamTerms.start))
      .limit(5),
    getChanges(userId, { limit: 12 }),
    db.select({ n: sql<number>`count(*)::int` }).from(t.sisChanges).where(and(eq(t.sisChanges.userId, userId), isNull(t.sisChanges.readAt))),
    readCache<Deadline[]>(null, "harmonogram"),
    readCache<NewsItem[]>(userId, "news"),
    getSemesterRange(userId),
    jobTimes(userId),
  ]);
  const active = lessons.filter((l) => l.status !== "cancelled");
  const todayKey = dayKey(now);
  const tomorrowKey = dayKey(new Date(now.getTime() + 86400_000));
  return {
    status,
    current: active.find((l) => l.start <= now && l.end > now) ?? null,
    next: active.find((l) => l.start > now) ?? null,
    today: lessons.filter((l) => dayKey(l.start) === todayKey),
    tomorrow: lessons.filter((l) => dayKey(l.start) === tomorrowKey),
    exams,
    changes,
    unread: unread[0]?.n ?? 0,
    deadlines: (h?.data ?? []).filter((d) => (d.to ? new Date(d.to) : d.from ? new Date(d.from) : now) >= now).slice(0, 5),
    news: (news?.data ?? []).slice(0, 3),
    week: semesterWeek(range.min, now),
    updated: last.schedule ? new Date(last.schedule) : null,
  };
}

export function startOfPragueDay(d = new Date()) {
  const [y, m, day] = dayKey(d).split("-").map(Number);
  const guess = Date.UTC(y, m - 1, day);
  const off = new Date(guess).toLocaleString("en-US", { timeZone: "Europe/Prague", timeZoneName: "shortOffset" });
  const h = Number(/GMT([+-]\d+)/.exec(off)?.[1] ?? 1);
  return new Date(guess - h * HOUR);
}

/** For the AI: my lessons in a range in a compact form. */
export async function scheduleForAi(userId: string, from: Date, to: Date) {
  return (await getLessons(userId, from, to)).map((l) => ({
    title: l.title,
    code: l.courseCode,
    kind: l.kind,
    start: l.start.toISOString(),
    end: l.end.toISOString(),
    room: l.room,
    teachers: l.teachers,
    status: l.status,
  }));
}

