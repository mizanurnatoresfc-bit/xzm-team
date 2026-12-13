-- Scheduled retries preserve the active hold without adding another audit event.
begin;
select tests.fixture();

select tests.ok(private.wf_hold_set('morning', tests.id('hub_a1'), current_date - 40, 'empty', 3, 3, '[]'),
  'initial hold is marked new');
select tests.ok(not private.wf_hold_set('morning', tests.id('hub_a1'), current_date - 40, 'empty', 3, 3, '[]'),
  'identical retry does not create a new hold');
select tests.ok((select count(*) = 0 from public.audit_logs where table_name = 'wf_auto_holds' and action = 'UPDATE'),
  'identical retry does not add an audit update');
select tests.ok(not private.wf_hold_set('morning', tests.id('hub_a1'), current_date - 40, 'incomplete', 3, 2, '[]'),
  'a changed active hold is still not marked new');
select tests.ok((select count(*) = 1 from public.audit_logs where table_name = 'wf_auto_holds' and action = 'UPDATE'),
  'a changed hold produces an audit update');
update public.wf_auto_holds set resolved_at = now() where hub_id = tests.id('hub_a1') and work_date = current_date - 40;
select tests.ok(private.wf_hold_set('morning', tests.id('hub_a1'), current_date - 40, 'incomplete', 3, 2, '[]'),
  'a resolved hold reopens even with identical values');
select tests.ok((select resolved_at is null from public.wf_auto_holds where hub_id = tests.id('hub_a1') and work_date = current_date - 40),
  'reopening clears the resolution');
rollback;
