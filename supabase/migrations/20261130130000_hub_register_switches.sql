-- =====================================================================
-- Hub registers — one global on/off switch per register (all hubs together)
--
--   "চালু" (on)  : the register can be written on /app/hub-registers
--   "শীঘ্রই" (off): the card says "coming soon" and the register's writing page shows the same words
--
-- Stored as ONE row of public.system_settings (key 'hub_registers.switches'), so there is no new table.
-- Everybody signed in may READ the switches (the page must know what to show); only a person who holds
-- system.settings.configure may CHANGE one. This is a display switch: it decides what the register pages show.
-- It does not change the database rules of the registers themselves.
-- Defaults (a missing key = today's behaviour): delivery_cash off, hub_expense off, the other three on.
-- =====================================================================

create or replace function private.hub_register_switch_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select '{"delivery_cash": false, "pickup_return": true, "pending_return": true, "attendance": true, "hub_expense": false}'::jsonb
$$;

create or replace function public.hub_register_switches() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare stored jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select s.value into stored from public.system_settings s where s.key = 'hub_registers.switches';
  -- only the five known keys, only real booleans; anything else falls back to the default
  return (select jsonb_object_agg(d.key,
            case when jsonb_typeof(stored -> d.key) = 'boolean' then stored -> d.key else d.value end)
          from jsonb_each(private.hub_register_switch_defaults()) d);
end $$;

create or replace function public.hub_register_switch_set(p_kind text, p_on boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare next_value jsonb;
begin
  if auth.uid() is null
     or not coalesce(private.has_permission('system.settings.configure'), false) then
    raise exception 'You may not change the register switches' using errcode = '42501';
  end if;
  if p_kind is null or not (private.hub_register_switch_defaults() ? p_kind) then
    raise exception 'Unknown register' using errcode = '22023';
  end if;
  if p_on is null then raise exception 'Choose on or off' using errcode = '22023'; end if;

  next_value := public.hub_register_switches() || jsonb_build_object(p_kind, p_on);
  insert into public.system_settings (key, value, description, created_by, updated_by)
    values ('hub_registers.switches', next_value, 'Hub registers: on (live) / off (coming soon) per register, all hubs together', auth.uid(), auth.uid())
    on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  return next_value;
end $$;

revoke all on function private.hub_register_switch_defaults() from public, anon;
revoke all on function public.hub_register_switches() from public, anon;
revoke all on function public.hub_register_switch_set(text, boolean) from public, anon;
grant execute on function public.hub_register_switches() to authenticated;
grant execute on function public.hub_register_switch_set(text, boolean) to authenticated;
