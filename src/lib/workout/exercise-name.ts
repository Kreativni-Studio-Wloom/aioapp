// Client-safe: shows exercise names in English when the user picks it in Settings (cookie "exlang=en").
// Built-in exercises use the first English alias from EXERCISE_EN; custom ones like "Stahování horní kladky
// jednoručně" are translated when they are a built-in name plus known modifiers, otherwise stay Czech.
import { EXERCISE_EN } from "./exercise-search";

export const EXERCISE_LANG_COOKIE = "exlang";
export type ExerciseLang = "cs" | "en";
export const parseExerciseLang = (v: string | undefined): ExerciseLang =>
  v === "en" ? "en" : "cs";

const UPPER = new Set(["ez", "ohp", "rdl", "db", "bb", "kb"]);
const titleCase = (s: string) =>
  s
    .split(" ")
    .map((w) =>
      UPPER.has(w)
        ? w.toUpperCase()
        : w === "t"
          ? "T"
          : w.charAt(0).toUpperCase() + w.slice(1),
    )
    .join(" ")
    .replace(/\bT Bar\b/, "T-Bar")
    .replace(/\bPull Up\b/, "Pull-Up")
    .replace(/\bChin Up\b/, "Chin-Up")
    .replace(/\bPush Up\b/, "Push-Up")
    .replace(/\bStep Up\b/, "Step-Up")
    .replace(/\bClose Grip\b/, "Close-Grip")
    .replace(/\bChest Supported\b/, "Chest-Supported");

/** Nicer display names where the first search alias isn't how the exercise is usually written. */
const DISPLAY: Record<string, string> = {
  "Bench press": "Bench Press",
  "Tlak nad hlavu (OHP)": "Overhead Press (OHP)",
  "Leg press": "Leg Press",
  "Peck deck": "Pec Deck",
  "Reverse peck deck": "Reverse Pec Deck",
  "Face pull": "Face Pull",
  "Kliky na bradlech": "Dips",
  "Good morning": "Good Morning",
  "Hip thrust": "Hip Thrust",
  "Kettlebell swing": "Kettlebell Swing",
  "Nordic curl": "Nordic Curl",
  Plank: "Plank",
  "Ab wheel": "Ab Wheel Rollout",
  "Pallof press": "Pallof Press",
  "Pendlay row": "Pendlay Row",
  "Farmářská chůze": "Farmer's Walk",
  Zkracovačky: "Crunch",
  Hyperextenze: "Back Extension",
  "Krčení ramen": "Shrug",
};

/** Trailing Czech modifiers on custom variants → English prefix (or suffix for "(…)"-style notes). */
const MODIFIERS: [RegExp, string][] = [
  [/^jednoru[cč]n[eě]$/i, "Single-Arm"],
  [/^jednono[zž]n[eě]$/i, "Single-Leg"],
  [/^vsed[eě]$/i, "Seated"],
  [/^vestoje$/i, "Standing"],
  [/^vle[zž]e$/i, "Lying"],
  [/^na stroji$/i, "Machine"],
  [/^na kladce$/i, "Cable"],
  [/^s gumou$/i, "Band"],
  [/^s jednoru[cč]kami$/i, "Dumbbell"],
  [/^s jednoru[cč]kou$/i, "Dumbbell"],
  [/^s pauzou$/i, "Paused"],
  [/^na multipressu$/i, "Smith Machine"],
  [/^podhmatem$/i, "Underhand"],
  [/^nadhmatem$/i, "Overhand"],
  [/^[uú]zk[yý]m [uú]chopem$/i, "Close-Grip"],
  [/^[sš]irok[yý]m [uú]chopem$/i, "Wide-Grip"],
];

const builtin = (name: string) =>
  DISPLAY[name] ??
  (EXERCISE_EN[name]?.[0] ? titleCase(EXERCISE_EN[name][0]) : null);
const byLength = Object.keys(EXERCISE_EN).sort((a, b) => b.length - a.length);
const cache = new Map<string, string>();

export function englishExerciseName(name: string): string {
  const hit = cache.get(name);
  if (hit) return hit;
  let out = builtin(name);
  if (!out) {
    const base = byLength.find((b) => name.startsWith(b + " "));
    const rest = base ? name.slice(base.length + 1).trim() : "";
    const mod = rest && MODIFIERS.find(([re]) => re.test(rest));
    out = base && mod ? `${mod[1]} ${builtin(base)}` : name;
  }
  cache.set(name, out);
  return out;
}

export const exerciseName = (name: string, lang: ExerciseLang) =>
  lang === "en" ? englishExerciseName(name) : name;
