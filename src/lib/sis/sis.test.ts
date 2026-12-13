/**
 * Parser and diff tests on synthetic, anonymised fixtures shaped like SIS pages (plan §2).
 * Replace/extend with real saved pages from scripts/sis-probe.ts (src/lib/sis/__fixtures__).
 * Run: npm test
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diffLessons, parseIcs, parseTicket, toExam, toLesson } from "./ical";
import { czDate, findSisId, isLoggedOut, pragueIso } from "./parse/dom";
import { parseAvailableTerms, parseMyTerms, parseTermDetail } from "./parse/exams";
import { parseEnrolled, parsePlan, parseResults } from "./parse/study";
import { htmlToText, parseCourseDetail, parseGenericTable, parseIcalToken, sisDocTarget } from "./parse/misc";
import { sisDeepLink } from "./links";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseCourseSearch, parseHarmonogram, parseNews } from "./parse/misc";

const fixture = (n: string) => readFileSync(join(import.meta.dirname, "__fixtures__", n), "utf8");

const ICS = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT",
  "UID:26aJKB007p1_123456@11230",
  "DTSTART;TZID=Europe/Prague:20261014T093000",
  "DTEND;TZID=Europe/Prague:20261014T105000",
  "SUMMARY:Sociální psychologie",
  "LOCATION:C117\\, Jinonice\\, U Kříže 8",
  "DESCRIPTION:Vyučující: M. Vranka\\nPoznámka: sudé týdny",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:ZTIDzktermin987654JKB007Zk",
  "DTSTART:20270127T073000Z",
  "DTEND:20270127T093000Z",
  "SUMMARY:Zk - Sociální psychologie",
  "LOCATION:H215\\, Hollar",
  "DESCRIPTION:Zkoušející: M. Vranka\\nOdhlásit do: 25.01.2027 23:59",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

describe("ical", () => {
  const ev = parseIcs(ICS);
  it("parses events with Prague local time", () => {
    assert.equal(ev.length, 2);
    assert.equal(ev[0].start, "2026-10-14T07:30:00.000Z");
  });
  it("maps a lesson", () => {
    const l = toLesson(ev[0]);
    assert.equal(l.ticket, "26aJKB007p1");
    assert.equal(l.courseCode, "JKB007");
    assert.equal(l.kind, "Přednáška");
    assert.equal(l.room, "C117");
    assert.equal(l.address, "Jinonice, U Kříže 8");
    assert.deepEqual(l.teachers, ["M. Vranka"]);
    assert.equal(l.note, "sudé týdny");
  });
  it("maps an exam", () => {
    const e = toExam(ev[1])!;
    assert.equal(e.ztid, "987654");
    assert.equal(e.courseCode, "JKB007");
    assert.equal(e.type, "Zk");
    assert.equal(e.courseTitle, "Sociální psychologie");
    assert.equal(e.deregisterUntil, "2027-01-25T22:59:00.000Z");
  });
  it("ticket kinds", () => {
    assert.deepEqual(parseTicket("26aJKB007x2"), { code: "JKB007", kind: "Cvičení" });
  });
  it("diff finds moved and cancelled lessons inside the feed window only", () => {
    const feed = [toLesson(ev[0]), { ...toLesson(ev[0]), uid: "b", start: "2026-10-28T08:30:00.000Z", room: "C118" }];
    const stored = [
      { uid: "b", start: "2026-10-28T07:30:00.000Z", room: "C117", status: "active", title: "x" },
      { uid: "gone", start: "2026-10-20T07:30:00.000Z", room: "C117", status: "active", title: "y" },
      { uid: "old", start: "2026-01-01T07:30:00.000Z", room: "C117", status: "active", title: "z" },
    ];
    const d = diffLessons(stored, feed, new Date("2026-10-01"));
    assert.equal(d.added.length, 1);
    assert.equal(d.moved[0].lesson.uid, "b");
    assert.deepEqual(d.cancelled.map((c) => c.uid), ["gone"]);
  });
});

describe("dom helpers", () => {
  it("czech dates", () => {
    assert.equal(czDate("27. 1. 2027 8:30"), "2027-01-27T07:30:00.000Z");
    assert.equal(czDate("01.07.2027"), "2027-06-30T22:00:00.000Z");
    assert.equal(pragueIso(2026, 10, 25, 3, 0), "2026-10-25T02:00:00.000Z");
  });
  it("session detection", () => {
    assert.equal(findSisId('<a href="x.php?id=0123456789abcdef0123456789abcdef&amp;do=a">'), "0123456789abcdef0123456789abcdef");
    assert.equal(isLoggedOut('<a href="logoff.php">Odhlásit</a>', "https://is.cuni.cz/studium/index.php"), false);
    assert.equal(isLoggedOut("Vaše předchozí přihlášení bylo ukončeno", "https://is.cuni.cz/studium/index.php"), true);
    assert.equal(isLoggedOut("<form>", "https://is.cuni.cz/studium/login.php"), true);
  });
});

describe("pages", () => {
  it("available terms by header, any column order", () => {
    const html = `<table><tr><th>Datum</th><th>Kód</th><th>Název</th><th>Místnost</th><th>Kapacita</th><th></th></tr>
      <tr><td>27.01.2027 08:30</td><td>JKB007</td><td>Sociální psychologie</td><td>H215</td><td>88/90</td>
      <td><a href="index.php?do=xzapsat&amp;ztid=987654&amp;povinn=JKB007&amp;typ=Zk&amp;sem=1">Zapsat</a></td></tr></table>`;
    const r = parseAvailableTerms(html);
    assert.deepEqual(r.warnings, []);
    const e = r.data[0];
    assert.equal(e.ztid, "987654");
    assert.equal(e.enrolled, 88);
    assert.equal(e.capacity, 90);
    assert.equal(e.start, "2027-01-27T07:30:00.000Z");
    assert.equal(e.actions.xzapsat.povinn, "JKB007");
    assert.equal(e.registered, false);
  });
  it("term detail", () => {
    const html = `<table><tr><th>Kapacita:</th><td>90</td></tr><tr><th>Počet přihlášených:</th><td>89</td></tr>
      <tr><th>Datum:</th><td>27.01.2027</td></tr><tr><th>Hodina:</th><td>8:30</td></tr><tr><th>Odhlásit do:</th><td>25.01.2027 23:59</td></tr></table>
      <a href="index.php?do=xskrt&ztid=5">Odhlásit</a>`;
    const d = parseTermDetail(html, "5").data;
    assert.equal(d.capacity, 90);
    assert.equal(d.enrolled, 89);
    assert.equal(d.registered, true);
    assert.equal(d.start, "2027-01-27T07:30:00.000Z");
  });
  it("results with semester group rows", () => {
    const html = `<table><tr><th>Kód</th><th>Název</th><th>Typ examinace</th><th>Pokus</th><th>Výsledek</th><th>Datum</th><th>Kredity</th><th>Typ</th></tr>
      <tr><td colspan="8">2026/2027 - zimní semestr</td></tr>
      <tr><td>JKB007</td><td>Sociální psychologie</td><td>Zk</td><td>1</td><td>1</td><td>27.01.2027</td><td>6</td><td>P</td></tr>
      <tr><td>JKB008</td><td>Statistika</td><td>Z</td><td>1</td><td>Z</td><td></td><td>3</td><td>PV</td></tr></table>`;
    const r = parseResults(html).data;
    assert.equal(r.length, 2);
    assert.equal(r[0].year, "2026/2027");
    assert.equal(r[0].semester, "ZS");
    assert.equal(r[0].passed, true);
    assert.equal(r[1].obligation, "PV");
  });
  it("plan groups with minimum credits", () => {
    const html = `<table><tr><th>Kód</th><th>Název</th><th>Kredity</th><th>Plnění</th></tr>
      <tr><td colspan="4">Povinné předměty (min. 60 kr.)</td></tr>
      <tr><td>JKB007</td><td>Sociální psychologie</td><td>6</td><td>splněno</td></tr>
      <tr><td>JKB009</td><td>Metodologie</td><td>5</td><td>nesplněno</td></tr></table>`;
    const g = parsePlan(html).data;
    assert.equal(g.length, 1);
    assert.equal(g[0].minCredits, 60);
    assert.equal(g[0].earned, 6);
  });
  it("course detail sections + text", () => {
    const html = `<h1>Sociální psychologie - JKB007</h1><table><tr><th>Garant:</th><td>doc. X</td></tr></table>
      <div class="form_div"><div class="form_div_title">Anotace</div><p>Kurz o lidech.</p><ul><li>bod</li></ul></div>`;
    const c = parseCourseDetail(html, "JKB007").data;
    assert.equal(c.title, "Sociální psychologie");
    assert.equal(c.garant, "doc. X");
    assert.equal(c.sections[0].title, "Anotace");
    assert.match(c.sections[0].text, /Kurz o lidech\.\n• bod/);
    assert.equal(htmlToText("a<br>b"), "a\nb");
  });
  it("generic table drops action links", () => {
    const t = parseGenericTable(`<table><tr><th>Typ</th><th>Stav</th></tr><tr><td>Obecná</td><td>Podáno</td><td><a href="?do=xedit">e</a><a href="?do=detail">d</a></td></tr></table>`).data;
    assert.deepEqual(t.rows[0].cells.slice(0, 2), ["Obecná", "Podáno"]);
    assert.deepEqual(t.rows[0].links.map((l) => l.href), ["?do=detail"]);
  });
  it("ical token and deep links", () => {
    assert.equal(parseIcalToken('<a href="https://is.cuni.cz/studium/ical.php?typ=rozvrhng&amp;token=0123456789abcdef0123456789abcdef">'), "0123456789abcdef0123456789abcdef");
    assert.equal(sisDeepLink("term_st2/index.php", { do: "zapsane" }), "https://is.cuni.cz/studium/index.php?sso?ret=term_st2%2Findex.php%3Fdo%3Dzapsane");
  });
});

describe("real public SIS pages (fixtures saved 2026-12-13)", () => {
  it("harmonogram", () => {
    const r = parseHarmonogram(fixture("pub_harmonogram.html"));
    assert.ok(r.data.length > 50);
    assert.equal(r.data[0].title, "Elektronická přihláška - akademický rok");
    assert.equal(r.data[0].from, "2025-09-30T22:00:00.000Z");
  });
  it("course search", () => {
    const r = parseCourseSearch(fixture("pub_search.html"));
    assert.equal(r.data.length, 20);
    assert.equal(r.data[0].code, "APS300507");
  });
  it("course detail", () => {
    const c = parseCourseDetail(fixture("pub_course.html"), "APS300507").data;
    assert.equal(c.title, "Aktuální otázky ze sexuální psychologie");
    assert.equal(c.credits, "3");
    assert.ok(c.sections.some((s) => s.title === "Sylabus"));
    assert.ok(!c.sections.some((s) => /Poslední úprava/.test(s.text)));
    assert.match(c.moodle ?? "", /^https:\/\/is\.cuni\.cz\/studium\/moodle\//);
  });
});

/* Private pages from scripts/sis-probe.ts (gitignored, personal data): run only where they exist. */
const priv = (n: string) => join(import.meta.dirname, "__fixtures__", `${n}.html`);
const hasPriv = existsSync(priv("term_zapsane"));

