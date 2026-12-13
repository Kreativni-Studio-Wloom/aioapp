import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { EmailApp } from "./email-app";

export const metadata = { title: "Emaily" };

export default async function EmailPage({ searchParams }: PageProps<"/email">) {
  await requireUser();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  return (
    <Suspense>
      <EmailApp notice={{ error: one(sp.error), connected: one(sp.connected) }} />
    </Suspense>
  );
}
