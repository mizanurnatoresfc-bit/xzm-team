-- Skip unchanged automatic holds so each scheduled retry does not produce another audit event.
-- Changed and reopened holds still update the row and produce the existing audit event.
create or replace function private.wf_hold_set(p_kind text, p_hub uuid, p_date date, p_reason text, p_total integer, p_gap_count integer, p_gaps jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare h public.wf_auto_holds; v_zone uuid := private.hub_zone(p_hub); v_new boolean; m uuid; v_names text; v_body text; v_link text; v_title text;
begin
  select * into h from public.wf_auto_holds where kind = p_kind and hub_id = p_hub and work_date = p_date for update;
  v_new := h.id is null or h.resolved_at is not null;
  insert into public.wf_auto_holds (kind, hub_id, zone_id, work_date, reason, gap_count, total, gaps)
  values (p_kind, p_hub, v_zone, p_date, p_reason, p_gap_count, p_total, coalesce((select jsonb_agg(x) from (select x from jsonb_array_elements(p_gaps) x limit 12) q), '[]'::jsonb))
  on conflict (kind, hub_id, work_date) do update set reason = excluded.reason, gap_count = excluded.gap_count, total = excluded.total, gaps = excluded.gaps,
    held_at = case when public.wf_auto_holds.resolved_at is not null then now() else public.wf_auto_holds.held_at end, resolved_at = null
    where public.wf_auto_holds.resolved_at is not null
       or (public.wf_auto_holds.reason, public.wf_auto_holds.gap_count, public.wf_auto_holds.total, public.wf_auto_holds.gaps)
          is distinct from (excluded.reason, excluded.gap_count, excluded.total, excluded.gaps);
  if v_new then
    select string_agg(x ->> 'name', ', ') into v_names from (select x from jsonb_array_elements(p_gaps) x limit 5) q;
    v_title := case p_kind when 'morning' then 'সকালের জনবল জমা আটকে আছে' else 'দৈনিক হাজিরা খাতা জমা আটকে আছে' end;
    v_body := coalesce(private.hub_name(p_hub), '') || ' · ' || to_char(p_date, 'DD-MM-YYYY') || ' — '
      || case when p_reason = 'empty' then 'কিছুই লেখা হয়নি' else p_gap_count || ' জনের হাজিরা অসম্পূর্ণ' || coalesce(' (' || v_names || ')', '') end
      || case p_kind when 'morning' then '। সময় শেষ হয়েছে।'
           else '। অসম্পূর্ণ হাজিরা সার্ভার জমা দেয় না — হাব ম্যানেজার পূরণ করে জমা দিন।' end;
    if p_kind = 'morning' then
      for m in select * from private.wf_role_zone_managers(v_zone) loop
        perform private.notify(m, v_title, v_body, '/app/routes?tab=morning&zone=' || v_zone::text, 'wf_morning');
      end loop;
      for m in select * from private.wf_role_hub_managers(p_hub)
        except select * from private.wf_role_zone_managers(v_zone) loop
        perform private.notify(m, v_title, v_body, '/app?morningHub=' || p_hub::text, 'wf_morning');
      end loop;
    else
      v_link := '/app/attendance?view=hub&tab=final&hub=' || p_hub::text || '&date=' || p_date::text;
      for m in select * from private.wf_role_hub_managers(p_hub) union select * from private.wf_role_zone_managers(v_zone) loop
        perform private.notify(m, v_title, v_body, v_link, 'attendance_gap');
      end loop;
    end if;
  end if;
  return v_new;
end $$;
