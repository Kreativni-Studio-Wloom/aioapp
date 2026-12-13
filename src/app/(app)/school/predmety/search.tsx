"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui";
import { Spinner } from "@/components/ui/client";
import { searchCatalog } from "../actions";

type Hit = { code: string; title: string; faculty: string | null; semester: string | null };

export function CatalogSearch() {
  const [q, setQ] = useState("");
  const [full, setFull] = useState(false);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);

  function schedule(nextQ: string, nextFull: boolean) {
    if (timer.current) clearTimeout(timer.current);
    if (nextQ.trim().length < 2) {
      seq.current++;
      setHits(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    timer.current = setTimeout(async () => {
      const id = ++seq.current;
      const r = await searchCatalog(nextQ, nextFull);
      if (id !== seq.current) return;
      setLoading(false);
      setError(r.ok ? null : r.error);
      setHits(r.hits as Hit[]);
    }, 350);
  }

  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <Input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            schedule(e.target.value, full);
          }}
          placeholder="Hledat v katalogu předmětů (název nebo kód)"
          className="pl-10"
          aria-label="Hledat v katalogu předmětů"
        />
        {loading && <Spinner className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted" />}
      </div>
      <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-muted">
        <input
          type="checkbox"
          checked={full}
          onChange={(e) => {
            setFull(e.target.checked);
            schedule(q, e.target.checked);
          }}
          className="h-4 w-4 accent-[var(--fg)]"
        />
        hledat i v anotaci a sylabu
      </label>
      {error && <div className="mt-2 text-sm text-fg-soft">{error}</div>}
      {hits && !loading && (
        <div className="mt-2">
          {hits.length ? (
            hits.map((h) => (
              <Link key={h.code} href={`/school/predmety/${h.code}`} className="flex min-h-12 items-center justify-between gap-3 border-b border-line py-3 last:border-0 hover:bg-card/50">
                <div className="min-w-0">
                  <div className="leading-snug">{h.title}</div>
                  <div className="text-xs text-subtle">{[h.code, h.faculty, h.semester].filter(Boolean).join(" · ")}</div>
                </div>
              </Link>
            ))
          ) : (
            <div className="py-4 text-sm text-muted">Nic jsem nenašel.</div>
          )}
        </div>
      )}
    </div>
  );
}
