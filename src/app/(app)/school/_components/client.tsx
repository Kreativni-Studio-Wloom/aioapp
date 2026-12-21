"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { Spinner } from "@/components/ui/client";
import { cn } from "@/lib/utils";
import type { RefreshSection } from "@/lib/sis/service";
import { markSchoolChangesRead, pauseSis, refreshSchool } from "../actions";

/** Manual refresh of one or more sections; shows the server's message briefly. */
export function RefreshButton({ section, className }: { section: RefreshSection | RefreshSection[]; className?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (!msg) return;
    const id = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(id);
  }, [msg]);
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      {msg && <span className={cn("text-xs", msg.ok ? "text-muted" : "text-fg-soft")}>{msg.text}</span>}
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            let last: { ok: boolean; message: string } = { ok: true, message: "Aktualizováno." };
            for (const s of Array.isArray(section) ? section : [section]) {
              const result = await refreshSchool(s);
              if (last.ok) last = result;
            }
            setMsg({ ok: last.ok, text: last.message });
            router.refresh();
          })
        }
        className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm text-muted transition-colors hover:bg-card hover:text-fg disabled:opacity-60"
        aria-label="Obnovit ze SISu"
      >
        {pending ? <Spinner /> : <RefreshCw className="h-4 w-4" />}
        <span className="hidden sm:inline">Obnovit</span>
      </button>
    </span>
  );
}

/** "Dokončit v SISu" row (plan §7B). Opening SIS pauses session sync for 60 min so the browser login isn't kicked out. */
export function SisRow({ title, href, hint = "Tohle zatím uděláš v SISu.", external = false, className }: { title: ReactNode; href: string; hint?: ReactNode; external?: boolean; className?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => {
        if (!external) void pauseSis(60).catch(() => {});
      }}
      className={cn("flex min-h-12 items-center justify-between gap-3 border-b border-line py-3 last:border-0 hover:bg-card/50", className)}
    >
      <div className="min-w-0">
        <div className="text-[15px]">{title}</div>
        {hint && <div className="text-sm text-muted">{hint}</div>}
      </div>
      <span className="flex shrink-0 items-center gap-0.5 text-xs text-muted">
        {external ? "" : "SIS"}
        <ArrowUpRight className="h-4 w-4" />
      </span>
    </a>
  );
}

export function MarkReadButton({ ids }: { ids: string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await markSchoolChangesRead(ids);
          router.refresh();
        })
      }
      className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm text-muted hover:bg-card hover:text-fg disabled:opacity-60"
    >
      {pending && <Spinner />} Označit jako přečtené
    </button>
  );
}
