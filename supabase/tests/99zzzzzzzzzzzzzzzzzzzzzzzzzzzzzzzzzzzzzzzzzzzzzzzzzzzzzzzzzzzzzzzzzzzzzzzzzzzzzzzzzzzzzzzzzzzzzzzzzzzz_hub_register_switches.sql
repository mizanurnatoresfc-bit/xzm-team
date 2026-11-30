-- Hub registers: one global on/off switch per register (migration 20261130130000_hub_register_switches.sql)
begin;
select tests.fixture();
create function tests.sw_state(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlstate; end $$;
select tests.logout();
delete from public.system_settings where key = 'hub_registers.switches';

-- everyone signed in reads the switches; with nothing stored they are today's behaviour
select tests.login(tests.id('hub_mgr'));
select tests.ok(public.hub_register_switches() = '{"delivery_cash": false, "pickup_return": true, "pending_return": true, "attendance": true, "hub_expense": false}'::jsonb,
  'with nothing stored the switches are today''s behaviour (delivery and expense off, the other three on)');
select tests.login_anon();
select tests.ok(tests.sw_state('select public.hub_register_switches()') = '42501', 'a signed-out visitor cannot read the switches');

-- only a person with system.settings.configure may change one
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.sw_state($$select public.hub_register_switch_set('delivery_cash', true)$$) = '42501', 'a hub manager cannot change a switch');
select tests.login(tests.id('zonal_a'));
select tests.ok(tests.sw_state($$select public.hub_register_switch_set('delivery_cash', true)$$) = '42501', 'a zonal manager cannot change a switch');
select tests.login(tests.id('super'));
select tests.ok((public.hub_register_switch_set('delivery_cash', true) ->> 'delivery_cash')::boolean, 'the super admin switches delivery_cash on');
select tests.ok(public.hub_register_switches() = '{"delivery_cash": true, "pickup_return": true, "pending_return": true, "attendance": true, "hub_expense": false}'::jsonb,
  'only that register changed');
select tests.ok(not (public.hub_register_switch_set('attendance', false) ->> 'attendance')::boolean, 'attendance can be switched off');
select tests.login(tests.id('hub_mgr'));
select tests.ok(not (public.hub_register_switches() ->> 'attendance')::boolean and (public.hub_register_switches() ->> 'delivery_cash')::boolean,
  'a hub manager reads the new state: the same for every hub');
select tests.login(tests.id('super'));
select tests.ok(tests.sw_state($$select public.hub_register_switch_set('nonsense', true)$$) = '22023', 'an unknown register is refused');
select tests.ok(tests.sw_state($$select public.hub_register_switch_set('attendance', null)$$) = '22023', 'on/off must be chosen');
select tests.logout();
select tests.ok((select count(*) from public.system_settings where key = 'hub_registers.switches') = 1, 'one settings row holds all switches');
update public.system_settings set value = '{"attendance": "yes", "junk": 1, "pickup_return": false}' where key = 'hub_registers.switches';
select tests.login(tests.id('hub_mgr'));
select tests.ok(public.hub_register_switches() = '{"delivery_cash": false, "pickup_return": false, "pending_return": true, "attendance": true, "hub_expense": false}'::jsonb,
  'a damaged stored value falls back to the defaults key by key and never leaks unknown keys');
select tests.logout();
rollback;
