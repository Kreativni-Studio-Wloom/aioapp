"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { motion } from "motion/react";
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

/** Speculative SIS login once per session (plan §7A) – fire and forget. */
export function WarmSync() {
  useEffect(() => {
    try {
      if (sessionStorage.getItem("school-warm")) return;
      sessionStorage.setItem("school-warm", "1");
    } catch {}
    fetch("/api/school/sync").catch(() => {});
  }, []);
  return null;
}
