import { handle } from "../_lib";
import { mailState } from "@/lib/email/service";

/** Cheap change check for background refresh: the mailbox history id (1 Gmail quota unit, cached 2 s). */
export async function GET(req: Request) {
  return handle(req, (u) => mailState(u.id));
}
