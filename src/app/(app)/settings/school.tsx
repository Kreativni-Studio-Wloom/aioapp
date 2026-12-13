import { CHANGE_KINDS, getStatus } from "@/lib/sis/service";
import { SchoolConnect, SchoolConnected } from "./school-client";

const QUIET = new Set(["lesson_new", "notice"]);

/** Settings → Škola: connect / status / notifications / disconnect for SIS. */
export async function SchoolSettings({ userId }: { userId: string }) {
  const s = await getStatus(userId);
  if (!s.connected) return <SchoolConnect encryption={s.encryption} />;
  const kinds = (Object.keys(CHANGE_KINDS) as (keyof typeof CHANGE_KINDS)[]).map((key) => ({ key, label: CHANGE_KINDS[key], on: s.notify[key] ?? !QUIET.has(key) }));
  return (
    <SchoolConnected
      encryption={s.encryption}
      info={{
        login: s.login ?? "",
        name: s.displayName ?? s.login ?? "",
        studyLabel: s.studyLabel ?? null,
        method: s.method ?? "auto",
        status: s.status ?? "new",
        lastError: s.lastError ?? null,
        sessionAlive: !!s.sessionAlive,
        lastOkAt: s.lastOkAt?.toISOString() ?? null,
        pausedUntil: s.pausedUntil?.toISOString() ?? null,
        hasToken: !!s.hasToken,
      }}
      kinds={kinds}
    />
  );
}
