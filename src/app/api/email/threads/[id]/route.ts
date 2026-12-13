import { z } from "zod";
import { handle } from "../../_lib";
import { getThread, setThreadStatus, STATUSES, threadAction } from "@/lib/email/service";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(req, (u) => getThread(u.id, id, { markRead: new URL(req.url).searchParams.get("markRead") === "1" }));
}

const Body = z.union([
  z.object({ status: z.enum(STATUSES) }),
  z.object({ action: z.enum(["read", "unread", "star", "unstar", "archive", "inbox", "trash", "untrash", "spam"]) }),
]);

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(req, async (u) => {
    const body = Body.parse(await req.json());
    return "status" in body ? setThreadStatus(u.id, id, body.status) : threadAction(u.id, id, body.action);
  });
}
