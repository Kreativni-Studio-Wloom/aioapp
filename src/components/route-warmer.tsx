"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";

/** Full prefetch: the whole page with its data, not just the skeleton (`<Link>` stops at loading.tsx). */
const FULL = { kind: "full" as PrefetchKind };
/** How often to check whether a warmed page went stale. A fresh one is not fetched again; staleTimes.static sets how long one stays fresh. */
const TICK_MS = 20_000;

type Conn = { saveData?: boolean; effectiveType?: string };

/**
 * Loads the main sections in the background once the current page is on screen, so switching tabs
 * shows the finished page immediately instead of a skeleton. Each warmed page is real data rendered a
 * moment ago and is re-fetched as soon as it goes stale (staleTimes.static in next.config) or a
 * server action invalidates it, so a tap never shows outdated numbers: past that age it loads normally.
 */
export function RouteWarmer({ mobile, desktop }: { mobile: string[]; desktop: string[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);
  const listKey = `${mobile.join(",")}|${desktop.join(",")}`;

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    const conn = (navigator as Navigator & { connection?: Conn }).connection;
    if (conn?.saveData || conn?.effectiveType === "2g" || conn?.effectiveType === "slow-2g") return;

    let stopped = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    const warm = () => {
      if (stopped || document.visibilityState !== "visible") return;
      const routes = window.matchMedia("(min-width: 768px)").matches ? desktop : mobile;
      for (const href of routes) {
        if (href === pathRef.current) continue;
        router.prefetch(href, {
          ...FULL,
          // data changed (server action / revalidatePath): fetch it again shortly
          onInvalidate: () => {
            clearTimeout(again);
            again = setTimeout(warm, 1000);
          },
        });
      }
    };

    // start only after the current page has loaded and the main thread is idle: it always goes first
    // (Safari has no requestIdleCallback)
    const ric = typeof window.requestIdleCallback === "function";
    let idle: number | undefined;
    const start = () => {
      idle = ric ? window.requestIdleCallback(warm, { timeout: 2000 }) : window.setTimeout(warm, 800);
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });

    const tick = window.setInterval(warm, TICK_MS);
    const onVisible = () => document.visibilityState === "visible" && warm();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.removeEventListener("load", start);
      if (idle !== undefined) {
        if (ric) window.cancelIdleCallback(idle);
        else window.clearTimeout(idle);
      }
      clearTimeout(again);
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the lists are captured via listKey
  }, [router, listKey]);

  return null;
}