describe("logged-in SIS pages (local fixtures)", { skip: !hasPriv && "no private fixtures" }, () => {
  it("my terms with action links", () => {
    const r = parseMyTerms(readFileSync(priv("term_zapsane"), "utf8"));
    assert.deepEqual(r.warnings, []);
    assert.ok(r.data.length > 0);
    const e = r.data[0];
    assert.match(e.ztid, /^\d+$/);
    assert.ok(e.courseCode && !/\(/.test(e.courseTitle));
    assert.ok(e.start && e.deregisterUntil);
    assert.ok(e.actions.xskrt?.povinn && e.registered);
  });
  it("results: year from caption, semester from icons", () => {
    const r = parseResults(readFileSync(priv("zkous_prehled"), "utf8"));
    assert.deepEqual(r.warnings, []);
    assert.ok(r.data.every((x) => /^\d{4}\/\d{4}$/.test(x.year ?? "")));
    assert.ok(r.data.some((x) => x.obligation === "P" && x.semester));
  });
  it("enrolled courses with 3-row header", () => {
    const r = parseEnrolled(readFileSync(priv("predm_zapsane"), "utf8"));
    assert.ok(r.data.length > 3);
    assert.ok(r.data.every((c) => /^[A-Z][A-Z0-9]+$/.test(c.code) && c.title !== "---"));
    assert.ok(r.data.some((c) => (c.credits ?? 0) > 0 && c.hours && c.completion));
  });
  it("plan fulfilment groups with minimum credits", () => {
    const g = parsePlan(readFileSync(priv("zkous_plneni"), "utf8")).data;
    assert.ok(g.length > 2);
    assert.ok(g.some((x) => x.minCredits && x.courses.some((c) => c.credits)));
  });
  it("news and token", () => {
    assert.ok(parseNews(readFileSync(priv("home"), "utf8")).data.length > 0);
    assert.ok(parseIcalToken(readFileSync(priv("exporty"), "utf8")));
  });
});

describe("exam pages (local fixtures)", { skip: !(hasPriv && existsSync(priv("term_detail"))) && "no private fixtures" }, () => {
  it("listed terms: capacity, deadlines, register link, note row", () => {
    const r = parseAvailableTerms(readFileSync(priv("term_zapsat"), "utf8"));
    assert.deepEqual(r.warnings, []);
    assert.ok(r.data.length > 5);
    assert.ok(r.data.every((e) => e.capacity != null && e.enrolled != null && e.start));
    assert.ok(r.data.some((e) => e.actions.xzapsat?.povinn && e.actions.xzapsat.rl === "-1"));
    assert.ok(r.data.some((e) => e.note));
    assert.ok(r.data.every((e) => !e.type || ["Zk", "KZ", "Z", "Kv"].includes(e.type) || e.type.length > 3));
  });
  it("term detail", () => {
    const html = readFileSync(priv("term_detail"), "utf8");
    const ztid = /ztid=(\d+)/.exec(html)![1];
    const d = parseTermDetail(html, ztid).data;
    assert.ok(d.courseTitle && d.courseCode);
    assert.ok(d.capacity != null && d.enrolled != null && d.start && d.deregisterUntil);
    assert.ok(d.room && !d.room.includes(","));
    assert.equal(d.end, null);
  });
});

describe("PDF proxy target (sisDocTarget)", () => {
  it("allows a document link and drops the session id", () => {
    assert.deepEqual(sisDocTarget("../stev_tisky/index.php?&amp;tid=&amp;dok=12&amp;id=abc"), { path: "stev_tisky/index.php", params: { tid: "", dok: "12" } });
  });
  it("refuses actions however they are hidden", () => {
    for (const href of [
      "/studium/term_st2/index.php?do=xskrt&ztid=123&amp;do=prehled",
      "/studium/stev_tisky/index.php?do=xskrt&ztid=123&amp;do=prehled",
      "/studium/stev_tisky/index.php?do=prehled&do=xskrt",
      "/studium/stev_tisky/index.php?DO=Xskrt",
      "/studium/stev_tisky/index.php?d%6F=xskrt",
      "/studium/stev_tisky/index.php?do=%20xskrt",
      "/studium/loginy/index.php",
      "https://evil.example/studium/stev_tisky/index.php",
      "https://is.cuni.cz:8443/studium/stev_tisky/index.php",
      "javascript:alert(1)",
    ])
      assert.equal(sisDocTarget(href), null, href);
  });
});
