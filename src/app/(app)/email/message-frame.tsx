"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EmailMessage } from "@/lib/email/types";

export const attachmentUrl = (messageId: string, a: { id: string; filename: string; mimeType: string }, inline = false) =>
  `/api/email/attachment?m=${encodeURIComponent(messageId)}&a=${encodeURIComponent(a.id)}&name=${encodeURIComponent(a.filename)}&type=${encodeURIComponent(a.mimeType)}${inline ? "&inline=1" : ""}`;

export const hasRemoteImages = (html: string | null) => !!html && /<img[^>]+src\s*=\s*["']?https?:/i.test(html);

const QUOTE_SELECTOR = ".gmail_quote,blockquote[type=cite],#divRplyFwdMsg,#appendonsend,.moz-cite-prefix,.yahoo_quoted";
const FORWARD_RE = /(Forwarded message|Přeposlaná zpráva|Preposlaná správa|Weitergeleitete Nachricht|Původní zpráva|Original Message)/i;

/**
 * Whether the quoted part of a reply can be folded away. Not for forwarded mail and not when the
 * message has (almost) nothing outside the quote – folding would hide the whole e-mail.
 */
export function collapsibleQuote(html: string | null): boolean {
  if (!html || typeof DOMParser === "undefined") return false;
  if (!/gmail_quote|type=["']?cite|divRplyFwdMsg|appendonsend|moz-cite-prefix|yahoo_quoted/i.test(html)) return false;
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const quotes = [...doc.querySelectorAll(QUOTE_SELECTOR)];
    if (!quotes.length) return false;
    if (quotes.some((q) => FORWARD_RE.test((q.textContent ?? "").slice(0, 400)))) return false;
    // everything after Outlook's reply header is the quote as well
    for (const q of doc.querySelectorAll("#divRplyFwdMsg,#appendonsend")) {
      let n = q.nextSibling;
      while (n) {
        const next = n.nextSibling;
        n.parentNode?.removeChild(n);
        n = next;
      }
    }
    quotes.forEach((q) => q.remove());
    const rest = (doc.body.textContent ?? "").replace(/\s+/g, "");
    return rest.length > 1 || !!doc.body.querySelector("img");
  } catch {
    return false;
  }
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const linkify = (s: string) => escape(s).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1">$1</a>');

/**
 * Renders a message body in a sandboxed iframe: no scripts, links open in a new tab, remote images
 * blocked until allowed (tracking pixels), inline cid: images served by our attachment endpoint.
 * Newsletters wider than the screen are scaled down to fit (the app itself can't be zoomed), and
 * the frame grows with its content so nothing is cut off.
 */
export function MessageFrame({ message, allowImages, showQuote, collapsible }: { message: EmailMessage; allowImages: boolean; showQuote: boolean; collapsible: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(120);
  const cleanup = useRef<(() => void) | null>(null);

  const srcDoc = useMemo(() => {
    const origin = typeof window === "undefined" ? "" : window.location.origin;
    let body: string;
    if (message.html) {
      body = message.html.replace(/cid:([^"'\s)>]+)/gi, (m, cid: string) => {
        const a = message.attachments.find((x) => x.contentId && x.contentId.toLowerCase() === decodeURIComponent(cid).toLowerCase());
        return a ? `${origin}${attachmentUrl(message.id, a, true)}` : m;
      });
    } else {
      body = `<div style="white-space:pre-wrap">${linkify(message.text ?? message.snippet)}</div>`;
    }
    const img = allowImages ? `${origin} https: http: data:` : `${origin} data:`;
    const hideQuote = collapsible && !showQuote;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${img}; style-src 'unsafe-inline'${allowImages ? " https:" : ""}; font-src data:${allowImages ? " https:" : ""}">
<style>
html,body{margin:0;padding:0;background:#fff;color:#111;height:auto!important;min-height:0!important}
html{overflow-y:hidden;overflow-x:auto;-webkit-text-size-adjust:100%}
body{font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;word-wrap:break-word;overflow-wrap:anywhere;padding:14px 16px;box-sizing:border-box}
img{max-width:100%;height:auto}
pre{white-space:pre-wrap}
a{color:#0b57d0}
blockquote{margin:0 0 0 .8ex;border-left:2px solid #ddd;padding-left:1ex;color:#555}
${hideQuote ? `${QUOTE_SELECTOR},#divRplyFwdMsg ~ *,#appendonsend ~ *{display:none!important}` : ""}
</style></head><body><div id="aio-root">${body}</div></body></html>`;
  }, [message, allowImages, showQuote, collapsible]);

  /** Fit wide mail to the frame width, then size the frame to the content. */
  const layout = useCallback(() => {
    const frame = ref.current;
    const doc = frame?.contentDocument;
    const root = doc?.getElementById("aio-root");
    if (!frame || !doc?.body || !root) return;
    const avail = frame.clientWidth;
    root.style.zoom = "1";
    const natural = Math.max(root.scrollWidth + 32, doc.documentElement.scrollWidth);
    const scale = natural > avail + 2 ? Math.max(0.45, avail / natural) : 1;
    root.style.zoom = String(scale);
    setHeight(Math.ceil(Math.max(40, doc.documentElement.scrollHeight, doc.body.scrollHeight)));
  }, []);

  const onLoad = useCallback(() => {
    cleanup.current?.();
    const frame = ref.current;
    const doc = frame?.contentDocument;
    if (!frame || !doc) return;
    layout();
    const ro = new ResizeObserver(() => layout());
    if (doc.body) ro.observe(doc.body);
    ro.observe(frame);
    // images and web fonts arrive after the document
    const imgs = [...doc.querySelectorAll("img")];
    imgs.forEach((i) => i.addEventListener("load", layout));
    doc.fonts?.ready.then(layout).catch(() => {});
    // the app can't be zoomed: block pinch-zoom inside the mail too (it is scaled to fit instead)
    const noPinch = (e: Event) => e.preventDefault();
    doc.addEventListener("gesturestart", noPinch);
    const timers = [setTimeout(layout, 300), setTimeout(layout, 1200)];
    cleanup.current = () => {
      ro.disconnect();
      imgs.forEach((i) => i.removeEventListener("load", layout));
      doc.removeEventListener("gesturestart", noPinch);
      timers.forEach(clearTimeout);
    };
  }, [layout]);

  useEffect(() => () => cleanup.current?.(), []);

  // srcdoc may finish loading before React attaches the listener (cached mail): catch up
  useEffect(() => {
    const doc = ref.current?.contentDocument;
    if (doc?.readyState === "complete" && doc.getElementById("aio-root")) onLoad();
  }, [srcDoc, onLoad]);

  return (
    <iframe
      ref={ref}
      title="Obsah e-mailu"
      srcDoc={srcDoc}
      onLoad={onLoad}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      className="block w-full rounded-xl border border-line bg-white"
      style={{ height }}
    />
  );
}
