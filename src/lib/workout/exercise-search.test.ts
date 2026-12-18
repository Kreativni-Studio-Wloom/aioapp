import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_EXERCISES } from "./exercise-data";
import { EXERCISE_EN, matchesExerciseQuery } from "./exercise-search";

const find = (q: string) => BUILTIN_EXERCISES.filter((e) => matchesExerciseQuery(e, q)).map((e) => e.name);

describe("exercise search (Czech + English)", () => {
  it("every built-in exercise has an English alternative", () => {
    const missing = BUILTIN_EXERCISES.filter((e) => !EXERCISE_EN[e.name]?.length).map((e) => e.name);
    assert.deepEqual(missing, []);
    const stale = Object.keys(EXERCISE_EN).filter((n) => !BUILTIN_EXERCISES.some((e) => e.name === n));
    assert.deepEqual(stale, []);
  });
  it("finds by English names", () => {
    assert.ok(find("deadlift").includes("Mrtvý tah"));
    assert.ok(find("press").includes("Tlak nad hlavu (OHP)"));
    assert.ok(find("overhead").includes("Tlak nad hlavu (OHP)"));
    assert.ok(find("overhead press").includes("Tlak nad hlavu (OHP)"));
    assert.ok(find("pullup").includes("Shyby"));
    assert.ok(find("pull-up").includes("Shyby"));
    assert.ok(find("rdl").includes("Rumunský mrtvý tah"));
    assert.ok(find("lat pulldown").includes("Stahování horní kladky"));
    assert.ok(find("squat").includes("Dřep s činkou"));
  });
  it("still finds by Czech (diacritics-insensitive)", () => {
    assert.ok(find("mrtvy tah").includes("Mrtvý tah"));
    assert.ok(find("tlak nad hlavu").includes("Tlak nad hlavu (OHP)"));
    assert.ok(find("hrudnik").includes("Bench press"));
  });
  it("translates words in custom exercises", () => {
    const custom = { name: "Tlak nad hlavu s gumou", primaryMuscle: "shoulders", equipment: "band", pattern: "vertical_push" };
    assert.ok(matchesExerciseQuery(custom, "overhead press band"));
  });
  it("English 'row' does not match 'narrow'", () => {
    assert.ok(!find("row").includes("Stahování horní kladky úzkým úchopem"));
  });
});

describe("English exercise names", () => {
  it("translates built-ins and custom variants", async () => {
    const { englishExerciseName: en } = await import("./exercise-name");
    assert.equal(en("Bulharský dřep"), "Bulgarian Split Squat");
    assert.equal(en("Zakopávání vsedě"), "Seated Leg Curl");
    assert.equal(en("Stahování horní kladky jednoručně"), "Single-Arm Lat Pulldown");
    assert.equal(en("Můj vlastní cvik"), "Můj vlastní cvik");
    for (const e of BUILTIN_EXERCISES) assert.notEqual(en(e.name), "", e.name);
  });
});
