import { handle } from "../_lib";
import { disconnectAccount } from "@/lib/email/google";

export async function POST(req: Request) {
  return handle(req, async (u) => {
    await disconnectAccount(u.id);
    return { ok: true };
  });
}
