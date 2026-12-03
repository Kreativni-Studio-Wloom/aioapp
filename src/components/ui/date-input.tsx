"use client";

import { useState, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

const fmt = new Intl.DateTimeFormat("cs-CZ", { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });

/** "2026-12-03" → "3. 12. 2026" (empty / invalid → ""). */
function czDate(iso: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? fmt.format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))) : "";
}

/**
 * Native date inputs render differently on every platform (iOS ignores width, shows "3. pro 2026",
 * desktop shows "dd.mm.rrrr" masks…). We draw our own field with the Czech date and lay the real
 * <input type="date"> invisibly on top, so tapping it still opens the native picker and forms still
 * submit YYYY-MM-DD.
 */
export function DateInput({
  className,
  value,
  defaultValue,
  onChange,
  placeholder = "Vybrat datum",
  ...props
}: Omit<ComponentProps<"input">, "type">) {
  const controlled = value !== undefined;
  const [inner, setInner] = useState(defaultValue != null ? String(defaultValue) : "");
  const current = controlled ? String(value ?? "") : inner;
  const label = czDate(current);

  return (
    <div className="relative min-w-0">
      <input
        {...props}
        type="date"
        {...(controlled ? { value } : { defaultValue })}
        onChange={(e) => {
          if (!controlled) setInner(e.target.value);
          onChange?.(e);
        }}
        onClick={(e) => {
          // desktop browsers only open the picker from the (hidden) calendar icon otherwise
          try {
            e.currentTarget.showPicker?.();
          } catch {}
        }}
        // 16px font keeps iOS from zooming on focus; it's invisible anyway
        className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 text-base"
      />
      <div
        aria-hidden
        className={cn(
          "flex h-11 w-full items-center justify-between gap-2 rounded-xl border border-line bg-bg-elev px-3.5 text-fg transition-colors md:h-10",
          "peer-focus-visible:border-fg/40 peer-disabled:opacity-50",
          className,
        )}
      >
        <span className={cn("num truncate", !label && "text-subtle")}>{label || placeholder}</span>
        <svg className="shrink-0 text-muted" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
          <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
          <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
        </svg>
      </div>
    </div>
  );
}
