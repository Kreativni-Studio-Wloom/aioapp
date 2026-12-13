import { handle } from "../_lib";
import { getAttachment } from "@/lib/email/service";

const SAFE_INLINE = /^(image\/(png|jpe?g|gif|webp|bmp)|application\/pdf|text\/plain)$/i;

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
    return new Response(new Uint8Array(buf), {
      headers: {
        "content-type": inline ? type : "application/octet-stream",
        "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      },
    });
  });
}
