import { cache } from "react";
import { requireUser } from "@/lib/auth";
import { getStatus } from "@/lib/sis/service";
import { Empty, LinkButton } from "@/components/ui";

/** Current user + SIS connection status, once per request. */
export const schoolCtx = cache(async () => {
  const user = await requireUser();
  const status = await getStatus(user.id);
  return { user, status, connected: status.connected };
});

export function NotConnected() {
  return (
    <Empty
      title="Připoj SIS"
      action={
        <LinkButton href="/settings#skola" variant="primary">
          Připojit v nastavení
        </LinkButton>
      }
    >
      Rozvrh, zkoušky a výsledky se načtou po zadání přihlašovacích údajů do SIS.
    </Empty>
  );
}
