import { Suspense, type ReactNode } from "react";
import { SIS_VERIFICATION } from "@/lib/sis/links";
import { PageHeader } from "@/components/ui";
import { SchoolNav, WarmSync } from "./_components/nav";
import { schoolCtx } from "./_lib/server";

export const metadata = { title: "Škola" };

/** Study name under the title; streams in, the header and tabs never wait for the SIS status. */
async function Subtitle() {
  const { status, connected } = await schoolCtx();
  return (
    <>
      {connected ? status.studyLabel || status.displayName || status.login : "SIS nepřipojen"}
      {status.hasPassword && <WarmSync verification={status.lastError === SIS_VERIFICATION} pausedUntil={status.pausedUntil?.getTime()} status={status.status} />}
    </>
  );
}

export default function SchoolLayout({ children }: { children: ReactNode }) {
  return (
    <div>
      <PageHeader
        title="Škola"
        subtitle={
          <Suspense fallback={<span className="invisible">…</span>}>
            <Subtitle />
          </Suspense>
        }
      />
      <SchoolNav />
      {children}
    </div>
  );
}
