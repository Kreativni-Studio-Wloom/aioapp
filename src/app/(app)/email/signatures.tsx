"use client";

import { useRef, useState } from "react";
import { Sheet } from "@/components/ui/client";
import { Button, Input, Select } from "@/components/ui";
import type { Identity, MailboxInfo } from "@/lib/email/types";
import { Editor, type EditorHandle } from "./editor";
import { SWIPE_ACTIONS, SWIPE_LABEL, setSwipeSettings, useSwipeSettings, type SwipeAction } from "./swipe";

/** Default name of a mailbox in the app: "Gmail" for the account itself, else the domain without TLD. */
export function defaultBoxLabel(b: { email: string; isPrimary?: boolean }) {
  if (b.isPrimary) return "Gmail";
  const domain = b.email.split("@")[1] ?? b.email;
  return domain.split(".").slice(0, -1).join(".") || domain;
}

/**
 * E-mail settings: names of the mailboxes in the app, swipe gestures on the phone, and the display
 * name + signature of every address (those are saved straight to Gmail, "Send mail as").
 */
export function SignaturesSheet({
  open,
  onClose,
  identities,
  account,
  onSaved,
  onDisconnect,
}: {
  open: boolean;
  onClose: () => void;
  identities: MailboxInfo[];
  account: string | null;
  onSaved: () => void;
  onDisconnect: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Nastavení e-mailu" className="md:max-w-3xl!">
      <h3 className="mb-1 text-sm font-semibold">Názvy schránek</h3>
      <p className="mb-3 text-sm text-muted">Jak se schránky jmenují tady v aplikaci (např. „Ráj mazlíčků“ místo „rajmazlicku“). Na odesílané e-maily nemá vliv.</p>
      <div className="mb-8 flex flex-col gap-2">
        {identities.map((i) => (
          <BoxName key={i.email} box={i} onSaved={onSaved} />
        ))}
      </div>

      <SwipeSettingsForm />

      <h3 className="mb-1 text-sm font-semibold">Adresy a podpisy</h3>
      <p className="mb-4 text-sm text-muted">
        Podpisy se ukládají přímo do Gmailu (Nastavení → Účty → Odesílat poštu jako), takže platí i v aplikaci Gmail. Při odpovědi se vždy použije podpis adresy, ze které odpověď odchází.
      </p>
      <div className="flex flex-col gap-6">
        {identities.map((i) => (
          <SignatureEditor key={i.email} identity={i} onSaved={onSaved} />
        ))}
      </div>
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-sm text-muted">
        <span>Připojený účet: {account}</span>
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            if (window.confirm("Odpojit Gmail od aplikace? Aplikace i AI pak přestanou mít přístup k poště, dokud ho znovu nepřipojíš.")) onDisconnect();
          }}
        >
          Odpojit Gmail
        </Button>
      </div>
    </Sheet>
  );
}

function BoxName({ box, onSaved }: { box: MailboxInfo; onSaved: () => void }) {
  const [value, setValue] = useState(box.label);
  const [state, setState] = useState<"idle" | "saving" | "saved" | string>("idle");
  const dirty = value.trim() !== box.label;
  const save = async () => {
    setState("saving");
    const res = await fetch("/api/email/mailboxes", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: box.email, label: value.trim() }) });
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return setState(j.error ?? "Uložení se nepodařilo");
    setState("saved");
    onSaved();
  };
  return (
    <form
      className="flex flex-wrap items-center gap-2 rounded-2xl border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty) save();
      }}
    >
      <div className="min-w-0 flex-1 basis-40">
        <div className="mb-1 truncate text-xs text-muted">{box.email}</div>
        <Input value={value} maxLength={40} onChange={(e) => (setValue(e.target.value), setState("idle"))} placeholder={defaultBoxLabel(box)} aria-label={`Název schránky ${box.email}`} />
      </div>
      <Button type="submit" size="sm" variant={dirty ? "primary" : "secondary"} disabled={!dirty || state === "saving"} className="self-end">
        {state === "saving" ? "Ukládám…" : state === "saved" && !dirty ? "Uloženo" : "Uložit"}
      </Button>
      {state.length > 6 && <div className="w-full text-sm text-neg">{state}</div>}
    </form>
  );
}

function SwipeSettingsForm() {
  const s = useSwipeSettings();
  const pick = (side: "right" | "left", label: string) => (
    <label className="block min-w-0 flex-1 basis-48">
      <span className="mb-1 block text-xs text-muted">{label}</span>
      <Select value={s[side]} onChange={(e) => setSwipeSettings({ ...s, [side]: e.target.value as SwipeAction })}>
        {SWIPE_ACTIONS.map((a) => (
          <option key={a} value={a}>
            {SWIPE_LABEL[a]}
          </option>
        ))}
      </Select>
    </label>
  );
  return (
    <section className="mb-8">
      <h3 className="mb-1 text-sm font-semibold">Gesta na telefonu</h3>
      <p className="mb-3 text-sm text-muted">Co se stane, když v seznamu potáhneš e-mail prstem doprava nebo doleva.</p>
      <div className="flex flex-wrap gap-3">
        {pick("right", "Tažení doprava →")}
        {pick("left", "← Tažení doleva")}
      </div>
    </section>
  );
}

function SignatureEditor({ identity, onSaved }: { identity: Identity; onSaved: () => void }) {
  const editor = useRef<EditorHandle>(null);
  const [name, setName] = useState(identity.name);
  const [state, setState] = useState<"idle" | "dirty" | "saving" | "saved" | string>("idle");

  const save = async () => {
    setState("saving");
    const res = await fetch("/api/email/signature", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: identity.email, html: editor.current?.html() ?? "", name }),
    });
    const j = (await res.json()) as { error?: string };
    if (!res.ok) return setState(j.error ?? "Uložení se nepodařilo");
    setState("saved");
    onSaved();
  };

  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="font-semibold">{identity.email}</span>
        {identity.isPrimary && <span className="text-xs text-muted">hlavní účet Gmail</span>}
        {!identity.verified && <span className="text-xs text-neg">neověřená – nelze z ní odesílat</span>}
      </div>
      <label className="mb-3 block">
        <span className="mb-1 block text-xs text-muted">Jméno odesílatele</span>
        <Input value={name} onChange={(e) => (setName(e.target.value), setState("dirty"))} placeholder="např. NOMU – Adam Grigar" />
      </label>
      <span className="mb-1 block text-xs text-muted">Podpis</span>
      <Editor ref={editor} initialHtml={identity.signature} onChange={() => setState("dirty")} placeholder="Podpis…" minHeight={110} allowImages />
      <div className="mt-3 flex items-center gap-3">
        <Button size="sm" onClick={save} disabled={state === "saving"}>
          {state === "saving" ? "Ukládám…" : "Uložit"}
        </Button>
        <span className={state.length > 8 ? "text-sm text-neg" : "text-sm text-muted"}>
          {state === "saved" ? "Uloženo do Gmailu" : state === "dirty" ? "Neuložené změny" : state.length > 8 ? state : ""}
        </span>
      </div>
    </section>
  );
}
