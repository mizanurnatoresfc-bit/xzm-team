-- ROUTE-FINAL-01: submit lock, take back, status messages, the clock (reminders / auto-send / approval alert), backup rider GPS check-in.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into public.wf_att_policy (zone_id, morning_open, morning_cutoff, morning_extra) values (tests.id('zone_a'), '00:00', '23:59:59', 0);
update public.hubs set latitude = 24.3745, longitude = 88.6042 where id in (tests.id('hub_a1'), tests.id('hub_a2'));
insert into tests.ids values ('backup_login', tests.make_user('backup@test.local', 'Backup Login')), ('other_login', tests.make_user('other@test.local', 'Other Login'));
insert into tests.ids values
  ('r1', tests.active_employee('Route Rider', '891', tests.id('hub_a1'), '01711000891', '8910000000', 15000, tests.id('rider_login'))),
  ('cc', tests.active_employee('Backup Rider', '892', tests.id('hub_a1'), '01711000892', '8920000000', 15000, tests.id('backup_login'))),
  ('r3', tests.active_employee('Third Rider', '893', tests.id('hub_a1'), '01711000893', '8930000000', 15000, tests.id('other_login'))),
  ('a2r', tests.active_employee('Hub Two Rider', '894', tests.id('hub_a2'), '01711000894', '8940000000'));
select tests.grant_role(tests.id('rider_login'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('backup_login'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('other_login'), 'rider', 'hub', null, tests.id('hub_a1'));
-- check-in is a Super Admin decision; this test gives it to the rider role inside the transaction only
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r, public.permissions p where r.code = 'rider' and p.code = 'ops.route_visit.create' on conflict do nothing;
create function tests.stop1() returns uuid language sql security definer set search_path = '' as
  $$ select s.id from public.hub_route_stops s join public.hub_routes r on r.id = s.route_id where r.name = 'Town East' and r.archived_at is null and s.archived_at is null order by s.seq limit 1 $$;
grant execute on function tests.stop1() to authenticated;

select tests.login(tests.id('zonal_a'));
insert into tests.ids select 'route1', public.route_save(jsonb_build_object('hub_id', tests.id('hub_a1'), 'name', 'Town East',
  'stops', jsonb_build_array(jsonb_build_object('name', 'Kazla', 'lat', 24.3640, 'lng', 88.6290))));
insert into tests.ids select 'route2', public.route_save(jsonb_build_object('hub_id', tests.id('hub_a1'), 'name', 'Town West', 'stops', '[{"name":"Upashahar"}]'::jsonb));
select public.route_riders_set(tests.id('route1'), array[tests.id('r1')]);
select public.route_riders_set(tests.id('route2'), array[tests.id('cc')]);

-- ---------------------------------------------------------------- the zone's clock
select tests.throws(format($$select public.route_plan_rules_save(%L, '{"due":"9am"}')$$, tests.id('zone_a')), 'a due time is HH:MM', '22023');
select tests.throws(format($$select public.route_plan_rules_save(%L, '{"approve_min":1}')$$, tests.id('zone_a')), 'approval wait has limits', '22023');
select tests.ok((select r ->> 'due' = '09:30' and not (r ->> 'auto_send')::boolean and (r ->> 'approve_min')::int = 20
                   from public.route_plan_rules_save(tests.id('zone_a'), '{"due":"09:30","approve_min":20}') r), 'the zone sets the due time and the approval wait');
select tests.ok((select (r ->> 'avg_days')::int = 14 and r ->> 'due' = '09:30' from public.route_plan_rules_save(tests.id('zone_a'), '{"avg_days":14}') r), 'saving another rule keeps the due time');
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.route_plan_rules_save(%L, '{"due":"10:00"}')$$, tests.id('zone_a')), 'the hub manager cannot change the clock', '42501');

-- ---------------------------------------------------------------- morning input: r1 absent, the backup is here
select public.wf_morning_submit(tests.id('hub_a1'), null, jsonb_build_array(
  jsonb_build_object('employee_id', tests.id('r1'), 'state', 'absent'), jsonb_build_object('employee_id', tests.id('cc'), 'state', 'present'),
  jsonb_build_object('employee_id', tests.id('r3'), 'state', 'present')));

-- ---------------------------------------------------------------- send = lock
insert into tests.ids select 'plan', public.route_plan_save(tests.id('hub_a1'), current_date, jsonb_build_object('arrived', 70, 'people', jsonb_build_array(
  jsonb_build_object('employee_id', tests.id('r1'), 'present', false, 'parcels', 0),
  jsonb_build_object('employee_id', tests.id('cc'), 'parcels', 70, 'detail', jsonb_build_array(
    jsonb_build_object('route_id', tests.id('route2'), 'parcels', 30), jsonb_build_object('route_id', tests.id('route1'), 'parcels', 40, 'for', tests.id('r1')))))), true);
