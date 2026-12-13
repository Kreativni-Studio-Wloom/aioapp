"use server";

import { requireUser } from "@/lib/auth";
import { getTicketLessons } from "@/lib/sis/service";

/** All occurrences of one ticket for the lesson detail sheet. */
export async function getTicketOccurrences(ticket: string) {
  const user = await requireUser();
  const rows = await getTicketLessons(user.id, String(ticket).slice(0, 64));
  return rows.map((r) => ({ id: r.id, start: r.start.toISOString(), end: r.end.toISOString(), room: r.room, status: r.status }));
}
