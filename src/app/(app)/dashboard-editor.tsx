"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { Reorder, useDragControls } from "motion/react";
import { ArrowLeft, Check, ChevronRight, Copy, Eye, EyeOff, GripVertical, Plus, SlidersHorizontal, Trash2, X } from "lucide-react";
import { Button, Input } from "@/components/ui";
import { Segmented, Sheet } from "@/components/ui/client";
import { cn } from "@/lib/utils";
import {
  DEFAULT_DASHBOARD,
  MAX_WIDGETS,
  QUICK,
  SIZES,
  WIDGET_TYPES,
  newKey,
  newWidget,
  widgetDef,
  widgetNeeds,
  type DashboardConfig,
  type DashboardWidget,
  type DataNeed,
  type OptionDef,
  type OptValue,
  type QuickId,
  type WidgetSize,
} from "@/lib/dashboard";
import { loadPreviewData, resetDashboard, saveDashboard } from "./dashboard-actions";
import { SPAN, WIDGET_ICON, WidgetCard, widgetTitle, type DashData } from "./dashboard-widgets";

type View = { kind: "list" } | { kind: "widget"; key: string } | { kind: "add" };

const FIELD: Record<DataNeed, keyof Omit<DashData, "loaded">> = {
  workout: "w",
  nutrition: "n",
  income: "i",
  incomeMonths: "months",
  portfolio: "p",
  netWorthHistory: "nw",
  goals: "goals",
  school: "school",
};

function mergeData(base: DashData, extra: DashData | null): DashData {
  if (!extra) return base;
  const out = { ...base, loaded: [...new Set([...base.loaded, ...extra.loaded])] } as DashData;
  for (const n of extra.loaded) if (!base.loaded.includes(n)) (out as Record<string, unknown>)[FIELD[n]] = extra[FIELD[n]];
  return out;
}

/* ───────────── small controls ───────────── */

function Label({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <div className="text-xs font-medium uppercase tracking-wider text-muted">{children}</div>
      {action}
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-center justify-between gap-3 py-2 text-left text-sm">
      <span>{label}</span>
      <span className={cn("relative h-6 w-10 shrink-0 rounded-full transition-colors", on ? "bg-fg" : "bg-line-strong")}>
        <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-bg transition-[left] duration-200", on ? "left-[18px]" : "left-0.5")} />
      </span>
    </button>
  );
}

