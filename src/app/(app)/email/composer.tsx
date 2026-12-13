"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Lock, Paperclip, X, AlertTriangle, FileText } from "lucide-react";
import { Sheet } from "@/components/ui/client";
import { Button, Select } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { EmailMessage, EmailStatus, Identity, ThreadDetail } from "@/lib/email/types";
import { Editor, type EditorHandle } from "./editor";

export type ComposeMode = "new" | "reply" | "replyAll" | "forward";
export type ComposeRequest = { mode: ComposeMode; thread?: ThreadDetail; message?: EmailMessage; defaultFrom?: string | null; to?: string[] };

export type SendPayload = {
  kind: "new" | "reply" | "forward";
  threadId?: string | null;
  messageId?: string | null;
  from: string;
  fromOverride?: boolean;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  html: string;
  uploadIds: string[];
  forwardAttachments: { messageId: string; attachmentId: string; filename: string; mimeType: string }[];
  statusAfter: EmailStatus | null;
};

type Upload = { key: string; id?: string; name: string; size: number; progress: number; error?: string };

const lc = (s: string) => s.trim().toLowerCase();
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmtSize = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);
const fmtDate = (iso: string) => new Date(iso).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
const addr = (a: { email: string; name?: string }) => (a.name ? `${a.name} <${a.email}>` : a.email);

function quoteOf(m: EmailMessage, forward: boolean) {
  const body = (m.html ?? `<div style="white-space:pre-wrap">${esc(m.text ?? m.snippet)}</div>`).replace(/<\/?(html|head|body)[^>]*>/gi, "").replace(/<script[\s\S]*?<\/script>/gi, "");
  if (forward) {
    const row = (k: string, v: string) => (v ? `${k}: ${esc(v)}<br>` : "");
    return `<div class="gmail_quote"><div class="gmail_attr">---------- Přeposlaná zpráva ---------<br>${row("Od", addr(m.from))}${row("Datum", fmtDate(m.date))}${row("Předmět", m.subject)}${row("Komu", m.to.map(addr).join(", "))}${row("Kopie", m.cc.map(addr).join(", "))}</div><br>${body}</div>`;
  }
  return `<div class="gmail_quote"><div class="gmail_attr">Dne ${esc(fmtDate(m.date))} ${esc(addr(m.from))} napsal(a):</div><blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px #ccc solid;padding-left:1ex">${body}</blockquote></div>`;
}

function defaults(req: ComposeRequest, ids: Identity[]) {
  const own = new Set(ids.map((i) => lc(i.email)));
  const th = req.thread;
  const uniq = (xs: string[], skip: Set<string>) => xs.filter((x, i) => !skip.has(lc(x)) && xs.findIndex((y) => lc(y) === lc(x)) === i);
  if (req.mode === "new" || !th) {
    const from = ids.find((i) => lc(i.email) === lc(req.defaultFrom ?? ""))?.email ?? ids.find((i) => i.isDefault)?.email ?? ids[0]?.email ?? "";
    return { from, locked: false, to: req.to ?? [], cc: [] as string[], subject: "", target: undefined as EmailMessage | undefined };
  }
  const inbound = th.messages.filter((m) => !m.fromMe);
  const target = req.message ?? inbound[inbound.length - 1] ?? th.messages[th.messages.length - 1];
  if (req.mode === "forward") {
    const subject = /^\s*(fwd?|př|tr)\s*:/i.test(th.subject) ? th.subject : `Fwd: ${th.subject}`;
    return { from: th.replyIdentity.email ?? target.mailbox ?? ids[0]?.email ?? "", locked: false, to: [], cc: [], subject, target };
  }
  let to: string[];
  let cc: string[] = [];
  if (!target.fromMe) {
    to = (target.replyTo.length ? target.replyTo : [target.from]).map((a) => a.email);
    if (req.mode === "replyAll") cc = [...target.to, ...target.cc].map((a) => a.email);
  } else {
    to = target.to.map((a) => a.email);
    if (req.mode === "replyAll") cc = target.cc.map((a) => a.email);
  }
  to = uniq(to, own);
  cc = uniq(cc, new Set([...own, ...to.map(lc)]));
  const subject = /^\s*(re|odp|aw)\s*:/i.test(th.subject) ? th.subject : `Re: ${th.subject}`;
  return { from: th.replyIdentity.email ?? "", locked: !!th.replyIdentity.email, to, cc, subject, target };
}