select tests.ok((select status = 'sent' from public.route_day_plans where id = tests.id('plan')), 'the hub manager sends the plan');
select tests.ok((select l ->> 'locked' = 'true' and (l ->> 'can_recall')::boolean and l -> 'events' -> 0 ->> 'kind' = 'submitted'
                   from public.route_plan_timeline(tests.id('hub_a1')) l), 'the timeline: locked for the manager, can take back, "submitted" in the history');
select tests.throws(format($$select public.route_plan_save(%L, current_date, '{"arrived":80}')$$, tests.id('hub_a1')), 'the manager cannot change a sent plan', '55000');
select tests.throws(format($$select public.route_plan_save(%L, current_date, '{}', true)$$, tests.id('hub_a1')), 'nor send it again', '55000');
select tests.logout();
select tests.ok((select count(*) = 1 from public.notifications where profile_id = tests.id('zonal_a') and kind = 'route_plan' and title like '%অনুমোদনের অপেক্ষায়%'),
  'the zonal manager is told a plan waits');
select tests.login(tests.id('other_login'));
select tests.throws(format($$select public.route_plan_recall(%L)$$, tests.id('plan')), 'a rider cannot take the plan back', '42501');

-- ---------------------------------------------------------------- take back, change, send again
select tests.login(tests.id('hub_mgr'));
select public.route_plan_recall(tests.id('plan'), 'one more parcel came');
select tests.ok((select status = 'draft' from public.route_day_plans where id = tests.id('plan')), 'taken back to a draft');
select tests.throws(format($$select public.route_plan_recall(%L)$$, tests.id('plan')), 'a draft cannot be taken back again', '22023');
select tests.ok((select l -> 'events' -> 0 ->> 'kind' = 'recalled' and l -> 'events' -> 0 ->> 'note' = 'one more parcel came' and l -> 'events' -> 0 ->> 'by' = 'Hub A1 Mgr'
                   from public.route_plan_timeline(tests.id('hub_a1')) l), 'the history says who took it back and why');
select public.route_plan_save(tests.id('hub_a1'), current_date, jsonb_build_object('arrived', 71), true);
select tests.ok((select arrived = 71 and status = 'sent' from public.route_day_plans where id = tests.id('plan')), 'changed and sent again');

-- ---------------------------------------------------------------- the approver may still correct, send back, approve
select tests.login(tests.id('zonal_a'));
select public.route_plan_save(tests.id('hub_a1'), current_date, jsonb_build_object('note', 'checked by zone'));
select tests.ok((select note = 'checked by zone' and status = 'sent' from public.route_day_plans where id = tests.id('plan')), 'the zonal manager can correct a sent plan');
select tests.ok((select not (l ->> 'locked')::boolean from public.route_plan_timeline(tests.id('hub_a1')) l), 'and it is not locked for them');
select public.route_plan_decide(tests.id('plan'), false, 'write the pickups');
select tests.logout();
select tests.ok((select count(*) = 1 from public.route_plan_events where plan_id = tests.id('plan') and kind = 'sent_back' and note = 'write the pickups'), 'sent back is in the history');
select tests.ok((select count(*) = 1 from public.notifications where profile_id = tests.id('hub_mgr') and title = 'রুট প্ল্যান ফেরত এসেছে'), 'and the hub manager is told');
select tests.login(tests.id('hub_mgr'));
select public.route_plan_save(tests.id('hub_a1'), current_date, jsonb_build_object('pickups', 0), true);
select tests.login(tests.id('zonal_a'));
select public.route_plan_decide(tests.id('plan'), true);
select tests.logout();
select tests.ok((select count(*) = 1 from public.notifications where profile_id = tests.id('backup_login') and kind = 'route_plan' and title = 'আপনার আজকের রুট'),
  'the backup rider is notified of the published plan');
select tests.ok((select count(*) = 0 from public.route_plan_events where plan_id = tests.id('plan') and kind not in ('submitted', 'recalled', 'sent_back', 'published')),
  'no stray history kinds');
select tests.ok((select count(*) = 3 from public.route_plan_events where plan_id = tests.id('plan') and kind = 'submitted'), 'three sends, three lines');

-- ---------------------------------------------------------------- backup rider: today's published route counts for GPS
select tests.login(tests.id('backup_login'));
select tests.ok((select count(*) = 2 and bool_or(not (r ->> 'regular')::boolean and (r ->> 'today_parcels')::int = 40 and r ->> 'name' = 'Town East')
                    and bool_or((r ->> 'regular')::boolean and r ->> 'name' = 'Town West')
                   from public.my_route_today() m, jsonb_array_elements(m -> 'routes') r), 'my route today: own route and the covered route with its parcels');
