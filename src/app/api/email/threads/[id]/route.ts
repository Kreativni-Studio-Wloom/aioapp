import { z } from "zod";
import { handle } from "../../_lib";
import { getThread, setThreadStatus, STATUSES, THREAD_ACTIONS, threadAction } from "@/lib/email/service";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = new URL(req.url).searchParams;
  return handle(req, (u) => getThread(u.id, id, { markRead: p.get("markRead") === "1", historyId: p.get("h") }));
}

const Body = z.union([z.object({ status: z.enum(STATUSES) }), z.object({ action: z.enum(THREAD_ACTIONS) })]);

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(req, async (u) => {
    const body = Body.parse(await req.json());
    return "status" in body ? setThreadStatus(u.id, id, body.status) : threadAction(u.id, id, body.action);
  });
}
