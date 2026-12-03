"use client";

import { createBrowserClient } from "@supabase/ssr";

/** Public Supabase settings passed down from a server component (both values are safe to expose). */
export type SupabasePublic = { url: string; key: string };

/** Browser Supabase client sharing the session cookies with the server (singleton per page). */
export function supabaseBrowser(cfg: SupabasePublic) {
  return createBrowserClient(cfg.url, cfg.key);
}

export function passkeySupported() {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";
}

/** User closed the system sheet or the ceremony was replaced by another one: not worth an error message. */
export function passkeyCancelled(err: unknown) {
  const e = err as { name?: string; code?: string; cause?: { name?: string } } | null;
  return e?.name === "AbortError" || e?.name === "NotAllowedError" || e?.cause?.name === "NotAllowedError" || e?.code === "ERROR_CEREMONY_ABORTED";
}

/** Czech message for a WebAuthn / Supabase passkey error. */
export function passkeyError(err: unknown): string {
  const e = err as { name?: string; code?: string; message?: string; cause?: { name?: string } } | null;
  const code = e?.code ?? "";
  const msg = e?.message ?? "";
  if (code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" || e?.cause?.name === "InvalidStateError") return "Tenhle passkey už máš u účtu uložený.";
  if (code === "ERROR_INVALID_DOMAIN" || code === "ERROR_INVALID_RP_ID" || e?.cause?.name === "SecurityError")
    return "Passkey na této adrese nefunguje – doména není v Supabase nastavená jako povolená.";
  if (code === "webauthn_challenge_expired") return "Výzva vypršela, zkus to znovu.";
  if (/not found|no.*credential|unknown credential/i.test(msg) || code === "webauthn_credential_not_found")
    return "Tenhle passkey neznáme – přihlas se heslem a passkey si přidej v Nastavení.";
  if (/disabled|not enabled/i.test(msg)) return "Přihlášení přes passkey není v Supabase zapnuté.";
  if (/rate limit/i.test(msg)) return "Moc pokusů za krátkou dobu, zkus to za chvíli znovu.";
  return msg || "Passkey se nepodařilo použít, zkus to znovu.";
}
