-- EM-426 rollback — undoes supabase/migrations/20261214120000_em426_employee_management_final.sql.
-- Run on STAGING first. Nothing that existed before EM-426 is dropped; data written by EM-426 is kept in a backup table
-- before its table goes, so the rollback loses no history.
--
-- Before running: export what the zonal side needs (om_tracking) — the handoff history is kept in the backup tables below.
begin;

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'em426-om-reminders';
  end if;
end $$;

-- keep the tracking history
create table if not exists private.em426_handoffs_backup as table public.hr_request_handoffs with no data;
insert into private.em426_handoffs_backup select * from public.hr_request_handoffs;
create table if not exists private.em426_handoff_events_backup as table public.hr_request_handoff_events with no data;
insert into private.em426_handoff_events_backup select * from public.hr_request_handoff_events;

drop function if exists public.ref_my_person_add(text, text, uuid), public.ref_my_people(), public.ref_people_scope(uuid, text),
  public.mp_new_id_prefill(uuid), public.mp_start_new_id(uuid, uuid), public.mp_vacancies(uuid, uuid),
  public.mp_replacement_draft(uuid, text), public.mp_draft_submit(uuid, integer, text), public.mp_draft_cancel(uuid, text),
  public.om_handoff(uuid, text, text, timestamptz, text, text, uuid, text), public.om_follow_up(uuid, text, text),
  public.om_return(uuid, text), public.om_complete(uuid, text, text, text, timestamptz), public.om_cancel(uuid, text),
  public.om_record_joining(uuid, date), public.om_tracking(uuid, uuid, text), public.om_reminders_run(),
  public.em_hub_report(date, date, uuid, uuid, uuid),
  private.om_log(uuid, text, text, text), private.om_lock(uuid, boolean);

-- the triggers that forbid deletes/updates on these two tables go with them
drop table if exists public.hr_request_handoff_events;
drop table if exists public.hr_request_handoffs;

drop trigger if exists referral_prospects_zz_em426_dedupe on public.referral_prospects;
drop function if exists private.em426_prospect_dedupe();

-- manpower: drafts and replacement links. Drafts become 'cancelled' (kept), then the old status list returns.
update public.manpower_requests set status = 'cancelled', decision_note = coalesce(decision_note, 'EM-426 rollback: draft dropped') where status = 'draft';
alter table public.manpower_requests drop constraint if exists manpower_requests_status_check;
alter table public.manpower_requests add constraint manpower_requests_status_check
  check (status in ('submitted', 'approved', 'rejected', 'filled', 'closed', 'cancelled'));
drop index if exists public.manpower_requests_one_open_replacement;
drop index if exists public.manpower_requests_replaces_idx;
-- the columns stay (no data is destroyed); they are simply unused after the rollback:
--   manpower_requests.replaces_employee_id, manpower_pool.hired_employee_id, manpower_pool.joined_on
-- the extra pool event actions ('new_id', 'joined') stay allowed so existing history rows remain valid.

drop function if exists private.em426_reminder_hours(), private.em426_dhaka(timestamptz), private.em426_norm_mobile(text);
-- the setting 'em426.om_reminder_hours' stays (system_settings rows cannot be deleted); nothing reads it after the rollback.
-- workflow_nudges rows with subject 'em426_om' are harmless markers and are left.
commit;
