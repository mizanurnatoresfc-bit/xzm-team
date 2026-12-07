-- LOCAL ONLY: stand-in for the staging base the pilot seed expects (an organization + a DEMO-HUB). Not the real DEMO accounts.
begin;
insert into public.organizations (code, name) values ('LOCAL-ORG', 'Local test organization');
with z as (insert into public.zones (organization_id, code, name) select id, 'DEMO-Z', 'DEMO Zone (local stand-in)' from public.organizations where code='LOCAL-ORG' returning id)
insert into public.hubs (zone_id, code, name) select id, 'DEMO-HUB', 'DEMO Hub (local stand-in)' from z;
-- the hub positions staging has (DEMO-hub_manager official, DEMO-rider and DEMO-staff staff)
insert into public.positions (code, name, level, employee_category) values
  ('DEMO-hub_manager', 'Hub Manager', 'hub', 'official'), ('DEMO-rider', 'Rider', 'hub', 'staff'), ('DEMO-staff', 'Staff', 'hub', 'staff')
on conflict do nothing;
commit;
