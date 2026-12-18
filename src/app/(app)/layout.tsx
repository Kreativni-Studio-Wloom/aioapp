import { Suspense } from "react";
import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { getUser } from "@/lib/auth";
import { NAV_COOKIE, parseNavCookie } from "@/lib/nav-config";
import { EXERCISE_LANG_COOKIE, parseExerciseLang } from "@/lib/workout/exercise-name";
import { ExerciseLangProvider } from "@/components/exercise-name";

/** Signed-in label in the desktop sidebar. Streams in on its own so it never holds up the shell. */
async function UserLabel() {
  const user = await getUser();
  return user ? <>{user.name ?? user.email}</> : null;
}

/**
 * The shell (navigation + the page's skeleton) is sent right away: it does not wait for the user
 * lookup. Signed-out visitors never get here (the proxy redirects them to /login) and every page
 * still resolves the user itself with requireUser() before it reads any data.
 */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const jar = await cookies();
  const nav = parseNavCookie(jar.get(NAV_COOKIE)?.value);
  const exLang = parseExerciseLang(jar.get(EXERCISE_LANG_COOKIE)?.value);
  return (
    <AppShell
      userLabel={
        <Suspense fallback={null}>
          <UserLabel />
        </Suspense>
      }
      nav={nav}
    >
      <ExerciseLangProvider lang={exLang}>{children}</ExerciseLangProvider>
    </AppShell>
  );
}
