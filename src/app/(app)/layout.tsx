import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { requireUser } from "@/lib/auth";
import { NAV_COOKIE, parseNavCookie } from "@/lib/nav-config";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const nav = parseNavCookie((await cookies()).get(NAV_COOKIE)?.value);
  return (
    <AppShell userLabel={user.name ?? user.email} nav={nav}>
      {children}
    </AppShell>
  );
}
