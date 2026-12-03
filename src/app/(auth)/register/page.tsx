import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { supabasePublic } from "@/lib/supabase";
import { AuthForm } from "../auth-form";

export const metadata = { title: "Registrace" };

export default async function RegisterPage() {
  if (await getUser()) redirect("/");
  return <AuthForm mode="register" supabase={supabasePublic()} />;
}
