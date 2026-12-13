/**
 * Turns on row level security for tables only the app may read (SIS data, rest alarms), so the public
 * Supabase API (anon key) can't read them. The app connects as the table owner and is not affected.
 * Run by scripts/setup-prod-db.sh after `drizzle-kit push`; safe to run again.
 *   DATABASE_URL=… npx tsx scripts/enable-rls.ts
 */
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Chybí DATABASE_URL.");
  process.exit(1);
}
const sql = postgres(url, { max: 1, prepare: false });

async function main() {
  const tables = await sql<{ name: string }[]>`
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
      and (c.relname like 'sis\\_%' or c.relname = 'rest_alarms')`;
  for (const { name } of tables) await sql.unsafe(`alter table public."${name.replace(/"/g, '""')}" enable row level security`);
  const [{ open }] = await sql<{ open: number }[]>`
    select count(*)::int as open from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity and c.relname like 'sis\\_%'`;
  console.log(`RLS zapnuto u ${tables.length} tabulek${open ? `, POZOR: ${open} tabulek sis_* stále bez RLS` : ""}.`);
  await sql.end();
  if (open) process.exit(1);
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await sql.end();
  process.exit(1);
});
