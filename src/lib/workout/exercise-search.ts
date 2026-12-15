// Client-safe exercise search (no DB imports). Names stay Czech in the app, but every exercise is also
// findable by its usual English name: "deadlift" → Mrtvý tah, "press" / "overhead" → Tlak nad hlavu, …
import type { Equipment } from "@/db/schema";
import { EQUIPMENT_LABELS, MUSCLE_LABELS } from "./constants";

/** English names / gym slang for every built-in exercise (keyed by its exact Czech name). */
export const EXERCISE_EN: Record<string, string[]> = {
  // Chest – horizontal push
  "Bench press": ["barbell bench press", "flat bench", "chest press"],
  "Bench press s jednoručkami": ["dumbbell bench press", "db bench", "dumbbell press", "chest press"],
  "Šikmý bench press": ["incline bench press", "incline barbell press", "incline press"],
  "Šikmý tlak s jednoručkami": ["incline dumbbell press", "incline db press", "incline press"],
  "Bench press na multipressu": ["smith machine bench press", "smith bench"],
  "Tlak na hrudník na stroji": ["machine chest press", "chest press"],
  Kliky: ["push up", "pushups", "press up"],
  "Kliky na bradlech": ["dips", "chest dips", "parallel bar dips"],
  "Úzký bench press": ["close grip bench press", "cgbp", "narrow grip bench"],
  // Chest – isolation
  "Rozpažky s jednoručkami": ["dumbbell fly", "dumbbell flyes", "chest fly"],
  "Peck deck": ["pec deck", "machine fly", "chest fly"],
  "Křížení kladek": ["cable crossover", "cable fly", "chest fly"],
  // Shoulders – vertical push
  "Tlak nad hlavu (OHP)": ["overhead press", "ohp", "military press", "shoulder press", "standing press", "barbell press"],
  "Tlak s jednoručkami vsedě": ["seated dumbbell shoulder press", "dumbbell overhead press", "db shoulder press", "seated press"],
  "Arnoldův tlak": ["arnold press", "shoulder press"],
  "Tlak na ramena na stroji": ["machine shoulder press", "shoulder press", "overhead press machine"],
  "Landmine tlak": ["landmine press", "shoulder press"],
  // Shoulders – isolation
  "Upažování s jednoručkami": ["lateral raise", "side raise", "dumbbell lateral raise", "side delt"],
  "Upažování na kladce": ["cable lateral raise", "side raise", "side delt"],
  "Upažování na stroji": ["machine lateral raise", "side raise", "side delt"],
  "Předpažování s jednoručkami": ["front raise", "dumbbell front raise", "front delt"],
  "Zapažování v předklonu": ["rear delt fly", "bent over reverse fly", "rear delt raise", "reverse fly"],
  "Reverse peck deck": ["reverse pec deck", "rear delt fly", "reverse fly", "rear delt machine"],
  "Face pull": ["face pulls", "rear delt"],
  "Přitahování velké činky k bradě": ["upright row", "barbell upright row"],
  // Back – vertical pull
  Shyby: ["pull up", "pullups", "chin"],
  "Shyby podhmatem": ["chin up", "chinups", "underhand pull up"],
  "Shyby s asistencí": ["assisted pull up", "assisted chin up", "assisted pullup machine"],
  "Stahování horní kladky": ["lat pulldown", "pulldown", "lat pull down"],
  "Stahování horní kladky úzkým úchopem": ["close grip lat pulldown", "narrow grip pulldown", "v bar pulldown", "pulldown"],
  "Stahování na stroji": ["machine pulldown", "machine lat pulldown", "pulldown"],
  // Back – horizontal pull
  "Přítahy velké činky v předklonu": ["barbell row", "bent over row", "bb row"],
  "Přítah jednoručky v předklonu": ["dumbbell row", "one arm dumbbell row", "single arm row", "db row"],
  "Přítahy spodní kladky vsedě": ["seated cable row", "cable row", "low row"],
  "T-bar přítahy": ["t bar row", "tbar row", "row"],
  "Přítahy na stroji": ["machine row", "seated row", "row"],
  "Přítahy na hrudníkové opoře": ["chest supported row", "incline dumbbell row", "seal row", "row"],
  "Australské shyby": ["inverted row", "australian pull up", "body row"],
  "Pendlay row": ["barbell row", "pendlay"],
  // Back – isolation
  "Pullover na kladce": ["cable pullover", "straight arm pulldown", "lat prayer"],
  "Pullover s jednoručkou": ["dumbbell pullover", "pullover"],
  "Krčení ramen": ["shrug", "shrugs", "dumbbell shrug", "traps"],
  Hyperextenze: ["back extension", "hyperextension", "45 degree back extension", "lower back"],
  // Biceps
  "Bicepsový zdvih s velkou činkou": ["barbell curl", "bicep curl", "biceps curl"],
  "Bicepsový zdvih s EZ činkou": ["ez bar curl", "ez curl", "bicep curl", "biceps curl"],
  "Bicepsový zdvih s jednoručkami": ["dumbbell curl", "db curl", "bicep curl", "biceps curl"],
  Kladiva: ["hammer curl", "hammer curls", "bicep curl"],
  "Bicepsový zdvih na kladce": ["cable curl", "bicep curl", "biceps curl"],
  "Scottův zdvih": ["preacher curl", "machine preacher curl", "scott curl", "bicep curl"],
  "Zdvih na šikmé lavici": ["incline dumbbell curl", "incline curl", "bicep curl"],
  // Triceps
  "Francouzský tlak": ["skull crusher", "skullcrushers", "lying triceps extension", "french press", "tricep extension"],
  "Stahování kladky na triceps": ["triceps pushdown", "tricep pushdown", "cable pushdown", "bar pushdown"],
  "Stahování kladky lanem": ["rope pushdown", "tricep rope pushdown", "triceps pushdown"],
  "Tricepsové extenze nad hlavou": ["overhead triceps extension", "overhead cable extension", "tricep extension"],
  "Extenze s jednoručkou nad hlavou": ["overhead dumbbell extension", "dumbbell overhead triceps extension", "tricep extension"],
  "Tricepsové kliky na lavici": ["bench dips", "bench dip", "tricep dips"],
  // Quads – squat
  "Dřep s činkou": ["back squat", "barbell squat", "squat", "high bar squat", "low bar squat"],
  "Přední dřep": ["front squat", "squat"],
  "Goblet dřep": ["goblet squat", "squat"],
  "Hack dřep": ["hack squat", "squat machine"],
  "Leg press": ["leg press machine", "legpress"],
  "Dřep na multipressu": ["smith machine squat", "smith squat", "squat"],
  "Pendulum dřep": ["pendulum squat", "squat machine"],
  // Lunge
  "Bulharský dřep": ["bulgarian split squat", "rear foot elevated split squat", "bss", "split squat"],
  "Výpady s jednoručkami": ["dumbbell lunge", "lunges", "walking lunge"],
  "Výpady s velkou činkou": ["barbell lunge", "lunges"],
  "Výstupy na bednu": ["step up", "box step up", "step ups"],
  // Quads – isolation
  Předkopávání: ["leg extension", "leg extensions", "quad extension"],
  // Hinge
  "Mrtvý tah": ["deadlift", "conventional deadlift", "barbell deadlift", "dl"],
  "Rumunský mrtvý tah": ["romanian deadlift", "rdl", "deadlift"],
  "Rumunský mrtvý tah s jednoručkami": ["dumbbell romanian deadlift", "dumbbell rdl", "db rdl", "deadlift"],
  "Sumo mrtvý tah": ["sumo deadlift", "deadlift"],
  "Mrtvý tah s trap bar činkou": ["trap bar deadlift", "hex bar deadlift", "deadlift"],
  "Good morning": ["good mornings", "barbell good morning"],
  "Hip thrust": ["barbell hip thrust", "glute bridge"],
  "Hip thrust na stroji": ["machine hip thrust", "glute bridge machine"],
  "Kettlebell swing": ["kb swing", "swings"],
  // Hamstrings / glutes – isolation
  "Zakopávání vleže": ["lying leg curl", "leg curl", "hamstring curl"],
  "Zakopávání vsedě": ["seated leg curl", "leg curl", "hamstring curl"],
  "Nordic curl": ["nordic hamstring curl", "nordics", "leg curl"],
  "Unožování na stroji": ["hip abduction", "abductor machine", "abduction"],
  "Zanožování na kladce": ["cable kickback", "glute kickback", "cable hip extension"],
  // Calves
  "Výpony vestoje": ["standing calf raise", "calf raise"],
  "Výpony vsedě": ["seated calf raise", "calf raise"],
  "Výpony na leg pressu": ["leg press calf raise", "calf press", "calf raise"],
  // Core
  Plank: ["plank hold", "front plank"],
  "Zvedání nohou ve visu": ["hanging leg raise", "leg raise", "hanging knee raise"],
  "Kladkové zkracovačky": ["cable crunch", "kneeling cable crunch", "crunch"],
  "Ab wheel": ["ab wheel rollout", "ab roller", "rollout"],
  "Pallof press": ["pallof", "anti rotation press"],
  Zkracovačky: ["crunch", "crunches", "sit up"],
  // Forearms / carry
  "Farmářská chůze": ["farmers walk", "farmer carry", "farmers carry", "loaded carry"],
  "Zápěstní zdvihy": ["wrist curl", "wrist curls", "forearm curl"],
};

