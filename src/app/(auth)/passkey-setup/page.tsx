import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { supabasePublic } from "@/lib/supabase";
import { PasskeySetup } from "@/components/passkeys";

export const metadata = { title: "Passkey" };

export default async function PasskeySetupPage() {
  await requireUser();
  const supabase = supabasePublic();
  if (!supabase) redirect("/");
  return <PasskeySetup supabase={supabase} />;
}
