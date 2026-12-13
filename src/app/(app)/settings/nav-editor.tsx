"use client";

import { ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { setNavConfig, useNavConfig } from "@/components/app-shell";
import { DEFAULT_NAV, MAX_BOTTOM, MIN_BOTTOM, NAV_ACTIONS, NAV_ROUTES, normalizeNav, type NavConfig, type RouteId, type TopId } from "@/lib/nav-config";

type Place = "bottom" | "top" | "off";
const ALL: TopId[] = [...(Object.keys(NAV_ROUTES) as RouteId[]), "search", "privacy"];
const isRoute = (id: TopId): id is RouteId => id !== "search" && id !== "privacy";
const meta = (id: TopId) => (isRoute(id) ? NAV_ROUTES[id] : NAV_ACTIONS[id]);

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", on ? "bg-fg" : "bg-card-hover")}
    >
      <span className={cn("absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-bg shadow transition-transform", on && "translate-x-5")} />
    </button>
  );
}

function IconBtn({ onClick, disabled, label, children }: { onClick: () => void; disabled?: boolean; label: string; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-card-hover hover:text-fg disabled:opacity-25 disabled:hover:bg-transparent">
      {children}
    </button>
  );
}

export function NavEditor({ initial }: { initial: NavConfig }) {
  const nav = useNavConfig(initial);
  const save = (c: NavConfig) => setNavConfig(normalizeNav(c));

  const placeOf = (id: TopId): Place => (isRoute(id) && nav.bottom.includes(id) ? "bottom" : nav.top.includes(id) ? "top" : "off");

  const move = (id: TopId, to: Place) => {
    const bottom = nav.bottom.filter((x) => x !== id);
    const top = nav.top.filter((x) => x !== id);
    if (to === "bottom" && isRoute(id)) bottom.push(id);
    if (to === "top") top.push(id);
    save({ ...nav, bottom, top });
  };

  const shift = (list: "bottom" | "top", id: TopId, dir: -1 | 1) => {
    const arr = [...nav[list]] as TopId[];
    const i = arr.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    save({ ...nav, [list]: arr });
  };

  const hidden = ALL.filter((id) => placeOf(id) === "off");

  const row = (id: TopId, list: "bottom" | "top" | null, idx = 0, len = 0) => {
    const m = meta(id);
    const place = placeOf(id);
    const options: { value: Place; label: string; disabled: boolean }[] = [
      { value: "bottom", label: "Dole", disabled: !isRoute(id) || (place !== "bottom" && nav.bottom.length >= MAX_BOTTOM) },
      { value: "top", label: "Nahoře", disabled: place === "bottom" && nav.bottom.length <= MIN_BOTTOM },
      { value: "off", label: "Skrýt", disabled: id === "settings" || (place === "bottom" && nav.bottom.length <= MIN_BOTTOM) },
    ];
    return (
      <li key={id} className="flex items-center gap-2 py-1.5">
        <m.icon className="h-5 w-5 shrink-0 text-fg-soft" strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{m.label}</span>
        {list && (
          <div className="flex">
            <IconBtn label="Posunout výš" disabled={idx === 0} onClick={() => shift(list, id, -1)}>
              <ChevronUp className="h-4 w-4" />
            </IconBtn>
            <IconBtn label="Posunout níž" disabled={idx === len - 1} onClick={() => shift(list, id, 1)}>
              <ChevronDown className="h-4 w-4" />
            </IconBtn>
          </div>
        )}
        <div className="inline-flex shrink-0 rounded-lg bg-bg-elev p-0.5">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              disabled={o.disabled && o.value !== place}
              onClick={() => o.value !== place && move(id, o.value)}
              className={cn(
                "rounded-md px-2 py-1 text-xs font-medium transition-colors disabled:opacity-30",
                o.value === place ? "bg-fg text-inverse" : "text-muted enabled:hover:text-fg",
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="font-medium">Tlačítko hledání vedle lišty</div>
          <div className="text-sm text-muted">Když ho vypneš, spodní lišta se roztáhne na celou šířku</div>
        </div>
        <Toggle label="Tlačítko hledání" on={nav.searchButton} onChange={(v) => save({ ...nav, searchButton: v })} />
      </div>

      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <div className="font-medium">Spodní lišta</div>
          <div className="text-xs text-muted">
            {nav.bottom.length} / {MAX_BOTTOM}
          </div>
        </div>
        <ul className="divide-y divide-line">{nav.bottom.map((id, i) => row(id, "bottom", i, nav.bottom.length))}</ul>
      </div>

      <div>
        <div className="mb-1 font-medium">Horní lišta</div>
        {nav.top.length ? (
          <ul className="divide-y divide-line">{nav.top.map((id, i) => row(id, "top", i, nav.top.length))}</ul>
        ) : (
          <div className="py-2 text-sm text-muted">Prázdná – horní lišta se skryje</div>
        )}
      </div>

      {hidden.length > 0 && (
        <div>
          <div className="mb-1 font-medium">Skryté</div>
          <ul className="divide-y divide-line">{hidden.map((id) => row(id, null))}</ul>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
        <div className="text-xs text-muted">Platí pro mobil. Na počítači je v bočním panelu vždy všechno.</div>
        <button
          type="button"
          onClick={() => save(DEFAULT_NAV)}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-bg-elev px-3 text-sm font-medium hover:bg-card-hover"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Výchozí
        </button>
      </div>
    </div>
  );
}
