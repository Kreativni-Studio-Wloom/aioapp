"use client";

import { useState, useTransition } from "react";
import { motion } from "motion/react";
import { ChevronDown, ChevronUp, Eye, EyeOff, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui";
import { Segmented, Sheet } from "@/components/ui/client";
import { cn } from "@/lib/utils";
import { DEFAULT_DASHBOARD, QUICK, SIZES, WIDGETS, type DashboardConfig, type QuickId, type WidgetSize } from "@/lib/dashboard";
import { resetDashboard, saveDashboard } from "./dashboard-actions";

export function DashboardEditor({ config }: { config: DashboardConfig }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(config);
  const [pending, start] = useTransition();

  const openEditor = () => {
    setDraft(config);
    setOpen(true);
  };

  const move = (i: number, dir: -1 | 1) =>
    setDraft((d) => {
      const j = i + dir;
      if (j < 0 || j >= d.widgets.length) return d;
      const widgets = [...d.widgets];
      [widgets[i], widgets[j]] = [widgets[j], widgets[i]];
      return { ...d, widgets };
    });
  const patch = (i: number, p: Partial<DashboardConfig["widgets"][number]>) =>
    setDraft((d) => ({ ...d, widgets: d.widgets.map((w, k) => (k === i ? { ...w, ...p } : w)) }));
  const toggleQuick = (q: QuickId) =>
    setDraft((d) => ({
      ...d,
      // keep the canonical order so chips don't jump around
      quick: (Object.keys(QUICK) as QuickId[]).filter((k) => (k === q ? !d.quick.includes(q) : d.quick.includes(k))),
    }));

  const save = () =>
    start(async () => {
      await saveDashboard(draft);
      setOpen(false);
    });
  const reset = () =>
    start(async () => {
      await resetDashboard();
      setDraft(DEFAULT_DASHBOARD);
      setOpen(false);
    });

  return (
    <>
      <button
        onClick={openEditor}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-card hover:text-fg active:scale-95"
        aria-label="Upravit hlavní stránku"
      >
        <SlidersHorizontal className="h-[18px] w-[18px]" strokeWidth={1.75} />
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} title="Hlavní stránka">
        <div className="space-y-6">
          <section>
            <div className="mb-2 text-xs font-medium uppercase tracking-wider text-muted">Rychlé akce</div>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(QUICK) as QuickId[]).map((q) => {
                const on = draft.quick.includes(q);
                return (
                  <button
                    key={q}
                    onClick={() => toggleQuick(q)}
                    className={cn(
                      "rounded-full border px-3.5 py-2 text-sm font-medium transition-colors active:scale-[0.97]",
                      on ? "border-fg bg-fg text-inverse" : "border-line-strong text-muted hover:text-fg",
                    )}
                  >
                    {QUICK[q]}
                  </button>
                );
              })}
            </div>
          </section>

          <section>
            <div className="mb-2 text-xs font-medium uppercase tracking-wider text-muted">Karty · pořadí, velikost, zobrazení</div>
            <div className="space-y-2">
              {draft.widgets.map((w, i) => (
                <motion.div
                  layout
                  key={w.id}
                  transition={{ type: "spring", damping: 30, stiffness: 400 }}
                  className={cn("flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-2xl bg-card p-2 pl-3 sm:flex-nowrap", !w.visible && "opacity-55")}
                >
                  <button
                    onClick={() => patch(i, { visible: !w.visible })}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fg-soft hover:bg-card-hover"
                    aria-label={w.visible ? "Skrýt" : "Zobrazit"}
                  >
                    {w.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                  </button>
                  <div className="min-w-0 flex-1 truncate text-sm font-medium">{WIDGETS[w.id]}</div>
                  <Segmented
                    layoutId={`dash-size-${w.id}`}
                    value={w.size}
                    onChange={(size: WidgetSize) => patch(i, { size })}
                    options={(Object.keys(SIZES) as WidgetSize[]).map((s) => ({ value: s, label: SIZES[s] }))}
                    className="order-last w-full [&_button]:px-2 [&_button]:text-xs sm:order-none sm:w-auto sm:shrink-0"
                  />
                  <div className="flex shrink-0 flex-col">
                    <button onClick={() => move(i, -1)} disabled={i === 0} className="rounded-md p-1 text-muted hover:text-fg disabled:opacity-25" aria-label="Posunout nahoru">
                      <ChevronUp className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => move(i, 1)}
                      disabled={i === draft.widgets.length - 1}
                      className="rounded-md p-1 text-muted hover:text-fg disabled:opacity-25"
                      aria-label="Posunout dolů"
                    >
                      <ChevronDown className="h-4 w-4" />
                    </button>
                  </div>
                </motion.div>
              ))}
            </div>
            <p className="mt-2 text-xs text-subtle">Malé karty jsou na mobilu dvě vedle sebe a ukazují jen hlavní číslo.</p>
          </section>

          <div className="flex gap-2">
            <Button variant="ghost" onClick={reset} disabled={pending}>
              Výchozí
            </Button>
            <Button className="flex-1" onClick={save} disabled={pending}>
              {pending ? "Ukládám…" : "Uložit"}
            </Button>
          </div>
        </div>
      </Sheet>
    </>
  );
}