/**
 * Generic Czech → English words, so custom exercises ("Tlak na hrudník s gumou") match English queries too.
 * Keys are normalized (lowercase, no diacritics) word stems matched at word start.
 */
const WORD_EN: [string, string][] = [
  ["mrtvy tah", "deadlift"],
  ["tlak", "press"],
  ["bench", "press"],
  ["drep", "squat"],
  ["vypad", "lunge"],
  ["vystup", "step up"],
  ["shyb", "pull up chin up"],
  ["prita", "row"],
  ["stahovani", "pulldown pushdown"],
  ["zdvih", "curl raise"],
  ["kladiv", "hammer"],
  ["upazovani", "lateral raise"],
  ["predpazovani", "front raise"],
  ["zapazovani", "rear delt reverse fly"],
  ["rozpazk", "fly"],
  ["krizeni", "crossover fly"],
  ["kril", "fly"],
  ["predkopavani", "leg extension"],
  ["zakopavani", "leg curl"],
  ["extenz", "extension"],
  ["klik", "push up"],
  ["bradl", "dips"],
  ["vypon", "calf raise"],
  ["zkracovack", "crunch"],
  ["sklapovack", "sit up crunch"],
  ["krceni", "shrug"],
  ["unozovani", "abduction"],
  ["prinozovani", "adduction"],
  ["zanozovani", "kickback"],
  ["chuze", "walk carry"],
  ["nad hlavu", "overhead"],
  ["nad hlavou", "overhead"],
  ["sikm", "incline"],
  ["obracen", "decline"],
  ["uzk", "close grip narrow"],
  ["sirok", "wide grip"],
  ["podhmat", "underhand supinated"],
  ["nadhmat", "overhand pronated"],
  ["neutraln", "neutral grip"],
  ["predklon", "bent over"],
  ["vsede", "seated"],
  ["vestoje", "standing"],
  ["vleze", "lying"],
  ["jednoruc", "dumbbell db single arm"],
  ["velk", "barbell"],
  ["cink", "bar barbell"],
  ["kladk", "cable"],
  ["lanem", "rope"],
  ["stroj", "machine"],
  ["multipress", "smith"],
  ["gum", "band"],
  ["lavic", "bench"],
  ["hrudn", "chest"],
  ["ramen", "shoulder"],
  ["zad", "back"],
  ["noh", "leg"],
  ["hyzd", "glute"],
  ["lytk", "calf"],
  ["bric", "abs core"],
  ["predlokt", "forearm"],
  ["zapest", "wrist"],
  ["rumunsk", "romanian rdl"],
  ["bulharsk", "bulgarian split squat"],
  ["predni", "front"],
  ["zadni", "rear"],
  ["vis", "hanging"],
  ["asistenc", "assisted"],
];

