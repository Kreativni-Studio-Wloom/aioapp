-- Škola (SIS): synchronizace každých 5 minut (rozvrh, termíny, hlídání míst, známky…).
-- Spusť jednou v Supabase → SQL Editor. Předtím nahraď URL produkční appky a CRON_SECRET (stejný jako na Vercelu).
-- Co se v daném běhu opravdu stáhne, rozhoduje appka sama (frekvence v src/lib/sis/service.ts → runDue).
-- Spustit znovu je bezpečné.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  delete from vault.secrets where name in ('sis_sync_url', 'sis_sync_secret');
  perform vault.create_secret('https://aioapp-32dm.vercel.app/api/cron/sis', 'sis_sync_url');
  perform vault.create_secret('SEM_VLOZ_CRON_SECRET', 'sis_sync_secret');
end $$;

-- tabulky SIS čte jen appka; veřejné Supabase API k nim nesmí
alter table public.sis_accounts enable row level security;
alter table public.sis_cache enable row level security;
alter table public.sis_lessons enable row level security;
alter table public.sis_exam_terms enable row level security;
alter table public.sis_results enable row level security;
alter table public.sis_courses enable row level security;
alter table public.sis_course_catalog enable row level security;
alter table public.sis_changes enable row level security;
alter table public.sis_watches enable row level security;
alter table public.sis_actions enable row level security;

create or replace function public.dispatch_sis_sync() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.sis_accounts) then
    return;
  end if;
  perform net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'sis_sync_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'sis_sync_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 300000
  );
end $$;

revoke all on function public.dispatch_sis_sync() from public, anon, authenticated;

select cron.schedule('sis-sync', '*/5 * * * *', 'select public.dispatch_sis_sync()');

-- Kontrola: select * from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'sis-sync') order by start_time desc limit 5;
-- Vypnout:  select cron.unschedule('sis-sync');
