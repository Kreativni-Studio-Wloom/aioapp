"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { motion, AnimatePresence } from "motion/react";
import { KeyRound } from "lucide-react";
import { Button, Field, Input } from "@/components/ui";
import { Segmented, Spinner, SubmitButton } from "@/components/ui/client";
import { passkeyCancelled, passkeyError, passkeySupported, supabaseBrowser, type SupabasePublic } from "@/lib/passkey";
import { forgotPassword, login, passkeySignedIn, register, resetPassword, type AuthState } from "./actions";

type Mode = "login" | "register" | "forgot" | "reset";

const ACTIONS = { login, register, forgot: forgotPassword, reset: resetPassword };
const SUBMIT: Record<Mode, string> = {
  login: "Přihlásit",
  register: "Vytvořit účet",
  forgot: "Poslat odkaz",
  reset: "Uložit nové heslo",
};

const PENDING: Record<Mode, string> = {
  login: "Přihlašuji…",
  register: "Vytvářím účet…",
  forgot: "Odesílám…",
  reset: "Ukládám…",
};

const noopSubscribe = () => () => {};

const linkCls = "text-fg underline-offset-4 hover:underline";

export function AuthForm({ mode, next, notice, supabase }: { mode: Mode; next?: string; notice?: string; supabase?: SupabasePublic | null }) {
  const [state, action] = useActionState<AuthState, FormData>(ACTIONS[mode], undefined);
  const done = !!state?.info && (mode === "register" || mode === "forgot");
  const canPasskey = useSyncExternalStore(noopSubscribe, () => !!supabase && passkeySupported(), () => false);
  const [method, setMethod] = useState<"password" | "passkey">("password");
  const passkeyMode = mode === "register" && canPasskey && method === "passkey";
  const [pk, setPk] = useState<{ pending?: boolean; error?: string; redirectTo?: string }>({});
  const conditional = useRef<AbortController | null>(null);
  const redirectTo = state?.redirectTo ?? pk.redirectTo;
  const error = pk.error ?? state?.error;

  async function finishPasskey(signIn: () => ReturnType<ReturnType<typeof supabaseBrowser>["auth"]["signInWithPasskey"]>, modal: boolean) {
    if (modal) setPk({ pending: true });
    const { data, error } = await signIn();
    if (error || !data?.session) {
      // the silent autofill request only speaks up once the user actually picked a passkey
      const setupProblem = /fetch|network|disabled|not enabled/i.test(error?.message ?? "") || (error as { status?: number } | null)?.status === 404;
      if (modal) setPk(passkeyCancelled(error) ? {} : { error: passkeyError(error) });
      else if (!passkeyCancelled(error) && !setupProblem) setPk({ error: passkeyError(error) });
      return;
    }
    setPk({ pending: true });
    const r = await passkeySignedIn(next ?? "/");
    setPk(r?.redirectTo ? { redirectTo: r.redirectTo } : { error: r?.error });
  }

  // passkey autofill: the browser offers saved passkeys right in the e-mail field
  useEffect(() => {
    if (mode !== "login" || !canPasskey || !supabase) return;
    const ctrl = new AbortController();
    conditional.current = ctrl;
    (async () => {
      if (!(await PublicKeyCredential.isConditionalMediationAvailable?.())) return;
      if (ctrl.signal.aborted) return;
      const client = supabaseBrowser(supabase);
      await finishPasskey(() => client.auth.signInWithPasskey({ options: { mediation: "conditional", signal: ctrl.signal } }), false);
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, canPasskey, supabase]);

  function passkeyLogin() {
    if (!supabase) return;
    conditional.current?.abort(); // one WebAuthn request at a time
    const client = supabaseBrowser(supabase);
    finishPasskey(() => client.auth.signInWithPasskey(), true);
  }

  // full page load: the app shell and dashboard render fresh with the new session cookies
  useEffect(() => {
    if (redirectTo) window.location.replace(redirectTo);
  }, [redirectTo]);

  return (
    <motion.form
      action={action}
      className="flex w-full flex-col gap-4"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
    >
      <input type="hidden" name="next" value={next ?? "/"} />
      {notice && !state && <p className="rounded-xl bg-card px-4 py-3 text-sm text-muted">{notice}</p>}

      {!done && (
        <>
          {mode === "reset" && <p className="text-sm text-muted">Zvol si nové heslo.</p>}
          {mode === "forgot" && <p className="text-sm text-muted">Pošleme ti e-mail s odkazem pro nastavení nového hesla.</p>}
          {mode === "register" && canPasskey && (
            <>
              <input type="hidden" name="method" value={method} />
              <Segmented
                value={method}
                onChange={setMethod}
                layoutId="register-method"
                className="w-full"
                options={[
                  { value: "password", label: "Heslo" },
                  { value: "passkey", label: "Passkey" },
                ]}
              />
              {method === "passkey" && (
                <p className="text-sm text-muted">Bez hesla – přihlásíš se Face ID, Touch ID nebo zámkem zařízení. Passkey vytvoříme hned po registraci.</p>
              )}
            </>
          )}
          {mode === "register" && (
            <Field label="Jméno">
              <Input name="name" autoComplete="name" placeholder="Volitelné" />
            </Field>
          )}
          {mode !== "reset" && (
            <Field label="E-mail">
              <Input
                name="email"
                type="email"
                autoComplete={mode === "login" && canPasskey ? "username webauthn" : "email"}
                inputMode="email"
                required
                autoFocus
              />
            </Field>
          )}
          {mode !== "forgot" && !passkeyMode && (
            <Field label={mode === "reset" ? "Nové heslo" : "Heslo"}>
              <Input
                name="password"
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
                minLength={mode === "login" ? 1 : 8}
                autoFocus={mode === "reset"}
              />
            </Field>
          )}
          {(mode === "register" || mode === "reset") && !passkeyMode && (
            <Field label="Heslo znovu">
              <Input name="password2" type="password" autoComplete="new-password" required minLength={8} />
            </Field>
          )}
          {mode === "register" && (
            <div className="space-y-3 text-sm text-fg-soft">
              <label className="flex items-start gap-3">
                <input type="checkbox" name="terms" required className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--fg)]" />
                <span>
                  Je mi alespoň 15 let a souhlasím s{" "}
                  <Link href="/pravni/podminky" target="_blank" className="underline underline-offset-4">
                    podmínkami užívání
                  </Link>
                  .
                </span>
              </label>
              <label className="flex items-start gap-3">
                <input type="checkbox" name="health" required className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--fg)]" />
                <span>
                  Výslovně souhlasím se zpracováním údajů o mém zdraví (váha, jídlo, trénink), které do AIO zapíšu, za účelem jejich vyhodnocení
                  v aplikaci. Souhlas mohu kdykoli odvolat smazáním účtu.
                </span>
              </label>
              <p className="text-xs text-muted">
                Jak s údaji zacházíme, popisují{" "}
                <Link href="/pravni/soukromi" target="_blank" className="underline underline-offset-4">
                  zásady ochrany osobních údajů
                </Link>
                .
              </p>
            </div>
          )}
        </>
      )}

      <AnimatePresence>
        {error && (
          <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="text-sm text-neg">
            {error}
          </motion.p>
        )}
        {state?.info && (
          <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="rounded-xl bg-card px-4 py-3 text-sm">
            {state.info}
          </motion.p>
        )}
      </AnimatePresence>

      {!done && (
        <SubmitButton size="lg" className="mt-2 w-full" pendingText={PENDING[mode]} disabled={!!redirectTo || pk.pending}>
          {redirectTo ? (
            <>
              <Spinner /> Načítám aplikaci…
            </>
          ) : passkeyMode ? (
            <>
              <KeyRound className="h-4 w-4" /> Vytvořit účet s passkey
            </>
          ) : (
            SUBMIT[mode]
          )}
        </SubmitButton>
      )}

      {mode === "login" && canPasskey && !redirectTo && (
        <>
          <div className="flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-line" />
            nebo
            <span className="h-px flex-1 bg-line" />
          </div>
          <Button size="lg" variant="secondary" className="w-full" onClick={passkeyLogin} disabled={pk.pending}>
            {pk.pending ? <Spinner /> : <KeyRound className="h-4 w-4" />} Přihlásit přes passkey
          </Button>
        </>
      )}

      <div className="space-y-2 text-center text-sm text-muted">
        {mode === "login" && (
          <>
            <p>
              Nemáš účet?{" "}
              <Link href="/register" className={linkCls}>
                Registrace
              </Link>
            </p>
            <p>
              <Link href="/forgot-password" className={linkCls}>
                Zapomenuté heslo?
              </Link>
            </p>
          </>
        )}
        {mode === "register" && (
          <p>
            Už máš účet?{" "}
            <Link href="/login" className={linkCls}>
              Přihlášení
            </Link>
          </p>
        )}
        {mode === "forgot" && (
          <p>
            <Link href="/login" className={linkCls}>
              Zpět na přihlášení
            </Link>
          </p>
        )}
      </div>
    </motion.form>
  );
}
