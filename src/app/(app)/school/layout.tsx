import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui";
import { SchoolNav, WarmSync } from "./_components/nav";
import { schoolCtx } from "./_lib/server";

export const metadata = { title: "Škola" };

export default async function SchoolLayout({ children }: { children: ReactNode }) {
  const { status, connected } = await schoolCtx();
  return (
    <div>
      <PageHeader title="Škola" subtitle={connected ? status.studyLabel || status.displayName || status.login : "SIS nepřipojen"} />
      <SchoolNav />
      {connected && <WarmSync />}
      {children}
    </div>
  );
}
