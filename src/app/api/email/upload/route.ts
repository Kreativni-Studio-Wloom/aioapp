import { z } from "zod";
import { handle } from "../_lib";
import { appendUpload, deleteUpload, startUpload, UPLOAD_CHUNK } from "@/lib/email/service";

/** POST { filename, mimeType, size } → { id, chunkSize }; then PUT ?id=&offset= with raw chunks. */
export async function POST(req: Request) {
  return handle(req, async (u) => {
    const b = z.object({ filename: z.string().min(1), mimeType: z.string(), size: z.number().int().positive() }).parse(await req.json());
    return { id: await startUpload(u.id, b), chunkSize: UPLOAD_CHUNK };
  });
}

export async function PUT(req: Request) {
  return handle(req, async (u) => {
    const p = new URL(req.url).searchParams;
    const id = z.string().uuid().parse(p.get("id"));
    const offset = z.coerce.number().int().min(0).parse(p.get("offset"));
    const chunk = Buffer.from(await req.arrayBuffer());
    if (chunk.length > UPLOAD_CHUNK) throw new Error("Část je příliš velká");
    return appendUpload(u.id, id, offset, chunk);
  });
}

export async function DELETE(req: Request) {
  return handle(req, async (u) => {
    await deleteUpload(u.id, z.string().uuid().parse(new URL(req.url).searchParams.get("id")));
    return { ok: true };
  });
}
