"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Bold, Italic, Underline, List, ListOrdered, Link2, Quote, RemoveFormatting, ImagePlus, Strikethrough } from "lucide-react";
import { cn } from "@/lib/utils";

export type EditorHandle = {
  html: () => string;
  setHtml: (html: string) => void;
  focus: () => void;
  /** Replace the content of the [data-aio-sig] block (the signature) */
  setSignature: (html: string) => void;
  isEmpty: () => boolean;
};

const cmd = (name: string, value?: string) => document.execCommand(name, false, value);

/** Rich text editor (contentEditable + a small toolbar). Uncontrolled: read the HTML through the handle. */
export const Editor = forwardRef<EditorHandle, { initialHtml: string; onChange?: () => void; placeholder?: string; className?: string; minHeight?: number; allowImages?: boolean; onPasteFiles?: (files: File[]) => void }>(
  function Editor({ initialHtml, onChange, placeholder, className, minHeight = 180, allowImages, onPasteFiles }, ref) {
    const el = useRef<HTMLDivElement>(null);
    const initial = useRef(initialHtml);

    useEffect(() => {
      if (el.current) el.current.innerHTML = initial.current;
    }, []);

    useImperativeHandle(ref, () => ({
      html: () => el.current?.innerHTML ?? "",
      setHtml: (h) => {
        if (el.current) el.current.innerHTML = h;
      },
      focus: () => {
        const e = el.current;
        if (!e) return;
        e.focus();
        // caret at the very beginning (above the signature), like a mail client
        const range = document.createRange();
        range.setStart(e, 0);
        range.collapse(true);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      },
      setSignature: (h) => {
        const sig = el.current?.querySelector("[data-aio-sig]");
        if (sig) sig.innerHTML = h;
        else if (el.current && h) el.current.insertAdjacentHTML("beforeend", `<div><br></div><div data-aio-sig>${h}</div>`);
      },
      isEmpty: () => {
        const e = el.current;
        if (!e) return true;
        const clone = e.cloneNode(true) as HTMLElement;
        clone.querySelector("[data-aio-sig]")?.remove();
        return !clone.textContent?.trim() && !clone.querySelector("img");
      },
    }));

    const tools: { icon: typeof Bold; label: string; run: () => void }[] = [
      { icon: Bold, label: "Tučně (⌘B)", run: () => cmd("bold") },
      { icon: Italic, label: "Kurzíva (⌘I)", run: () => cmd("italic") },
      { icon: Underline, label: "Podtržení (⌘U)", run: () => cmd("underline") },
      { icon: Strikethrough, label: "Přeškrtnutí", run: () => cmd("strikeThrough") },
      { icon: List, label: "Odrážky", run: () => cmd("insertUnorderedList") },
      { icon: ListOrdered, label: "Číslování", run: () => cmd("insertOrderedList") },
      { icon: Quote, label: "Citace", run: () => cmd("formatBlock", "blockquote") },
      {
        icon: Link2,
        label: "Odkaz",
        run: () => {
          const url = window.prompt("Adresa odkazu (https://…)");
          if (!url) return;
          const href = /^(https?:|mailto:|tel:)/i.test(url) ? url : `https://${url}`;
          if (window.getSelection()?.isCollapsed) cmd("insertHTML", `<a href="${href.replace(/"/g, "&quot;")}">${href.replace(/</g, "&lt;")}</a>`);
          else cmd("createLink", href);
        },
      },
      ...(allowImages
        ? [
            {
              icon: ImagePlus,
              label: "Obrázek z URL",
              run: () => {
                const url = window.prompt("Veřejná adresa obrázku (https://…)");
                if (url && /^https:\/\//i.test(url)) cmd("insertImage", url);
              },
            },
          ]
        : []),
      { icon: RemoveFormatting, label: "Zrušit formátování", run: () => cmd("removeFormat") },
    ];

    return (
      <div className={cn("rounded-xl border border-line bg-bg-elev focus-within:border-fg/40", className)}>
        <div className="flex flex-wrap items-center gap-0.5 border-b border-line px-1.5 py-1">
          {tools.map((t) => (
            <button
              key={t.label}
              type="button"
              title={t.label}
              aria-label={t.label}
              onMouseDown={(e) => {
                e.preventDefault(); // keep the selection in the editor
                t.run();
                onChange?.();
              }}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-card hover:text-fg md:h-8 md:w-8"
            >
              <t.icon className="h-4 w-4" strokeWidth={1.9} />
            </button>
          ))}
        </div>
        <div
          ref={el}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={placeholder ?? "Text zprávy"}
          data-placeholder={placeholder}
          onInput={onChange}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (files.length && onPasteFiles) {
              e.preventDefault();
              onPasteFiles(files);
            }
          }}
          className="email-editor px-3.5 py-3 text-[15px] leading-relaxed outline-none md:text-sm"
          style={{ minHeight }}
        />
      </div>
    );
  },
);
