-- Push "Pauza skončila" přesně na konci pauzy (i se zamčeným telefonem).
-- Spusť jednou v Supabase → SQL Editor, AŽ po `npm run db:setup:prod` (musí existovat tabulka rest_alarms).
-- Předtím nahraď obě hodnoty v kroku 2: URL produkční appky a CRON_SECRET (stejný jako na Vercelu).
-- Spustit znovu je bezpečné (všechno se jen přepíše).

-- 1) rozšíření: plánovač (pg_cron) a HTTP z databáze (pg_net)
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 2) adresa a tajný klíč do Vaultu (ne do kódu funkce)
do $$
begin
  delete from vault.secrets where name in ('rest_push_url', 'rest_push_secret');
  perform vault.create_secret('https://aioapp-32dm.vercel.app/api/cron/rest', 'rest_push_url');
  perform vault.create_secret('SEM_VLOZ_CRON_SECRET', 'rest_push_secret');
end $$;

-- tabulku čte jen appka (přímé spojení jako vlastník); veřejné Supabase API k ní nesmí
alter table public.rest_alarms enable row level security;

-- 3) každou vteřinu: zaber pauzy, které právě končí, a pošli je appce k odeslání pushe.
--    500 ms předstih vyrovnává cestu přes Vercel a Apple, aby push přišel co nejblíž nule.
create or replace function public.dispatch_rest_alarms() returns void
language plpgsql security definer set search_path = public as $$
declare
  ids uuid[];
begin
  with due as (
    update public.rest_alarms
       set dispatched_at = now()
     where dispatched_at is null
       and fire_at <= now() + interval '500 milliseconds'
    returning user_id
  )
  select array_agg(user_id) into ids from due;

  if ids is null then
    return;
  end if;

  perform net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'rest_push_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'rest_push_secret')
    ),
    body := jsonb_build_object('users', to_jsonb(ids)),
    timeout_milliseconds := 10000
  );
end $$;

revoke all on function public.dispatch_rest_alarms() from public, anon, authenticated;

select cron.schedule('rest-push', '1 seconds', 'select public.dispatch_rest_alarms()');

-- Kontrola: select * from cron.job_run_details order by start_time desc limit 5;
--           select status_code, content from net._http_response order by created desc limit 5;
-- Vypnout:  select cron.unschedule('rest-push');
