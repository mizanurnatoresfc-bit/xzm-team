-- EM-358 Phase 2 (#370, Claude backend): the New ID application's notifications, on the existing notifications table
-- (bell on the web; phone push through the existing push-send pipeline, which sends every new notifications row).
--
-- Already there and unchanged: the decision (approved with the official ID, or rejected) goes to the preparer
-- through hr_request_decide (high priority). Added here, as triggers so no large function body is copied again:
--   1. an ID CREATE request is sent  → the preparer: "Application submitted · HR-00042 — waiting for approval"
--                                    → every active approver of that zone / hub (hr.request.approve): "Waiting for approval"
--   2. an application is returned    → the preparer: "Returned for correction", with the reviewer's note, linked to the form
-- Bodies carry the request number and the hub only: no applicant name, phone or NID leaves the database in a push.

create or replace function private.em358_notify_request() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_hub text := (select h.name from public.hubs h where h.id = new.hub_id);
  u uuid;
begin
  if new.kind <> 'id_create' then return new; end if;
  -- a receipt for the preparer (private.notify_p leaves out the caller, who is the preparer here, so it is written directly)
  insert into public.notifications (profile_id, title, body, link, kind, priority)
  values (new.submitted_by, 'আবেদন জমা হয়েছে · ' || new.request_no,
          'নতুন আইডি' || coalesce(' · ' || v_hub, '') || ' — জোনাল অনুমোদনের অপেক্ষায়',
          '/app/employee/id-files/new/' || new.employee_id, 'new_id', 'normal');
  for u in select p.profile_id from private.profiles_with_perm('hr.request.approve', new.zone_id, new.hub_id) p loop
    if u is distinct from new.submitted_by then
      perform private.notify_p(u, 'অনুমোদনের অপেক্ষায়: নতুন আইডি · ' || new.request_no, coalesce(v_hub, ''),
        '/app/zonal/requests?id=' || new.id, 'new_id', 'high');
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists hr_requests_em358_notify on public.hr_requests;
create trigger hr_requests_em358_notify after insert on public.hr_requests
  for each row execute function private.em358_notify_request();

create or replace function private.em358_notify_returned() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'returned' and old.status is distinct from 'returned' and new.created_by is not null then
    perform private.notify_p(new.created_by, 'সংশোধনের জন্য ফেরত এসেছে: নতুন আইডির আবেদন',
      left(coalesce(new.review_note, ''), 160), '/app/employee/id-files/new/' || new.employee_id, 'new_id', 'high');
  end if;
  return new;
end $$;

drop trigger if exists employee_applications_em358_returned on public.employee_applications;
create trigger employee_applications_em358_returned after update of status on public.employee_applications
  for each row execute function private.em358_notify_returned();

revoke all on function private.em358_notify_request() from public, anon, authenticated;
revoke all on function private.em358_notify_returned() from public, anon, authenticated;
