import { z } from "zod";
import { handle } from "../_lib";
import { getAccount, googleConfigured } from "@/lib/email/google";
import { isMock, mailboxesWithTotal, setMailboxName } from "@/lib/email/service";

export async function GET(req: Request) {
  return handle(req, async (u) => {
    if (isMock()) {
      const { boxes, unread } = await mailboxesWithTotal(u.id);
      return { configured: true, connected: true, account: "mock@gmail.com", mailboxes: boxes, unread };
    }
    const acc = await getAccount(u.id);
    if (!acc) return { configured: googleConfigured(), connected: false, account: null, mailboxes: [], unread: 0 };
    const { boxes, unread } = await mailboxesWithTotal(u.id);
    return { configured: true, connected: true, account: acc.googleEmail, mailboxes: boxes, unread };
  });
}

/** Rename a mailbox in the app: { email, label } (empty label = back to the default name). */
export async function PATCH(req: Request) {
  return handle(req, async (u) => {
    const body = z.object({ email: z.string().min(3), label: z.string().max(40) }).parse(await req.json());
    return setMailboxName(u.id, body.email, body.label);
  });
}