const MUSCLE_EN_EXTRA: Record<string, string> = {
  chest: "chest pecs",
  back: "back lats",
  shoulders: "shoulders delts",
  biceps: "biceps arms",
  triceps: "triceps arms",
  quads: "quads quadriceps legs",
  hamstrings: "hamstrings hams legs",
  glutes: "glutes butt",
  calves: "calves",
  abs: "abs core",
  forearms: "forearms grip",
};

const EQUIPMENT_EN: Record<Equipment, string> = {
  barbell: "barbell bb",
  dumbbell: "dumbbell db",
  machine: "machine",
  cable: "cable",
  bodyweight: "bodyweight calisthenics",
  kettlebell: "kettlebell kb",
  band: "band resistance",
  smith: "smith machine",
  other: "other",
};

/** Lowercase, no diacritics, hyphens/punctuation → spaces. */
export const normalizeSearch = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

type Searchable = { name: string; primaryMuscle: string; equipment: Equipment | string; pattern?: string };

type Hay = { cz: string; en: string };
const cache = new Map<string, Hay>();

/** Everything an exercise can be found by: Czech name + labels (cz), English names + translated words (en). */
export function exerciseSearchText(e: Searchable): Hay {
  const key = `${e.name}|${e.primaryMuscle}|${e.equipment}|${e.pattern ?? ""}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const name = normalizeSearch(e.name);
  const cz = normalizeSearch(`${e.name} ${MUSCLE_LABELS[e.primaryMuscle] ?? ""} ${EQUIPMENT_LABELS[e.equipment as Equipment] ?? ""}`);
  const parts = [...(EXERCISE_EN[e.name] ?? [])];
  const padded = ` ${name} `;
  for (const [czWord, en] of WORD_EN) if (padded.includes(` ${czWord}`)) parts.push(en);
  parts.push(
    e.primaryMuscle,
    MUSCLE_EN_EXTRA[e.primaryMuscle] ?? "",
    String(e.equipment),
    EQUIPMENT_EN[e.equipment as Equipment] ?? "",
    (e.pattern ?? "").replace(/_/g, " "),
  );
  const words = normalizeSearch(parts.join(" ")).split(" ").filter(Boolean);
  // also glued word pairs, so "pullup", "pushup", "legpress" match "pull up", "push up", "leg press"
  const glued: string[] = [];
  for (let i = 0; i + 1 < words.length; i++) glued.push(words[i] + words[i + 1]);
  const out = { cz: ` ${cz} `, en: ` ${words.join(" ")} ${glued.join(" ")} ` };
  cache.set(key, out);
  return out;
}

/**
 * Every query word must match: anywhere in the Czech text (as before), or as a word prefix in the English
 * text (so "row" doesn't hit "narrow"). "press" finds Tlak nad hlavu, "deadlift" Mrtvý tah, etc.
 */
export function matchesExerciseQuery(e: Searchable, q: string): boolean {
  const terms = normalizeSearch(q).split(" ").filter(Boolean);
  if (!terms.length) return true;
  const hay = exerciseSearchText(e);
  return terms.every((t) => hay.cz.includes(t) || hay.en.includes(` ${t}`));
}
