"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { KeyRound, Trash2 } from "lucide-react";
import { Button, Row } from "@/components/ui";
import { ConfirmButton, Spinner } from "@/components/ui/client";
import { passkeyCancelled, passkeyError, passkeySupported, supabaseBrowser, type SupabasePublic } from "@/lib/passkey";

const noopSubscribe = () => () => {};
const useSupported = () => useSyncExternalStore(noopSubscribe, passkeySupported, () => true);

type Passkey = { id: string; friendly_name?: string; created_at: string; last_used_at?: string };

const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric" }) : null);

/** Runs the WebAuthn create ceremony for the signed-in user; resolves to an error message or null. */
async function createPasskey(cfg: SupabasePublic): Promise<string | null | "cancelled"> {
  const { error } = await supabaseBrowser(cfg).auth.registerPasskey();
  if (!error) return null;
  return passkeyCancelled(error) ? "cancelled" : passkeyError(error);
}

/** Step right after a passkey sign-up (or e-mail confirmation of one). */
export function PasskeySetup({ supabase }: { supabase: SupabasePublic }) {
  const supported = useSupported();
  const [state, setState] = useState<{ pending?: boolean; error?: string; done?: boolean }>({});

  async function create() {
    setState({ pending: true });
    const r = await createPasskey(supabase);
    if (r === null) {
      setState({ done: true });
      window.location.replace("/");
    } else setState(r === "cancelled" ? {} : { error: r });
  }

  return (
    <motion.div className="flex flex-col gap-4" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}>
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-card">
          <KeyRound className="h-6 w-6" />
        </div>
        <div className="text-lg font-semibold">Vytvoř si passkey</div>
        <p className="text-sm text-muted">
          Příště se přihlásíš jen Face ID, Touch ID nebo zámkem zařízení. Passkey se uloží do klíčenky a synchronizuje se na tvá další zařízení.
        </p>
      </div>
      {!supported && <p className="text-sm text-neg">Tenhle prohlížeč passkeys nepodporuje.</p>}
      <AnimatePresence>
        {state.error && (
          <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="text-sm text-neg">
            {state.error}
          </motion.p>
        )}
      </AnimatePresence>
      <Button size="lg" className="w-full" onClick={create} disabled={!supported || state.pending || state.done}>
        {state.pending || state.done ? <Spinner /> : <KeyRound className="h-4 w-4" />} {state.done ? "Načítám aplikaci…" : "Vytvořit passkey"}
      </Button>
      <p className="text-center text-sm text-muted">
        <Link href="/" className="text-fg underline-offset-4 hover:underline">
          Teď ne
        </Link>
        <span className="mt-1 block text-xs">Passkey můžeš kdykoli přidat v Nastavení → Zabezpečení.</span>
      </p>
    </motion.div>
  );
}

/** Settings: list, add and remove the user's passkeys. */
export function PasskeyManager({ supabase }: { supabase: SupabasePublic }) {
  const supported = useSupported();
  const [list, setList] = useState<Passkey[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabaseBrowser(supabase).auth.passkey.list();
    if (error) {
      setError(passkeyError(error));
      setList([]);
    } else setList(data ?? []);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch, state is set after it resolves
    load();
  }, [load]);

  async function add() {
    setPending(true);
    setError(null);
    const r = await createPasskey(supabase);
    setPending(false);
    if (r === null) {
      setAdded(true);
      setTimeout(() => setAdded(false), 2000);
      await load();
    } else if (r !== "cancelled") setError(r);
  }

  async function remove(id: string) {
    const { error } = await supabaseBrowser(supabase).auth.passkey.delete({ passkeyId: id });
    if (error) setError(passkeyError(error));
    await load();
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-medium">Passkeys</div>
          <div className="text-sm text-muted">
            {list && list.length > 0 ? "Přihlášení bez hesla přes Face ID, Touch ID nebo zámek zařízení" : "Aktivuj přihlášení bez hesla přes Face ID, Touch ID nebo zámek zařízení"}
          </div>
        </div>
        <Button size="sm" variant="secondary" onClick={add} disabled={!supported || pending}>
          {pending ? <Spinner /> : <KeyRound className="h-4 w-4" />} {list && list.length > 0 ? "Přidat passkey" : "Aktivovat passkey"}
        </Button>
      </div>
      {!supported && <p className="mt-2 text-xs text-muted">Tenhle prohlížeč passkeys nepodporuje.</p>}
      <AnimatePresence>
        {(error || added) && (
          <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className={`mt-2 text-sm ${error ? "text-neg" : "text-pos"}`}>
            {error ?? "Passkey je uložený."}
          </motion.p>
        )}
      </AnimatePresence>
      {list && list.length > 0 && (
        <div className="mt-3">
          {list.map((p) => (
            <Row key={p.id}>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{p.friendly_name || "Passkey"}</div>
                <div className="num text-xs text-muted">
                  vytvořen {fmt(p.created_at)}
                  {p.last_used_at ? ` · použit ${fmt(p.last_used_at)}` : ""}
                </div>
              </div>
              <ConfirmButton size="sm" onConfirm={() => remove(p.id)} confirmText="Smazat?">
                <Trash2 className="h-4 w-4" />
              </ConfirmButton>
            </Row>
          ))}
        </div>
      )}
    </div>
  );
}
