-- New ID uses emergency_contact_phone and the shared alt_mobile field for one optional number.
-- Preserve the installed authorization checks, grants and all other completeness checks.
do $migration$
declare
  original text := pg_get_functiondef('public.hr_application_missing_fields(uuid)'::regprocedure);
  rule text := $rule$if e.emergency_contact_phone is null then v := v || 'emergency_contact'::text; end if;$rule$;
begin
  if strpos(original, rule) > 0 then
    execute replace(original, rule, '');
  elsif strpos(original, 'emergency_contact') > 0 then
    raise exception 'Review changed emergency contact validation before applying';
  end if;
  update public.employee_custom_fields set is_required = false
    where code = 'alt_mobile' and zone_id is null and archived_at is null and is_required;
end
$migration$;
