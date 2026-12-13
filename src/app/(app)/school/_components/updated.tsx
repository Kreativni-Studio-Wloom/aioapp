import { RefreshButton } from "./client";
import { agoText, czDate } from "../_lib/fmt";
import type { RefreshSection } from "@/lib/sis/service";

/** "aktualizováno před 3 min" + optional error line + refresh button. Pure, usable from server and client components. */
export function Updated({ at, error, section, className }: { at: Date | string | null | undefined; error?: string | null; section?: RefreshSection | RefreshSection[]; className?: string }) {
  return (
    <div className={className ?? "mb-4"}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-subtle" suppressHydrationWarning>
          {at ? `aktualizováno ${agoText(at)}` : "zatím nenačteno"}
        </span>
        {section && <RefreshButton section={section} />}
      </div>
      {error && (
        <div className="mt-1 text-xs text-fg-soft">
          SIS změnil stránku nebo teď neodpovídá{at ? ` – zobrazuji data z ${czDate(at, { weekday: false })}` : ""}.
          <span className="text-subtle"> ({error.slice(0, 120)})</span>
        </div>
      )}
    </div>
  );
}
