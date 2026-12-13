import { handle } from "../_lib";
import { getAttachment } from "@/lib/email/service";

const SAFE_INLINE = /^(image\/(png|jpe?g|gif|webp|bmp|avif)|application\/pdf|text\/plain|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|wav|webm|x-m4a))$/i;

export async function GET(req: Request) {
  return handle(req, async (u) => {
    const p = new URL(req.url).searchParams;
    const m = p.get("m");
    const a = p.get("a");
    if (!m || !a) throw new Error("Chybí parametry");
    const buf = await getAttachment(u.id, m, a);
    const type = p.get("type") || "application/octet-stream";
    const name = (p.get("name") || "priloha").replace(/[\r\n"]/g, "");
    const inline = p.get("inline") === "1" && SAFE_INLINE.test(type);
    const headers: Record<string, string> = {
      "content-type": inline ? (type === "text/plain" ? "text/plain; charset=utf-8" : type) : "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      "accept-ranges": "bytes",
      // the browser's own PDF viewer needs to run; everything else gets a locked-down CSP
      ...(inline && type === "application/pdf" ? {} : { "content-security-policy": "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'" }),
    };
    // Safari plays video/audio only with byte-range support
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
    if (range && (range[1] || range[2])) {
      const size = buf.length;
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
      return new Response(new Uint8Array(buf.subarray(start, end + 1)), { status: 206, headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}` } });
    }
    return new Response(new Uint8Array(buf), { headers });
  });
}
