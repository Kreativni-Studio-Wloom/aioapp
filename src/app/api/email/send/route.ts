import { z } from "zod";
import { handle } from "../_lib";
import { sendEmail, STATUSES } from "@/lib/email/service";

const Body = z.object({
  kind: z.enum(["new", "reply", "forward"]),
  threadId: z.string().nullish(),
  messageId: z.string().nullish(),
  from: z.string().email(),
  fromOverride: z.boolean().optional(),
  to: z.array(z.string()).max(100),
  cc: z.array(z.string()).max(100).optional(),
  bcc: z.array(z.string()).max(100).optional(),
  subject: z.string().max(500),
  html: z.string().max(2_000_000),
  uploadIds: z.array(z.string().uuid()).max(30).optional(),
  forwardAttachments: z.array(z.object({ messageId: z.string(), attachmentId: z.string(), filename: z.string(), mimeType: z.string() })).max(30).optional(),
  statusAfter: z.enum(STATUSES).nullish(),
});

export async function POST(req: Request) {
  return handle(req, async (u) => sendEmail(u.id, { ...Body.parse(await req.json()), source: "app" }));
}
