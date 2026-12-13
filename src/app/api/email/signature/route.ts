import { z } from "zod";
import { handle } from "../_lib";
import { updateSignature } from "@/lib/email/service";

export async function POST(req: Request) {
  return handle(req, async (u) => {
    const b = z.object({ email: z.string().email(), html: z.string().max(10_000), name: z.string().max(120).optional() }).parse(await req.json());
    await updateSignature(u.id, b.email, b.html, b.name);
    return { ok: true };
  });
}
