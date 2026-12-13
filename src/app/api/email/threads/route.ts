import { handle } from "../_lib";
import { listThreads, VIEWS, type EmailView } from "@/lib/email/service";

export async function GET(req: Request) {
  return handle(req, async (u) => {
    const p = new URL(req.url).searchParams;
    const v = p.get("view") as EmailView | null;
    return listThreads(u.id, {
      view: v && (VIEWS as readonly string[]).includes(v) ? v : "open",
      mailbox: p.get("mailbox"),
      q: p.get("q"),
      pageToken: p.get("pageToken"),
    });
  });
}
