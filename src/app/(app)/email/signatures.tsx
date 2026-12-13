"use client";

import { useRef, useState } from "react";
import { Sheet } from "@/components/ui/client";
import { Button, Input } from "@/components/ui";
import type { Identity } from "@/lib/email/types";
import { Editor, type EditorHandle } from "./editor";

/** Edit the display name and signature of every address. Saved straight to Gmail ("Send mail as"). */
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
  identities: Identity[];
  account: string | null;
  onSaved: () => void;
  onDisconnect: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Adresy a podpisy" className="md:max-w-3xl!">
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
