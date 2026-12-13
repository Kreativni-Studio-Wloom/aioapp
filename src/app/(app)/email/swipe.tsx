"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { Archive, Bookmark, CheckCircle2, Mail, MailOpen, Star, Trash2, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ThreadSummary } from "@/lib/email/types";

/* ───────────────────────────── settings ───────────────────────────── */

export const SWIPE_ACTIONS = ["read", "important", "star", "archive", "resolve", "trash", "none"] as const;
export type SwipeAction = (typeof SWIPE_ACTIONS)[number];
export type SwipeSettings = { right: SwipeAction; left: SwipeAction };

export const SWIPE_LABEL: Record<SwipeAction, string> = {
  read: "Přečteno / nepřečteno",
  important: "Důležité",
  star: "Hvězdička",
  archive: "Archivovat",
  resolve: "Vyřešeno",
  trash: "Do koše",
  none: "Nic",
};

const KEY = "aio-mail-swipe";
const DEFAULTS: SwipeSettings = { right: "read", left: "important" };
const listeners = new Set<() => void>();
let snapshot: SwipeSettings | null = null;

function read(): SwipeSettings {
  if (snapshot) return snapshot;
  try {
    snapshot = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<SwipeSettings>) };
  } catch {
    snapshot = DEFAULTS;
  }
  return snapshot;
}

export function setSwipeSettings(s: SwipeSettings) {
  snapshot = s;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {}
  listeners.forEach((l) => l());
}

export function useSwipeSettings() {
  return useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    read,
    () => DEFAULTS,
  );
}

/** Icon and label of an action for this thread (toggles show the state they switch to). */
export function swipeLook(a: SwipeAction, t: ThreadSummary): { icon: LucideIcon; label: string } | null {
  switch (a) {
    case "read":
      return t.unread ? { icon: MailOpen, label: "Přečteno" } : { icon: Mail, label: "Nepřečteno" };
    case "important":
      return { icon: Bookmark, label: t.important ? "Není důležité" : "Důležité" };
    case "star":
      return { icon: Star, label: t.starred ? "Bez hvězdičky" : "Hvězdička" };
    case "archive":
      return { icon: Archive, label: "Archivovat" };
    case "resolve":
      return { icon: CheckCircle2, label: t.status === "resolved" ? "Otevřít" : "Vyřešeno" };
    case "trash":
      return { icon: Trash2, label: "Koš" };
    default:
      return null;
  }
}

/* ───────────────────────────── row ───────────────────────────── */

const ARM = 72; // px of travel that triggers the action
const EDGE = 18; // starts this close to the screen edge are left to the system (back gesture)

/**
 * A list row that can be swiped left / right with a finger (touch only – mouse and pen click
 * through). Vertical scrolling stays native: `touch-action: pan-y` hands vertical moves to the
 * browser, which cancels our pointer; horizontal moves are ours.
 */
export function SwipeRow({
  thread,
  settings,
  onAction,
  children,
  className,
}: {
  thread: ThreadSummary;
  settings: SwipeSettings;
  onAction: (a: SwipeAction) => void;
  children: React.ReactNode;
  className?: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const g = useRef<{ id: number; x: number; y: number; lock: "x" | "y" | null; dx: number } | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<{ dir: "right" | "left"; armed: boolean } | null>(null);

  const set = (dx: number, animate = false) => {
    const n = el.current;
    if (!n) return;
    n.style.transition = animate ? "transform 220ms cubic-bezier(0.22,1,0.36,1)" : "none";
    n.style.transform = dx ? `translate3d(${dx}px,0,0)` : "";
  };

  const end = (commit: boolean) => {
    const s = g.current;
    g.current = null;
    if (!s || s.lock !== "x") return;
    const dir = s.dx > 0 ? "right" : "left";
    const action = settings[dir];
    const fire = commit && Math.abs(s.dx) >= ARM && action !== "none";
    set(0, true);
    setDrag(null);
    suppressClick.current = true;
    setTimeout(() => (suppressClick.current = false), 50);
    if (fire) onAction(action);
  };

  const look = drag ? swipeLook(settings[drag.dir], thread) : null;
  const Icon = look?.icon;

  return (
    <div className={cn("relative overflow-hidden rounded-2xl", className)}>
      {drag && look && Icon && (
        <div
          aria-hidden
          className={cn(
            "absolute inset-0 flex items-center gap-2 px-5 text-sm font-semibold transition-colors",
            drag.dir === "right" ? "justify-start" : "flex-row-reverse justify-start",
            drag.armed ? "bg-fg text-inverse" : "bg-card text-muted",
          )}
        >
          <Icon className={cn("h-5 w-5 transition-transform", drag.armed && "scale-110")} />
          <span>{look.label}</span>
        </div>
      )}
      <div
        ref={el}
        className="relative touch-pan-y"
        onClickCapture={(e) => {
          if (suppressClick.current) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
        onPointerDown={(e) => {
          if (e.pointerType !== "touch" || e.clientX < EDGE || e.clientX > window.innerWidth - EDGE) return;
          g.current = { id: e.pointerId, x: e.clientX, y: e.clientY, lock: null, dx: 0 };
        }}
        onPointerMove={(e) => {
          const s = g.current;
          if (!s || s.id !== e.pointerId) return;
          const dx = e.clientX - s.x;
          const dy = e.clientY - s.y;
          if (!s.lock) {
            if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.4) {
              s.lock = "x";
              try {
                el.current?.setPointerCapture(e.pointerId);
              } catch {}
            } else if (Math.abs(dy) > 10) {
              g.current = null;
              return;
            } else return;
          }
          const dir = dx > 0 ? "right" : "left";
          if (settings[dir] === "none") return set(Math.sign(dx) * Math.min(Math.abs(dx), 24));
          // rubber band past the trigger point
          const d = Math.abs(dx) <= ARM ? dx : Math.sign(dx) * (ARM + (Math.abs(dx) - ARM) * 0.35);
          s.dx = dx;
          set(d);
          const armed = Math.abs(dx) >= ARM;
          setDrag((cur) => (cur?.dir === dir && cur.armed === armed ? cur : { dir, armed }));
        }}
        onPointerUp={() => end(true)}
        onPointerCancel={() => end(false)}
      >
        {children}
      </div>
    </div>
  );
}
