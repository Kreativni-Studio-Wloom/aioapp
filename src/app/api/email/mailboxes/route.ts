import { handle } from "../_lib";
import { getAccount, googleConfigured } from "@/lib/email/google";
import { isMock, listMailboxes } from "@/lib/email/service";

export async function GET(req: Request) {
  return handle(req, async (u) => {
    if (isMock()) return { configured: true, connected: true, account: "mock@gmail.com", mailboxes: await listMailboxes(u.id) };
    const acc = await getAccount(u.id);
    if (!acc) return { configured: googleConfigured(), connected: false, account: null, mailboxes: [] };
    return { configured: true, connected: true, account: acc.googleEmail, mailboxes: await listMailboxes(u.id) };
  });
}