select tests.ok((public.route_checkin(tests.stop1(), 24.3641, 88.6291, 10) ->> 'near')::boolean, 'the backup rider checks in on the covered route');
select tests.login(tests.id('other_login'));
select tests.throws(format($$select public.route_checkin(%L, 24.3641, 88.6291, 10)$$, tests.stop1()), 'a rider not on that route today is refused', '42501');
select tests.login(tests.id('rider_login'));
select tests.ok((public.route_checkin(tests.stop1(), 24.3641, 88.6291, 10) ->> 'near')::boolean, 'the route''s own rider still can');

-- ---------------------------------------------------------------- the clock (hub A2: a route, no plan yet)
select tests.login(tests.id('zonal_a'));
select public.route_save(jsonb_build_object('hub_id', tests.id('hub_a2'), 'name', 'North', 'stops', '[{"name":"Nawdapara"}]'::jsonb));
select tests.logout();
create function tests.at(p time) returns timestamptz language sql stable as $$ select (current_date + p) at time zone 'Asia/Dhaka' $$;
select tests.ok(private.route_plan_tick(tests.at('09:00')) = 0, 'before the due time nothing happens');
select tests.ok(private.route_plan_tick(tests.at('09:31')) >= 1, 'after it, the job acts');
select tests.ok(exists (select 1 from private.route_plan_alerts where hub_id = tests.id('hub_a2') and plan_date = current_date and kind = 'due'), 'the missing plan is reminded');
select tests.ok(not exists (select 1 from private.route_plan_alerts where hub_id = tests.id('hub_a2') and kind = 'due_zone'), 'the zonal manager is not told yet');
select tests.ok(private.route_plan_tick(tests.at('09:40')) = 0, 'a reminder goes once');
select tests.ok(private.route_plan_tick(tests.at('09:51')) = 1, 'after the approval wait the job acts again');
select tests.ok((select count(*) = 1 from public.notifications where profile_id = tests.id('zonal_a') and title = 'রুট প্ল্যান এখনো আসেনি'), 'and the zonal manager hears the plan is missing');
select tests.ok(not exists (select 1 from private.route_plan_alerts where hub_id = tests.id('hub_a1') and plan_date = current_date and kind in ('due', 'due_zone')),
  'hub A1 had sent its plan: no reminder');
-- auto-send: a finished draft goes by itself when the zone wants it
select tests.login(tests.id('zonal_a'));
select public.route_plan_rules_save(tests.id('zone_a'), '{"auto_send":true}');
insert into tests.ids select 'plan2', public.route_plan_save(tests.id('hub_a2'), current_date, jsonb_build_object('arrived', 20, 'people', jsonb_build_array(
  jsonb_build_object('employee_id', tests.id('a2r'), 'parcels', 20))));
select tests.logout();
select tests.ok(private.route_plan_tick(tests.at('10:00')) = 1, 'at the next tick the job sends one draft');
select tests.ok((select status = 'sent' and sent_by is null from public.route_day_plans where id = tests.id('plan2')), 'the draft is sent by the server');
select tests.ok((select count(*) = 1 from public.route_plan_events where plan_id = tests.id('plan2') and kind = 'auto_submitted' and actor is null), 'written as an automatic send');
select tests.ok(private.route_plan_tick(tests.at('10:10')) = 0, 'no approval alert before the wait');
select tests.ok(private.route_plan_tick(tests.at('10:21')) = 1, 'after the approval wait the job acts');
select tests.ok((select count(*) = 1 from public.notifications where profile_id = tests.id('zonal_a') and title = 'রুট প্ল্যান অনুমোদন বাকি'), 'then the approver is told once');
select tests.ok(private.route_plan_tick(tests.at('11:00')) = 0, 'and only once');
-- reopen tells the hub manager
select tests.login(tests.id('zonal_a'));
select public.route_plan_reopen(tests.id('plan'), 'rain, change riders');
select tests.logout();
select tests.ok((select count(*) = 1 from public.route_plan_events where plan_id = tests.id('plan') and kind = 'reopened')
            and (select count(*) = 1 from public.notifications where profile_id = tests.id('hub_mgr') and title = 'রুট প্ল্যান আবার খোলা হয়েছে'), 'reopen is written and told');

select tests.login(tests.id('zonal_a'));
select tests.throws($$select private.route_plan_tick()$$, 'the job is not callable by a person', '42501');
select tests.logout();
rollback;
