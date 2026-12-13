"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileArchive, FileSpreadsheet, FileText, File as FileIcon, Image as ImageIcon, Music, Video, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AttachmentMeta } from "@/lib/email/types";
import { attachmentUrl } from "./message-frame";

export const fmtSize = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);

type Kind = "image" | "pdf" | "text" | "video" | "audio" | "other";

/** What the browser can show inline. Office files etc. would need a third-party viewer (= sending the file elsewhere), so they are downloaded. */
export function previewKind(a: { mimeType: string; filename: string }): Kind {
  const t = a.mimeType.toLowerCase();
  const ext = a.filename.toLowerCase().split(".").pop() ?? "";
  if (/^image\/(png|jpe?g|gif|webp|bmp|avif)$/.test(t) || ["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif"].includes(ext)) return "image";
  if (t === "application/pdf" || ext === "pdf") return "pdf";
  if (/^text\/(plain|csv)$/.test(t) || ["txt", "csv", "log"].includes(ext)) return "text";
  if (/^video\/(mp4|webm|quicktime)$/.test(t)) return "video";
  if (/^audio\/(mpeg|mp4|ogg|wav|webm|x-m4a)$/.test(t)) return "audio";
  return "other";
}

/** Inline content type the attachment endpoint serves (it only allows safe types). */
function inlineType(a: AttachmentMeta, kind: Kind) {
  if (kind === "pdf") return "application/pdf";
  if (kind === "text") return "text/plain";
  if (kind === "image" && !a.mimeType.startsWith("image/")) {
    const ext = a.filename.toLowerCase().split(".").pop();
    return `image/${ext === "jpg" ? "jpeg" : ext}`;
  }
  return a.mimeType;
}

const ICONS = { image: ImageIcon, video: Video, audio: Music, doc: FileText, sheet: FileSpreadsheet, archive: FileArchive, file: FileIcon };

export function iconKind(a: { mimeType: string; filename: string }): keyof typeof ICONS {
  const k = previewKind(a);
  if (k === "image" || k === "video" || k === "audio") return k;
  if (k === "pdf" || k === "text") return "doc";
  if (/sheet|excel|csv/.test(a.mimeType) || /\.(xlsx?|ods)$/i.test(a.filename)) return "sheet";
  if (/zip|rar|7z|tar|compressed/.test(a.mimeType)) return "archive";
  return "file";
}

/** Attachment chips of one message; a tap opens the preview, images show a thumbnail. */
export function AttachmentList({ messageId, files }: { messageId: string; files: AttachmentMeta[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <div className="mt-3 flex flex-wrap gap-2">
        {files.map((a, i) => {
          const kind = previewKind(a);
          const Icon = ICONS[iconKind(a)];
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => setOpen(i)}
              className="group flex min-w-0 items-center gap-2.5 rounded-xl border border-line bg-card p-2 pr-3 text-left text-sm transition-colors hover:border-line-strong max-w-full sm:max-w-[18rem]"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-bg-elev">
                {kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element -- authenticated API response, not a static asset
                  <img src={attachmentUrl(messageId, { ...a, mimeType: inlineType(a, kind) }, true)} alt="" loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <Icon className="h-5 w-5 text-muted" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{a.filename}</span>
                <span className="block text-xs text-muted">{fmtSize(a.size)}</span>
              </span>
            </button>
          );
        })}
      </div>
      <AttachmentPreview messageId={messageId} files={files} index={open} onIndex={setOpen} />
    </>
  );
}

/** Fits the screen; a tap shows it at full size (scrollable) – the app itself can't be pinch-zoomed. */
function ZoomImage({ src, alt }: { src: string; alt: string }) {
  const [full, setFull] = useState(false);
  return (
    <div className={cn("flex h-full w-full", full ? "overflow-auto" : "items-center justify-center")}>
      {/* eslint-disable-next-line @next/next/no-img-element -- authenticated API response */}
      <img
        src={src}
        alt={alt}
        onClick={() => setFull((v) => !v)}
        className={cn("rounded-lg", full ? "m-auto max-w-none cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in object-contain")}
      />
    </div>
  );
}

