import { handle } from "../_lib";
import { CATEGORIES, listThreads, VIEWS, type EmailCategory, type EmailView } from "@/lib/email/service";

export async function GET(req: Request) {
  return handle(req, async (u) => {
    const p = new URL(req.url).searchParams;
    const v = p.get("view") as EmailView | null;
    const c = p.get("category") as EmailCategory | null;
    return listThreads(u.id, {
      view: v && (VIEWS as readonly string[]).includes(v) ? v : "open",
      category: c && (CATEGORIES as readonly string[]).includes(c) ? c : null,
      mailbox: p.get("mailbox"),
      q: p.get("q"),
      unread: p.get("unread") === "1",
      pageToken: p.get("pageToken"),
    });
  });
}