function Chips({ value, choices, onChange }: { value: string; choices: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {choices.map((c) => (
        <button
          key={c.value}
          type="button"
          onClick={() => onChange(c.value)}
          className={cn(
            "rounded-full border px-3 py-1.5 text-sm transition-colors active:scale-[0.97]",
            value === c.value ? "border-fg bg-fg font-medium text-inverse" : "border-line-strong text-muted hover:text-fg",
          )}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

/** Reorderable row with a drag handle (the rest of the row stays tappable / scrollable). */
function DragRow<T>({ value, children, className }: { value: T; children: ReactNode; className?: string }) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={value}
      dragListener={false}
      dragControls={controls}
      className={cn("flex select-none items-center gap-1 rounded-2xl bg-card", className)}
      whileDrag={{ scale: 1.02, boxShadow: "0 8px 24px rgba(0,0,0,.25)", zIndex: 10 }}
    >
      <div
        onPointerDown={(e) => controls.start(e)}
        className="flex h-11 w-9 shrink-0 cursor-grab touch-none items-center justify-center text-subtle active:cursor-grabbing"
        aria-label="Přetáhnout"
      >
        <GripVertical className="h-4 w-4" />
      </div>
      {children}
    </Reorder.Item>
  );
}

/** Pick-and-order list: the checked items (draggable, in order) then the unchecked ones (tap to add). */
function OrderedPicker({ value, items, min = 0, onChange }: { value: string[]; items: { value: string; label: string }[]; min?: number; onChange: (v: string[]) => void }) {
  const label = (v: string) => items.find((i) => i.value === v)?.label ?? v;
  const off = items.filter((i) => !value.includes(i.value));
  return (
    <div className="space-y-1.5">
      <Reorder.Group axis="y" values={value} onReorder={onChange} className="space-y-1.5">
        {value.map((v) => (
          <DragRow key={v} value={v}>
            <div className="min-w-0 flex-1 truncate py-2.5 text-sm font-medium">{label(v)}</div>
            <button
              type="button"
              disabled={value.length <= min}
              onClick={() => onChange(value.filter((x) => x !== v))}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fg hover:bg-card-hover disabled:opacity-30"
              aria-label="Vypnout"
            >
              <Check className="h-4 w-4" />
            </button>
          </DragRow>
        ))}
      </Reorder.Group>
      {off.map((i) => (
        <button
          key={i.value}
          type="button"
          onClick={() => onChange([...value, i.value])}
          className="flex w-full items-center gap-1 rounded-2xl border border-dashed border-line-strong text-left text-muted transition-colors hover:text-fg"
        >
          <span className="flex h-11 w-9 shrink-0 items-center justify-center">
            <Plus className="h-4 w-4" />
          </span>
          <span className="flex-1 truncate py-2.5 text-sm">{i.label}</span>
        </button>
      ))}
    </div>
  );
}

function OptionControl({ def, value, onChange }: { def: OptionDef; value: OptValue; onChange: (v: OptValue) => void }) {
  switch (def.kind) {
    case "toggle":
      return <Switch on={value === true} onChange={onChange} label={def.label} />;
    case "choice":
      return (
        <div>
          <Label>{def.label}</Label>
          <Chips value={String(value)} choices={def.choices} onChange={onChange} />
        </div>
      );
    case "text":
      return (
        <div>
          <Label>{def.label}</Label>
          <Input value={String(value)} maxLength={def.max} placeholder={def.placeholder} onChange={(e) => onChange(e.target.value)} />
        </div>
      );
    case "list":
      return (
        <div>
          <Label>{def.label}</Label>
          <OrderedPicker value={value as string[]} items={def.items} min={def.min} onChange={onChange} />
          {def.hint && <p className="mt-2 text-xs text-subtle">{def.hint}</p>}
        </div>
      );
  }
}

/* ───────────── widget settings ───────────── */

function WidgetSettings({
  w,
  data,
  onChange,
  onRemove,
  onDuplicate,
  canDuplicate,
}: {
  w: DashboardWidget;
  data: DashData;
  onChange: (w: DashboardWidget) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  canDuplicate: boolean;
}) {
  const def = widgetDef(w.type);
  const blocks = Array.isArray(w.opts.blocks) ? (w.opts.blocks as string[]) : [];
  const options = def.options.filter((o) => (!o.sizes || o.sizes.includes(w.size)) && (!o.when || blocks.includes(o.when)));
  // toggles read best grouped together, after the bigger controls
  const toggles = options.filter((o) => o.kind === "toggle");
  const rest = options.filter((o) => o.kind !== "toggle");
  const setOpt = (id: string, v: OptValue) => onChange({ ...w, opts: { ...w.opts, [id]: v } });

  return (
    <div className="space-y-6">
      {/* stays in view while scrolling through the options, so every change is visible right away */}
      <div className="sticky -top-2 z-10 -mx-5 bg-bg-elev px-4 pb-1 pt-2">
        <div className="no-scrollbar max-h-[34dvh] overflow-y-auto rounded-3xl border border-line bg-bg p-3">
        <div className="grid grid-cols-2 gap-3">
          <div className={cn(SPAN[w.size], "md:col-span-2", w.size === "s" && "md:col-span-1")}>
            <WidgetCard w={w} d={data} preview />
          </div>
        </div>
        </div>
      </div>

      <section className="space-y-4">
        <div>
          <Label>Velikost</Label>
          <Segmented
            layoutId={`dash-size-${w.key}`}
            value={w.size}
            onChange={(size: WidgetSize) => onChange({ ...w, size })}
            options={(Object.keys(SIZES) as WidgetSize[]).map((s) => ({ value: s, label: SIZES[s] }))}
            className="w-full"
          />
        </div>
        <div>
          <Label>Název</Label>
          <Input value={w.title} maxLength={40} placeholder={def.label} onChange={(e) => onChange({ ...w, title: e.target.value })} />
        </div>
      </section>

      {rest.map((o) => (
        <OptionControl key={o.id} def={o} value={w.opts[o.id]} onChange={(v) => setOpt(o.id, v)} />
      ))}

      <section className="divide-y divide-line rounded-2xl bg-card px-4">
        <Switch on={w.showHeader} onChange={(showHeader) => onChange({ ...w, showHeader })} label="Hlavička s názvem" />
        {toggles.map((o) => (
          <Switch key={o.id} on={w.opts[o.id] === true} onChange={(v) => setOpt(o.id, v)} label={o.label} />
        ))}
      </section>

      <div className="grid grid-cols-3 gap-2">
        <Button variant="ghost" onClick={() => onChange({ ...w, visible: !w.visible })}>
          {w.visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />} {w.visible ? "Skrýt" : "Zobrazit"}
        </Button>
        <Button variant="ghost" onClick={onDuplicate} disabled={!canDuplicate}>
          <Copy className="h-4 w-4" /> Kopie
        </Button>
        <Button variant="ghost" onClick={onRemove} className="text-neg">
          <Trash2 className="h-4 w-4" /> Odebrat
        </Button>
      </div>
    </div>
  );
}

/* ───────────── editor ───────────── */

export function DashboardEditor({ config, data }: { config: DashboardConfig; data: DashData }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(config);
  const [view, setView] = useState<View>({ kind: "list" });
  const [extra, setExtra] = useState<DashData | null>(null);
  const [pending, start] = useTransition();
  const merged = useMemo(() => mergeData(data, extra), [data, extra]);
  const topRef = useRef<HTMLDivElement>(null);
  // each view starts at the top of the sheet
  useEffect(() => {
    const scroller = topRef.current?.parentElement;
    if (scroller) scroller.scrollTop = 0;
  }, [view]);

  const editing = view.kind === "widget" ? draft.widgets.find((w) => w.key === view.key) : undefined;

  // fetch data for the previewed card when the page didn't load it (card hidden, new, or a new block switched on)
  const missing = editing ? widgetNeeds(editing).filter((n) => !merged.loaded.includes(n)) : [];
  const missingKey = missing.join(",");
  useEffect(() => {
    if (!missingKey) return;
    let live = true;
    loadPreviewData(missingKey.split(",") as DataNeed[]).then((d) => live && setExtra((prev) => mergeData(prev ?? { ...d, loaded: [] }, d)));
    return () => {
      live = false;
    };
  }, [missingKey]);

  const openEditor = () => {
    setDraft(config);
    setView({ kind: "list" });
    setOpen(true);
  };

  const setWidgets = (fn: (ws: DashboardWidget[]) => DashboardWidget[]) => setDraft((d) => ({ ...d, widgets: fn(d.widgets) }));
  const patchWidget = (w: DashboardWidget) => setWidgets((ws) => ws.map((x) => (x.key === w.key ? w : x)));
  const full = draft.widgets.length >= MAX_WIDGETS;

  const addWidget = (type: DashboardWidget["type"]) => {
    const w = newWidget(type);
    setWidgets((ws) => [...ws, w]);
    setView({ kind: "widget", key: w.key });
  };
  const duplicate = (w: DashboardWidget) => {
    const copy = { ...structuredClone(w), key: newKey(w.type), title: w.title ? `${w.title} (kopie)` : "" };
    setWidgets((ws) => {
      const i = ws.findIndex((x) => x.key === w.key);
      return [...ws.slice(0, i + 1), copy, ...ws.slice(i + 1)];
    });
    setView({ kind: "widget", key: copy.key });
  };

  const quickOff = (Object.keys(QUICK) as QuickId[]).filter((q) => !draft.quick.includes(q));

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

  const title =
    view.kind === "list" ? (
      "Hlavní stránka"
    ) : (
      <button onClick={() => setView({ kind: "list" })} className="-ml-1 flex items-center gap-2 rounded-lg pr-2 hover:text-fg-soft">
        <ArrowLeft className="h-5 w-5" />
        {view.kind === "add" ? "Přidat kartu" : editing ? widgetTitle(editing) : ""}
      </button>
    );

  return (
    <>
      <button
        onClick={openEditor}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-card hover:text-fg active:scale-95"
        aria-label="Upravit hlavní stránku"
      >
        <SlidersHorizontal className="h-[18px] w-[18px]" strokeWidth={1.75} />
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} title={title}>
        <div ref={topRef} />
        {view.kind === "add" && (
          <div className="space-y-2">
            {WIDGET_TYPES.map((t) => {
              const Icon = WIDGET_ICON[t];
              const def = widgetDef(t);
              const count = draft.widgets.filter((w) => w.type === t).length;
              return (
                <button
                  key={t}
                  onClick={() => addWidget(t)}
                  className="flex w-full items-center gap-3 rounded-2xl bg-card p-3 text-left transition-colors hover:bg-card-hover active:scale-[0.99]"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bg">
                    <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{def.label}</span>
                    <span className="block truncate text-xs text-muted">{def.description}</span>
                  </span>
                  {count > 0 && <span className="shrink-0 text-xs text-subtle">{count}× na stránce</span>}
                  <Plus className="h-4 w-4 shrink-0 text-muted" />
                </button>
              );
            })}
            <p className="pt-1 text-xs text-subtle">Stejnou kartu můžeš mít víckrát – každou nastavenou jinak.</p>
          </div>
        )}

        {view.kind === "widget" && editing && (
          <WidgetSettings
            w={editing}
            data={merged}
            onChange={patchWidget}
            canDuplicate={!full}
            onDuplicate={() => duplicate(editing)}
            onRemove={() => {
              setWidgets((ws) => ws.filter((x) => x.key !== editing.key));
              setView({ kind: "list" });
            }}
          />
        )}

        {view.kind === "list" && (
          <div className="space-y-7">
            <section>
              <Label>Karty · přetáhni pro změnu pořadí</Label>
              <Reorder.Group axis="y" values={draft.widgets} onReorder={(widgets) => setDraft((d) => ({ ...d, widgets }))} className="space-y-2">
                {draft.widgets.map((w) => {
                  const Icon = WIDGET_ICON[w.type];
                  return (
                    <DragRow key={w.key} value={w} className={cn(!w.visible && "opacity-55")}>
                      <button onClick={() => setView({ kind: "widget", key: w.key })} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left">
                        <Icon className="h-4 w-4 shrink-0 text-muted" strokeWidth={1.75} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{widgetTitle(w)}</span>
                          <span className="block truncate text-xs text-muted">
                            {SIZES[w.size]}
                            {w.title.trim() && ` · ${widgetDef(w.type).label}`}
                            {!w.visible && " · skrytá"}
                          </span>
                        </span>
                      </button>
                      <button
                        onClick={() => patchWidget({ ...w, visible: !w.visible })}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fg-soft hover:bg-card-hover"
                        aria-label={w.visible ? "Skrýt" : "Zobrazit"}
                      >
                        {w.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                      </button>
                      <button
                        onClick={() => setView({ kind: "widget", key: w.key })}
                        className="mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-card-hover hover:text-fg"
                        aria-label="Nastavit"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </DragRow>
                  );
                })}
              </Reorder.Group>
              <button
                onClick={() => setView({ kind: "add" })}
                disabled={full}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-line-strong py-3 text-sm font-medium text-muted transition-colors hover:text-fg disabled:opacity-40"
              >
                <Plus className="h-4 w-4" /> Přidat kartu
              </button>
              <p className="mt-2 text-xs text-subtle">Klepni na kartu a nastav si, co přesně a jak ukazuje.</p>
            </section>

            <section>
              <Label>Rychlé akce</Label>
              {draft.quick.length > 0 && (
                <Reorder.Group axis="y" values={draft.quick} onReorder={(quick) => setDraft((d) => ({ ...d, quick }))} className="mb-2 space-y-1.5">
                  {draft.quick.map((q) => (
                    <DragRow key={q} value={q}>
                      <span className="flex-1 truncate py-2.5 text-sm font-medium">{QUICK[q]}</span>
                      <button
                        onClick={() => setDraft((d) => ({ ...d, quick: d.quick.filter((x) => x !== q) }))}
                        className="mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-card-hover hover:text-fg"
                        aria-label="Odebrat"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </DragRow>
                  ))}
                </Reorder.Group>
              )}
              {quickOff.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {quickOff.map((q) => (
                    <button
                      key={q}
                      onClick={() => setDraft((d) => ({ ...d, quick: [...d.quick, q] }))}
                      className="flex items-center gap-1 rounded-full border border-dashed border-line-strong px-3 py-1.5 text-sm text-muted transition-colors hover:text-fg"
                    >
                      <Plus className="h-3.5 w-3.5" /> {QUICK[q]}
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section>
              <Label>Záhlaví</Label>
              <div className="divide-y divide-line rounded-2xl bg-card px-4">
                <Switch on={draft.page.date} onChange={(date) => setDraft((d) => ({ ...d, page: { ...d.page, date } }))} label="Datum" />
                <Switch on={draft.page.greeting} onChange={(greeting) => setDraft((d) => ({ ...d, page: { ...d.page, greeting } }))} label="Pozdrav" />
                {draft.page.greeting && <Switch on={draft.page.name} onChange={(name) => setDraft((d) => ({ ...d, page: { ...d.page, name } }))} label="Jméno v pozdravu" />}
              </div>
            </section>
          </div>
        )}

        <div
          // reaches over the sheet's bottom padding so nothing scrolls visibly beneath the buttons
          style={{ bottom: "calc(-1 * (env(safe-area-inset-bottom) + 1.25rem))", marginBottom: "calc(-1 * (env(safe-area-inset-bottom) + 1.25rem))" }}
          className="sticky -mx-5 mt-6 flex gap-2 border-t border-line bg-bg-elev px-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-3"
        >
          {view.kind === "list" ? (
            <Button variant="ghost" onClick={reset} disabled={pending}>
              Výchozí
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => setView({ kind: "list" })}>
              Hotovo
            </Button>
          )}
          <Button className="flex-1" onClick={save} disabled={pending}>
            {pending ? "Ukládám…" : "Uložit"}
          </Button>
        </div>
      </Sheet>
    </>
  );
}
