import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { supabasePublic } from "@/lib/supabase";
import { AuthForm } from "../auth-form";

export const metadata = { title: "Přihlášení" };

const NOTICES: Record<string, string> = {
  link: "Odkaz už neplatí nebo byl otevřený v jiném prohlížeči. Pokud šlo o potvrzení e-mailu, účet je nejspíš potvrzený – zkus se přihlásit.",
  confirmed: "E-mail je potvrzený, můžeš se přihlásit.",
  deleted: "Účet i všechna data jsme smazali. Díky za vyzkoušení AIO.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  if (await getUser()) redirect("/");
  const { next, m } = await searchParams;
  return (
    <AuthForm
      mode="login"
      next={typeof next === "string" ? next : undefined}
      notice={typeof m === "string" ? NOTICES[m] : undefined}
      supabase={supabasePublic()}
    />
  );
}
