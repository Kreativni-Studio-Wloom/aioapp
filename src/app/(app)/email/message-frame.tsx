"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { EmailMessage } from "@/lib/email/types";

export const attachmentUrl = (messageId: string, a: { id: string; filename: string; mimeType: string }, inline = false) =>
  `/api/email/attachment?m=${encodeURIComponent(messageId)}&a=${encodeURIComponent(a.id)}&name=${encodeURIComponent(a.filename)}&type=${encodeURIComponent(a.mimeType)}${inline ? "&inline=1" : ""}`;

export const hasRemoteImages = (html: string | null) => !!html && /<img[^>]+src\s*=\s*["']?https?:/i.test(html);
export const hasQuote = (html: string | null) => !!html && /class=["'][^"']*gmail_quote|<blockquote[^>]+type=["']?cite|id=["']?(divRplyFwdMsg|appendonsend)/i.test(html);

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const linkify = (s: string) => escape(s).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1">$1</a>');

/**
 * Renders a message body in a sandboxed iframe: no scripts, links open in a new tab, remote images
 * blocked until allowed (tracking pixels), inline cid: images served by our attachment endpoint.
 */
export function MessageFrame({ message, allowImages, showQuote }: { message: EmailMessage; allowImages: boolean; showQuote: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(80);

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
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${img}; style-src 'unsafe-inline'${allowImages ? " https:" : ""}; font-src data:${allowImages ? " https:" : ""}">
<style>
html,body{margin:0;padding:0;background:#fff;color:#111}
body{font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;word-wrap:break-word;overflow-wrap:anywhere;padding:16px}
img{max-width:100%;height:auto}
table{max-width:100%}
pre{white-space:pre-wrap}
a{color:#0b57d0}
blockquote{margin:0 0 0 .8ex;border-left:2px solid #ddd;padding-left:1ex;color:#555}
${showQuote ? "" : ".gmail_quote,blockquote[type=cite],#divRplyFwdMsg,#divRplyFwdMsg ~ *,#appendonsend ~ *{display:none!important}"}
</style></head><body>${body}</body></html>`;
  }, [message, allowImages, showQuote]);

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let ro: ResizeObserver | null = null;
    const measure = () => {
      const doc = frame.contentDocument;
      if (!doc?.documentElement) return;
      setHeight(Math.max(40, doc.documentElement.scrollHeight));
    };
    const onLoad = () => {
      measure();
      const doc = frame.contentDocument;
      if (doc?.body) {
        ro = new ResizeObserver(measure);
        ro.observe(doc.body);
      }
      // images load after the document
      doc?.querySelectorAll("img").forEach((i) => i.addEventListener("load", measure));
    };
    frame.addEventListener("load", onLoad);
    return () => {
      frame.removeEventListener("load", onLoad);
      ro?.disconnect();
    };
  }, [srcDoc]);

  return (
    <iframe
      ref={ref}
      title="Obsah e-mailu"
      srcDoc={srcDoc}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      className="block w-full rounded-xl border border-line bg-white"
      style={{ height }}
    />
  );
}