/* ── recipients input (chips) ── */

function Recipients({ label, value, onChange, contacts, autoFocus }: { label: string; value: string[]; onChange: (v: string[]) => void; contacts: string[]; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const listId = useMemo(() => `contacts-${label}`, [label]);
  const commit = (raw: string) => {
    const parts = raw
      .split(/[,;\s]+/)
      .map((s) => s.replace(/^.*<([^>]+)>.*$/, "$1").trim())
      .filter(Boolean);
    if (!parts.length) return;
    onChange([...value, ...parts.filter((p) => !value.some((v) => lc(v) === lc(p)))]);
    setText("");
  };
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-1.5 border-b border-line py-1.5">
      <span className="w-16 shrink-0 text-sm text-muted">{label}</span>
      {value.map((v) => {
        const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
        return (
          <span key={v} className={cn("inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-sm", valid ? "border-line bg-card" : "border-neg text-neg")}>
            <span className="truncate">{v}</span>
            <button type="button" aria-label={`Odebrat ${v}`} onClick={() => onChange(value.filter((x) => x !== v))} className="text-muted hover:text-fg">
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        );
      })}
      <input
        list={listId}
        value={text}
        autoFocus={autoFocus}
        type="email"
        inputMode="email"
        autoCapitalize="off"
        autoCorrect="off"
        onChange={(e) => {
          const v = e.target.value;
          if (/[,;]$/.test(v)) commit(v);
          else setText(v);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Tab") {
            if (text.trim()) {
              e.preventDefault();
              commit(text);
            }
          } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => commit(text)}
        onPaste={(e) => {
          const v = e.clipboardData.getData("text");
          if (/[,;\s]/.test(v.trim())) {
            e.preventDefault();
            commit(v);
          }
        }}
        className="min-w-[10rem] flex-1 bg-transparent py-1 text-[15px] outline-none md:text-sm"
      />
      <datalist id={listId}>
        {contacts.slice(0, 200).map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </div>
  );
}

/* ── composer ── */

export function Composer({
  request,
  identities,
  contacts,
  onClose,
  onSend,
}: {
  request: ComposeRequest | null;
  identities: Identity[];
  contacts: string[];
  onClose: () => void;
  onSend: (p: SendPayload) => void;
}) {
  return (
    <Sheet open={!!request} onClose={onClose} title={titleOf(request)} className="md:max-w-3xl!">
      {request && <ComposerBody key={draftKey(request)} request={request} identities={identities} contacts={contacts} onClose={onClose} onSend={onSend} />}
    </Sheet>
  );
}

const titleOf = (r: ComposeRequest | null) => (!r ? "" : r.mode === "new" ? "Nový e-mail" : r.mode === "forward" ? "Přeposlat" : r.mode === "replyAll" ? "Odpovědět všem" : "Odpověď");
const draftKey = (r: ComposeRequest) => `aio-mail-draft:${r.mode}:${r.thread?.id ?? "new"}`;

type Draft = { from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; html: string; at: number };

function ComposerBody({ request, identities, contacts, onClose, onSend }: { request: ComposeRequest; identities: Identity[]; contacts: string[]; onClose: () => void; onSend: (p: SendPayload) => void }) {
  const d = useMemo(() => defaults(request, identities), [request, identities]);
  const key = draftKey(request);
  const [saved] = useState<Draft | null>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? "null") as Draft | null;
      return v && Date.now() - v.at < 14 * 86400_000 ? v : null;
    } catch {
      return null;
    }
  });

  const [from, setFrom] = useState(d.locked ? d.from : (saved?.from ?? d.from));
  const [unlocked, setUnlocked] = useState(false);
  const [to, setTo] = useState<string[]>(saved?.to ?? d.to);
  const [cc, setCc] = useState<string[]>(saved?.cc ?? d.cc);
  const [bcc, setBcc] = useState<string[]>(saved?.bcc ?? []);
  const [showCc, setShowCc] = useState((saved?.cc ?? d.cc).length > 0 || (saved?.bcc ?? []).length > 0);
  const [subject, setSubject] = useState(saved?.subject ?? d.subject);
  const [includeQuote, setIncludeQuote] = useState(true);
  const [statusAfter, setStatusAfter] = useState<EmailStatus | "">(request.mode === "new" ? "" : "waiting");
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [fwdAtts, setFwdAtts] = useState(() => (request.mode === "forward" && d.target ? d.target.attachments.filter((a) => !a.inline).map((a) => ({ ...a, on: true })) : []));
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const editor = useRef<EditorHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const identity = identities.find((i) => lc(i.email) === lc(from));
  const isReply = request.mode === "reply" || request.mode === "replyAll";
  const resolved = request.thread?.replyIdentity;
  const mustPick = isReply && !resolved?.email;
  const initialHtml = useMemo(() => {
    if (saved?.html) return saved.html;
    const sig = identities.find((i) => lc(i.email) === lc(d.from))?.signature ?? "";
    return `<div><br></div>${sig ? `<div><br></div><div data-aio-sig>${sig}</div>` : "<div data-aio-sig></div>"}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // keep the signature in sync with the sending address
  const changeFrom = (email: string) => {
    setFrom(email);
    editor.current?.setSignature(identities.find((i) => lc(i.email) === lc(email))?.signature ?? "");
  };

  useEffect(() => {
    const t = setTimeout(() => editor.current?.focus(), 250);
    return () => clearTimeout(t);
  }, []);

  // autosave the draft locally
  const saveDraft = useCallback(() => {
    try {
      localStorage.setItem(key, JSON.stringify({ from, to, cc, bcc, subject, html: editor.current?.html() ?? "", at: Date.now() } satisfies Draft));
    } catch {}
  }, [key, from, to, cc, bcc, subject]);
  useEffect(() => {
    const t = setTimeout(saveDraft, 600);
    return () => clearTimeout(t);
  }, [saveDraft]);

  /* uploads: chunked, so files larger than the request body limit work */
  const addFiles = async (files: File[]) => {
    for (const file of files) {
      const k = `${file.name}-${file.size}-${Math.random()}`;
      setUploads((u) => [...u, { key: k, name: file.name, size: file.size, progress: 0 }]);
      const patch = (p: Partial<Upload>) => setUploads((u) => u.map((x) => (x.key === k ? { ...x, ...p } : x)));
      try {
        const start = await fetch("/api/email/upload", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ filename: file.name, mimeType: file.type || "application/octet-stream", size: file.size }),
        }).then((r) => r.json() as Promise<{ id?: string; chunkSize?: number; error?: string }>);
        if (!start.id || !start.chunkSize) throw new Error(start.error ?? "Nahrání se nepodařilo");
        for (let off = 0; off < file.size; off += start.chunkSize) {
          const res = await fetch(`/api/email/upload?id=${start.id}&offset=${off}`, { method: "PUT", body: file.slice(off, off + start.chunkSize) });
          const j = (await res.json()) as { error?: string };
          if (!res.ok) throw new Error(j.error ?? "Nahrání se nepodařilo");
          patch({ progress: Math.min(1, (off + start.chunkSize) / file.size) });
        }
        patch({ id: start.id, progress: 1 });
      } catch (e) {
        patch({ error: e instanceof Error ? e.message : String(e) });
      }
    }
  };

  const removeUpload = (u: Upload) => {
    setUploads((x) => x.filter((y) => y.key !== u.key));
    if (u.id) fetch(`/api/email/upload?id=${u.id}`, { method: "DELETE" }).catch(() => {});
  };

  const submit = () => {
    setError(null);
    if (!identity) return setError(mustPick ? "Vyber, ze které adresy odpověď odejde." : "Vyber odesílací adresu.");
    if (!to.length && !cc.length && !bcc.length) return setError("Doplň příjemce.");
    const bad = [...to, ...cc, ...bcc].find((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
    if (bad) return setError(`Neplatná adresa: ${bad}`);
    if (uploads.some((u) => !u.id && !u.error)) return setError("Počkej, až se nahrají přílohy.");
    if (uploads.some((u) => u.error)) return setError("Některá příloha se nenahrála – odeber ji nebo ji nahraj znovu.");
    if (editor.current?.isEmpty() && !uploads.length && request.mode !== "forward") return setError("Zpráva je prázdná.");
    if (!subject.trim() && !window.confirm("Odeslat bez předmětu?")) return;
    const body = editor.current?.html() ?? "";
    const quote = d.target && (request.mode === "forward" || includeQuote) ? `<br>${quoteOf(d.target, request.mode === "forward")}` : "";
    onSend({
      kind: request.mode === "new" ? "new" : request.mode === "forward" ? "forward" : "reply",
      threadId: request.thread?.id ?? null,
      messageId: d.target?.id ?? null,
      from: identity.email,
      fromOverride: isReply && (unlocked || mustPick),
      to,
      cc,
      bcc,
      subject: subject.trim(),
      html: body.replace(/ data-aio-sig=""/g, ' class="gmail_signature"').replace(/ data-aio-sig/g, ' class="gmail_signature"') + quote,
      uploadIds: uploads.map((u) => u.id!).filter(Boolean),
      forwardAttachments: fwdAtts.filter((a) => a.on && d.target).map((a) => ({ messageId: d.target!.id, attachmentId: a.id, filename: a.filename, mimeType: a.mimeType })),
      statusAfter: statusAfter || null,
    });
  };

  const discard = () => {
    if (!editor.current?.isEmpty() && !window.confirm("Zahodit rozepsaný e-mail?")) return;
    localStorage.removeItem(key);
    for (const u of uploads) if (u.id) fetch(`/api/email/upload?id=${u.id}`, { method: "DELETE" }).catch(() => {});
    onClose();
  };

  return (
    <div
      className={cn("relative -mx-1 flex flex-col gap-0 px-1", dragging && "outline-2 outline-dashed outline-fg/40 rounded-xl")}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          submit();
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        addFiles([...e.dataTransfer.files]);
      }}
    >
      {/* From */}
      <div className="flex min-h-11 items-center gap-2 border-b border-line py-1.5">
        <span className="w-16 shrink-0 text-sm text-muted">Od</span>
        {isReply && resolved?.email && !unlocked ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Lock className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="truncate text-[15px] font-medium md:text-sm">
              {identity?.name ? `${identity.name} <${from}>` : from}
            </span>
            <button
              type="button"
              className="ml-auto shrink-0 text-xs text-muted underline-offset-2 hover:text-fg hover:underline"
              onClick={() => {
                if (window.confirm(`Odpověď má podle vlákna odejít z ${resolved.email} (${resolved.reason})\n\nOpravdu chceš odesílací adresu změnit?`)) setUnlocked(true);
              }}
            >
              Změnit
            </button>
          </div>
        ) : (
          <Select value={from} onChange={(e) => changeFrom(e.target.value)} className="h-9 flex-1 md:h-9">
            {mustPick && !from && <option value="">— vyber adresu —</option>}
            {identities
              .filter((i) => i.verified)
              .map((i) => (
                <option key={i.email} value={i.email}>
                  {i.name ? `${i.name} <${i.email}>` : i.email}
                </option>
              ))}
          </Select>
        )}
      </div>
      {isReply && (mustPick || unlocked) && resolved && (
        <div className="mt-2 flex items-start gap-2 rounded-xl border border-line-strong bg-card px-3 py-2 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{unlocked ? `Pozor: podle vlákna má odpověď odejít z ${resolved.email}.` : resolved.reason}</span>
        </div>
      )}

      <Recipients label="Komu" value={to} onChange={setTo} contacts={contacts} autoFocus={request.mode === "new" || request.mode === "forward"} />
      {showCc ? (
        <>
          <Recipients label="Kopie" value={cc} onChange={setCc} contacts={contacts} />
          <Recipients label="Skrytá" value={bcc} onChange={setBcc} contacts={contacts} />
        </>
      ) : (
        <button type="button" onClick={() => setShowCc(true)} className="self-end py-1 text-xs text-muted hover:text-fg">
          Kopie / skrytá kopie
        </button>
      )}
      <div className="flex min-h-11 items-center gap-2 border-b border-line py-1.5">
        <span className="w-16 shrink-0 text-sm text-muted">Předmět</span>
        <input value={subject} onChange={(e) => setSubject(e.target.value)} className="min-w-0 flex-1 bg-transparent py-1 text-[15px] font-medium outline-none md:text-sm" />
      </div>

      <Editor
        ref={editor}
        initialHtml={initialHtml}
        onChange={saveDraft}
        placeholder="Napiš zprávu…"
        className="mt-3"
        minHeight={200}
        onPasteFiles={(files) => addFiles(files)}
      />

      {/* attachments */}
      {(uploads.length > 0 || fwdAtts.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {fwdAtts.map((a) => (
            <label key={a.id} className={cn("flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm", a.on ? "border-line-strong bg-card" : "border-line text-muted line-through")}>
              <input type="checkbox" checked={a.on} onChange={() => setFwdAtts((x) => x.map((y) => (y.id === a.id ? { ...y, on: !y.on } : y)))} />
              <FileText className="h-4 w-4" />
              <span className="max-w-[12rem] truncate">{a.filename}</span>
              <span className="text-xs text-muted">{fmtSize(a.size)}</span>
            </label>
          ))}
          {uploads.map((u) => (
            <div key={u.key} className={cn("relative flex items-center gap-2 overflow-hidden rounded-xl border bg-card px-3 py-2 text-sm", u.error ? "border-neg" : "border-line-strong")}>
              {!u.id && !u.error && <div className="absolute inset-y-0 left-0 bg-fg/10 transition-[width]" style={{ width: `${u.progress * 100}%` }} />}
              <Paperclip className="relative h-4 w-4" />
              <span className="relative max-w-[12rem] truncate">{u.name}</span>
              <span className={cn("relative text-xs", u.error ? "text-neg" : "text-muted")}>{u.error ?? (u.id ? fmtSize(u.size) : `${Math.round(u.progress * 100)} %`)}</span>
              <button type="button" aria-label={`Odebrat ${u.name}`} onClick={() => removeUpload(u)} className="relative text-muted hover:text-fg">
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {d.target && request.mode !== "forward" && (
        <label className="mt-3 flex items-center gap-2 text-sm text-muted">
          <input type="checkbox" checked={includeQuote} onChange={(e) => setIncludeQuote(e.target.checked)} />
          Připojit původní zprávu ({d.target.from.name ?? d.target.from.email}, {fmtDate(d.target.date)})
        </label>
      )}

      {error && <div className="mt-3 rounded-xl border border-neg px-3 py-2 text-sm text-neg">{error}</div>}

      <div className="sticky bottom-0 -mx-5 mt-4 flex flex-wrap items-center gap-2 border-t border-line bg-bg-elev px-5 pt-3">
        <Button onClick={submit} disabled={!identity}>
          Odeslat
        </Button>
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => {
          addFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }} />
        <Button variant="ghost" size="icon" title="Přiložit soubory" aria-label="Přiložit soubory" onClick={() => fileInput.current?.click()}>
          <Paperclip className="h-5 w-5" />
        </Button>
        {request.mode !== "new" && (
          <Select value={statusAfter} onChange={(e) => setStatusAfter(e.target.value as EmailStatus | "")} className="h-10 w-auto text-sm md:h-10" aria-label="Stav vlákna po odeslání">
            <option value="waiting">Pak: čeká na odpověď</option>
            <option value="resolved">Pak: vyřešeno</option>
            <option value="in_progress">Pak: v řešení</option>
            <option value="">Pak: stav neměnit</option>
          </Select>
        )}
        <span className="hidden text-xs text-subtle md:inline">⌘↵ odeslat</span>
        <Button variant="ghost" className="ml-auto" onClick={discard}>
          Zahodit
        </Button>
      </div>
    </div>
  );
}

export const clearDraft = (r: ComposeRequest) => {
  try {
    localStorage.removeItem(draftKey(r));
  } catch {}
};

