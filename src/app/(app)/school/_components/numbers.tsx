"use client";

import { AnimatedNumber } from "@/components/ui/client";

const f2 = (n: number) => n.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Average with 2 decimals and Czech comma, e.g. 1,43. */
export function AvgNumber({ value }: { value: number | null }) {
  if (value == null) return <span className="num">—</span>;
  return <AnimatedNumber value={value} format={f2} />;
}

export function IntNumber({ value }: { value: number }) {
  return <AnimatedNumber value={value} preset="int" />;
}
