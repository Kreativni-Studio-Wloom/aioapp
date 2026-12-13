"use client";

import { useActionState, useState, useTransition } from "react";
import { Button, Field, Input, Select } from "@/components/ui";
import { ConfirmButton, Spinner, SubmitButton } from "@/components/ui/client";
import { connectSis, disconnectSis, pauseSis, setSisMethod, setSisNotify } from "../school/actions";
import { czDateTime, hm } from "../school/_lib/fmt";

const COPY = "Heslo se ukládá šifrovaně (AES-256) jen na serveru a slouží k automatickému přihlášení do SIS. Nikdy se nezobrazí ani nepošle AI.";

export function SchoolConnect({ encryption, login }: { encryption: boolean; login?: string }) {
  const [state, action] = useActionState(connectSis, undefined);
  return (
    <form action={action} className="space-y-4">
      {!login && <p className="text-sm text-muted">Připoj svůj SIS (Univerzita Karlova) a v appce uvidíš rozvrh, zkoušky a výsledky.</p>}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Login do SIS">
          <Input name="login" defaultValue={login} autoComplete="username" autoCapitalize="none" autoCorrect="off" required />
        </Field>
        <Field label="Heslo">
          <Input name="password" type="password" autoComplete="current-password" />
        </Field>
        <Field label="Způsob přihlášení">
          <Select name="method" defaultValue="auto">
            <option value="auto">Automaticky</option>
            <option value="sis">SIS</option>
            <option value="cas">CAS</option>
          </Select>
        </Field>
        <Field label="Token kalendáře (iCal)" hint="Volitelné. Přečte se automaticky, pokud ho nevyplníš.">
          <Input name="icalToken" autoComplete="off" autoCapitalize="none" autoCorrect="off" />
        </Field>
      </div>
      <p className="text-xs text-muted">{COPY}</p>
      {!encryption && <p className="text-xs text-fg-soft">Na serveru chybí šifrovací klíč, heslo teď nelze uložit.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton size="sm" pendingText="Ověřuji v SIS…">
          Připojit SIS
        </SubmitButton>
        {state && !state.ok && <span className="text-sm text-neg">{state.error}</span>}
        {state?.ok && <span className="text-sm text-muted">Připojeno</span>}
      </div>
    </form>
  );
}

type Info = {
  login: string;
  name: string;
  studyLabel: string | null;
  method: "auto" | "sis" | "cas";
  status: string;
  lastError: string | null;
  sessionAlive: boolean;
  lastOkAt: string | null;
  pausedUntil: string | null;
  hasToken: boolean;
};

const STATUS: Record<string, string> = {
  ok: "V pořádku",
  bad_password: "Heslo nefunguje – zadej ho znovu",
  mfa: "SIS vyžaduje dvoufázové ověření – dokonči přihlášení v SISu",
  down: "SIS teď neodpovídá",
  new: "Zatím neověřeno",
};

export function SchoolConnected({ info, kinds, encryption }: { info: Info; kinds: { key: string; label: string; on: boolean }[]; encryption: boolean }) {
  const [pending, start] = useTransition();
  const [notify, setNotify] = useState(() => Object.fromEntries(kinds.map((k) => [k.key, k.on])));

  function toggle(key: string, on: boolean) {
    const next = { ...notify, [key]: on };
    setNotify(next);
    start(async () => {
      await setSisNotify(next);
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="font-medium">Připojeno jako {info.name}</div>
        {info.studyLabel && <div className="text-sm text-muted">{info.studyLabel}</div>}
      </div>

      <div className="space-y-1 text-sm">
        <div>
          <span className="text-muted">Stav: </span>
          <span className={info.status === "ok" ? "" : "font-medium"}>{STATUS[info.status] ?? info.status}</span>
        </div>
        {info.lastError && info.status !== "ok" && <div className="text-muted">{info.lastError}</div>}
        <div>
          <span className="text-muted">Přihlášení do SIS: </span>
          {info.sessionAlive ? "aktivní" : "neaktivní"}
        </div>
        {info.lastOkAt && (
          <div className="num">
            <span className="text-muted">Poslední úspěšná synchronizace: </span>
            {czDateTime(info.lastOkAt)}
          </div>
        )}
        {info.hasToken && <div className="text-muted">Token kalendáře je uložený.</div>}
      </div>

      {info.status === "bad_password" && <SchoolConnect encryption={encryption} login={info.login} />}

      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Způsob přihlášení">
          <Select defaultValue={info.method} onChange={(e) => start(async () => void (await setSisMethod(e.target.value as "auto" | "sis" | "cas")))}>
            <option value="auto">Automaticky</option>
            <option value="sis">SIS</option>
            <option value="cas">CAS</option>
          </Select>
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {info.pausedUntil ? (
          <>
            <span className="num text-sm text-muted">Synchronizace pozastavena do {hm(info.pausedUntil)}</span>
            <Button variant="secondary" size="sm" disabled={pending} onClick={() => start(async () => void (await pauseSis(0)))}>
              Obnovit
            </Button>
          </>
        ) : (
          <Button variant="secondary" size="sm" disabled={pending} onClick={() => start(async () => void (await pauseSis(60)))}>
            Pozastavit synchronizaci na 1 h (otevírám SIS jinde)
          </Button>
        )}
        {pending && <Spinner className="text-muted" />}
      </div>

      <div>
        <div className="mb-1 text-xs font-medium uppercase tracking-wider text-muted">Upozornění</div>
        {kinds.map((k) => (
          <label key={k.key} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 border-b border-line py-2 text-sm last:border-0">
            <span>{k.label}</span>
            <input type="checkbox" checked={notify[k.key]} onChange={(e) => toggle(k.key, e.target.checked)} className="h-5 w-5 shrink-0 accent-[var(--fg)]" />
          </label>
        ))}
      </div>

      <div className="space-y-2 border-t border-line pt-5">
        <p className="text-xs text-muted">{COPY}</p>
        <p className="text-xs text-muted">Odpojení smaže uložené heslo, cookies, token kalendáře a všechna školní data v appce.</p>
        <ConfirmButton size="sm" confirmText="Opravdu odpojit?" onConfirm={() => start(async () => void (await disconnectSis()))}>
          Odpojit SIS
        </ConfirmButton>
      </div>
    </div>
  );
}
