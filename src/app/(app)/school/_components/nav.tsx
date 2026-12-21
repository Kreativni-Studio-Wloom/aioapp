"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { pauseSis, signInSis } from "../actions";
import { hm } from "../_lib/fmt";
import { motion } from "motion/react";
import { SIS_VERIFICATION, sisLinks } from "@/lib/sis/links";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/school", label: "Přehled" },
  { href: "/school/rozvrh", label: "Rozvrh" },
  { href: "/school/zkousky", label: "Zkoušky" },
  { href: "/school/vysledky", label: "Výsledky" },
  { href: "/school/predmety", label: "Předměty" },
  { href: "/school/studium", label: "Studium" },
  { href: "/school/zapis", label: "Zápis" },
  { href: "/school/agenda", label: "Agenda" },
  { href: "/school/vice", label: "Další" },
];

export function SchoolNav() {
  const pathname = usePathname();
  return (
    <nav className="-mx-4 mb-6 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0">
      <div className="flex w-max gap-1">
        {TABS.map((tab) => {
          const active = tab.href === "/school" ? pathname === "/school" : pathname.startsWith(tab.href);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              prefetch
              className={cn("relative rounded-full px-3.5 py-2.5 text-sm font-medium transition-colors", active ? "text-inverse" : "text-muted hover:text-fg")}
            >
              {active && <motion.span layoutId="school-tab" className="absolute inset-0 rounded-full bg-fg" transition={{ type: "spring", damping: 30, stiffness: 400 }} />}
              <span className="relative">{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export function WarmSync({ pausedUntil, status, verification }: { verification: boolean; pausedUntil?: number; status?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");
  const [challenge, setChallenge] = useState(false);
  const lastManual = useRef(0);
  const blocked = status === "bad_password" || status === "mfa";

  useEffect(() => {
    if (blocked || pending) return;
    let disposed = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      if (running || document.hidden) return;
      running = true;
      clearTimeout(timer);
      try {
        const res = await fetch("/api/school/sync", { cache: "no-store" });
        if (!res.ok) throw new Error();
        const result = await res.json();
        if (disposed) return;
        const pause = result.pausedUntil ? Date.parse(result.pausedUntil) : undefined;
        setChallenge(result.verification);
        if (pause !== pausedUntil || (result.status && result.status !== status) || (result.warm && status === "down")) router.refresh();
        if (!result.warm && !pause) setMessage("Připojení k SISu se nezdařilo. Zkusím to znovu.");
        else if (result.warm) setMessage("");
        const delay = pause ? Math.max(1000, pause - Date.now()) : result.verification ? 30 * 60_000 : result.warm ? 15 * 60_000 : 120_000;
        timer = setTimeout(check, delay);
      } catch {
        if (!disposed) timer = setTimeout(check, 120_000);
      } finally {
        running = false;
      }
    }
    if (pausedUntil) timer = setTimeout(check, Math.max(0, pausedUntil - Date.now()));
    else if (Date.now() - lastManual.current < 5000) timer = setTimeout(check, 120_000);
    else void check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, [pausedUntil, status, blocked, pending, router]);

  if (blocked) return (
    <Link href="/settings#skola" className="block py-2 underline">
      {status === "bad_password" ? "Zadej znovu heslo do SISu" : "SIS vyžaduje další ověření"} · Nastavení
    </Link>
  );

  const showVerification = !pausedUntil && (verification || challenge || message === SIS_VERIFICATION);
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-3">
      <span role="status" className="empty:hidden">{pausedUntil ? `Automatické přihlášení v ${hm(new Date(pausedUntil))}` : showVerification ? SIS_VERIFICATION : message}</span>
      {showVerification && (
        <a href={sisLinks.home()} target="_blank" rel="noopener noreferrer"
          onClick={() => void pauseSis(60).catch(() => {})}
          className="py-2 font-medium text-fg underline underline-offset-4">
          Otevřít SIS a pozastavit přihlašování na 1 h
        </a>
      )}
      <button
        type="button"
        className="py-2 font-medium text-fg underline underline-offset-4 disabled:opacity-60"
        disabled={pending}
        onClick={() => start(async () => {
          try {
            const result = pausedUntil ? await pauseSis(0) : await signInSis();
            setChallenge(result?.message === SIS_VERIFICATION);
            setMessage(result?.message ?? "");
          } catch {
            setMessage("Přihlášení se nezdařilo. Zkus to znovu.");
          } finally {
            lastManual.current = Date.now();
          }
        })}
      >
        {pending ? "Přihlašuji…" : pausedUntil ? "Ukončit pauzu a přihlásit se" : "Přihlásit se do SISu"}
      </button>
    </span>
  );
}
