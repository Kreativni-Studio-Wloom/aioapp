"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";
import { exerciseName, type ExerciseLang } from "@/lib/workout/exercise-name";

const Ctx = createContext<ExerciseLang>("cs");

export function ExerciseLangProvider({
  lang,
  children,
}: {
  lang: ExerciseLang;
  children: ReactNode;
}) {
  return <Ctx.Provider value={lang}>{children}</Ctx.Provider>;
}

/** Formatter for exercise names in the language picked in Settings. */
export function useExName() {
  const lang = useContext(Ctx);
  return useCallback((name: string) => exerciseName(name, lang), [lang]);
}

/** Exercise name as text, in the picked language. Usable from server components too. */
export function ExName({ name }: { name: string }) {
  return <>{useExName()(name)}</>;
}