function AttachmentPreview({ messageId, files, index, onIndex }: { messageId: string; files: AttachmentMeta[]; index: number | null; onIndex: (i: number | null) => void }) {
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const a = index === null ? null : files[index];
  const close = () => onIndex(null);

  useEffect(() => {
    if (index === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onIndex(null);
      if (e.key === "ArrowRight" && index < files.length - 1) onIndex(index + 1);
      if (e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [index, files.length, onIndex]);

  if (!mounted) return null;
  const kind = a ? previewKind(a) : "other";
  const view = a ? attachmentUrl(messageId, { ...a, mimeType: inlineType(a, kind) }, kind !== "other") : "";
  const download = a ? attachmentUrl(messageId, a, false) : "";
  const Icon = ICONS[a ? iconKind(a) : "file"];

  return createPortal(
    <AnimatePresence>
      {a && (
        <motion.div
          className="fixed inset-0 z-[60] flex flex-col bg-black/90 text-white backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          role="dialog"
          aria-modal="true"
          aria-label={`Náhled: ${a.filename}`}
        >
          <header className="pt-safe flex shrink-0 items-center gap-2 px-3 pb-2 md:px-5 md:pt-4">
            <button type="button" onClick={close} aria-label="Zavřít náhled" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10">
              <X className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{a.filename}</div>
              <div className="text-xs text-white/60">
                {fmtSize(a.size)}
                {files.length > 1 && ` · ${index! + 1} z ${files.length}`}
              </div>
            </div>
            {kind === "pdf" && (
              <a href={view} target="_blank" rel="noreferrer" aria-label="Otevřít v novém okně" title="Otevřít v novém okně" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10">
                <ExternalLink className="h-5 w-5" />
              </a>
            )}
            <a href={download} aria-label="Stáhnout" title="Stáhnout" className="flex h-11 items-center gap-2 rounded-full px-3 text-sm font-medium hover:bg-white/10">
              <Download className="h-5 w-5" /> <span className="hidden sm:inline">Stáhnout</span>
            </a>
          </header>

          <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-[max(env(safe-area-inset-bottom),12px)] md:px-16 md:pb-6" onClick={(e) => e.target === e.currentTarget && close()}>
            {kind === "image" && <ZoomImage key={a.id} src={view} alt={a.filename} />}
            {(kind === "pdf" || kind === "text") && <iframe key={a.id} src={view} title={a.filename} className={cn("h-full w-full max-w-5xl rounded-lg border-0", kind === "text" ? "bg-white" : "bg-neutral-800")} />}
            {kind === "video" && <video key={a.id} src={view} controls playsInline className="max-h-full max-w-full rounded-lg" />}
            {kind === "audio" && <audio key={a.id} src={view} controls className="w-full max-w-md" />}
            {kind === "other" && (
              <div className="flex max-w-sm flex-col items-center text-center">
                <Icon className="mb-4 h-14 w-14 text-white/50" strokeWidth={1.25} />
                <div className="font-semibold">{a.filename}</div>
                <p className="mt-2 text-sm text-white/60">Tento typ souboru nejde zobrazit přímo v aplikaci.</p>
                <a href={download} className="mt-5 inline-flex h-11 items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-black">
                  <Download className="h-4 w-4" /> Stáhnout ({fmtSize(a.size)})
                </a>
              </div>
            )}
            {files.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Předchozí příloha"
                  disabled={index === 0}
                  onClick={() => onIndex(index! - 1)}
                  className="absolute left-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 disabled:opacity-0 md:left-3"
                >
                  <ChevronLeft className="h-6 w-6" />
                </button>
                <button
                  type="button"
                  aria-label="Další příloha"
                  disabled={index === files.length - 1}
                  onClick={() => onIndex(index! + 1)}
                  className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 disabled:opacity-0 md:right-3"
                >
                  <ChevronRight className="h-6 w-6" />
                </button>
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
