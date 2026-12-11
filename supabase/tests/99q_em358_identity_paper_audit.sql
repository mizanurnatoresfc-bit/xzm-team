-- EM-358 Phase 2: identity papers (NID front/back, birth certificate) — every view, download and share is in audit_logs,
-- the private bucket signs no link for someone else's identity paper without that row, and other zones are refused (and logged).
-- Roles: Hub Manager (preparer of an open draft, own hub), Zonal Manager A (own zone), Zonal Manager B (other zone), a user with no role.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values ('zonal_b', tests.make_user('em358.zonal.b@test.local', 'Zonal B'));
select tests.grant_role(tests.id('zonal_b'), 'zonal_manager', 'zone', tests.id('zone_b'));
create temp table t (k text primary key, v text);
grant all on t to authenticated, anon;

-- a draft in hub A1 with a NID front and a photo, opened by the hub manager
select tests.login(tests.id('hub_mgr'));
insert into t select 'emp', public.hr_start_application('EM358 Audit Rider', '01711000790', tests.id('hub_a1'), tests.id('dept_ops'), tests.id('pos_rider'))::text;
insert into public.employee_documents (employee_id, doc_type, storage_path, file_name, mime_type, size_bytes)
select (select v from t where k = 'emp')::uuid, d, 'employee/' || (select v from t where k = 'emp') || '/' || d || '.jpg', d || '.jpg', 'image/jpeg', 2048
  from unnest(array['nid_front', 'photo']) d;
insert into t values ('nid', 'employee/' || (select v from t where k = 'emp') || '/nid_front.jpg'), ('photo', 'employee/' || (select v from t where k = 'emp') || '/photo.jpg');
insert into t select 'nid_doc', id::text from public.employee_documents where storage_path = (select v from t where k = 'nid');
select tests.logout();
insert into storage.objects (bucket_id, name) select 'employee-docs', v from t where k in ('nid', 'photo');

-- ---------- 1. the preparer: a link only after the view is logged ----------
select tests.login(tests.id('hub_mgr'));
select tests.ok(not private.can_read_employee_object((select v from t where k = 'nid')), 'no link for a NID picture before its view is logged, even for the preparer');
select tests.ok((select count(*) = 0 from storage.objects where name = (select v from t where k = 'nid')), 'the bucket hides it too');
select tests.ok(private.can_read_employee_object((select v from t where k = 'photo')), 'an ordinary photo opens as before, without a log row');
select tests.ok(public.hr_document_access((select v from t where k = 'nid'), 'view'), 'the preparer may view the own draft''s NID');
select tests.ok(private.can_read_employee_object((select v from t where k = 'nid')), 'and now the bucket signs the link');
select tests.ok((select count(*) = 1 from storage.objects where name = (select v from t where k = 'nid')), 'the object row is visible');
select tests.ok(public.hr_document_access((select v from t where k = 'photo'), 'view'), 'viewing a photo is allowed');

-- ---------- 2. Zonal Manager of the zone: download and share are logged ----------
select tests.login(tests.id('zonal_a'));
select tests.ok(not private.can_read_employee_object((select v from t where k = 'nid')), 'another reader''s log does not open it for the zonal manager');
select tests.ok(public.hr_document_access((select v from t where k = 'nid'), 'download'), 'Zonal A may download the NID of the own zone');
select tests.ok(public.hr_document_access((select v from t where k = 'nid'), 'share'), 'and share it');
select tests.ok(public.hr_document_access((select v from t where k = 'photo'), 'download'), 'and download the photo');
select tests.ok(private.can_read_employee_object((select v from t where k = 'nid')), 'the logged download opens the link');

-- ---------- 3. another zone and no role: refused, and the refusal is logged ----------
select tests.login(tests.id('zonal_b'));
select tests.ok(not public.hr_document_access((select v from t where k = 'nid'), 'view'), 'Zonal B (other zone) is refused');
select tests.ok(not private.can_read_employee_object((select v from t where k = 'nid')), 'and gets no link');
select tests.ok((select count(*) = 0 from storage.objects where name in (select v from t where k in ('nid', 'photo'))), 'and sees neither object');
select tests.ok(not public.hr_document_access('employee/' || gen_random_uuid() || '/nothing.jpg', 'view'), 'an unknown path answers the same as a refused one');
select tests.login(tests.id('noroles'));
select tests.ok(not public.hr_document_access((select v from t where k = 'nid'), 'download'), 'a user without a role is refused');
select tests.throws(format($$select public.hr_document_access(%L, 'print')$$, (select v from t where k = 'nid')), 'an unknown action is refused', '22023');
select tests.login_anon();
select tests.throws(format($$select public.hr_document_access(%L, 'view')$$, (select v from t where k = 'nid')), 'not signed in: refused', '42501');

-- ---------- 4. the trail ----------
select tests.logout();
select tests.ok((select count(*) = 1 from public.audit_logs where actor_id = tests.id('hub_mgr') and action = 'DOC_VIEW' and record_id = (select v from t where k = 'nid_doc')),
  'one DOC_VIEW row for the preparer');
select tests.ok((select count(*) = 0 from public.audit_logs where actor_id = tests.id('hub_mgr') and action = 'DOC_VIEW'
                   and record_id <> (select v from t where k = 'nid_doc') and table_name = 'employee_documents'), 'viewing a photo writes no row');
select tests.ok((select array_agg(action order by action) = array['DOC_DOWNLOAD', 'DOC_DOWNLOAD', 'DOC_SHARE'] from public.audit_logs
                  where actor_id = tests.id('zonal_a') and table_name = 'employee_documents'), 'Zonal A: two downloads (NID, photo) and one share');
select tests.ok((select count(*) = 2 from public.audit_logs where actor_id = tests.id('zonal_b') and action = 'DOC_ACCESS_DENIED'), 'Zonal B''s two refused tries are kept');
select tests.ok((select count(*) = 1 from public.audit_logs where actor_id = tests.id('noroles') and action = 'DOC_ACCESS_DENIED'), 'the no-role try is kept');
select tests.ok(not exists (select 1 from public.audit_logs where table_name = 'employee_documents' and action like 'DOC_%'
                              and (new_data::text ~ '01711000790|EM358 Audit Rider|nid_front\.jpg' or exists (select 1 from jsonb_object_keys(new_data) k where k not in ('doc_type', 'employee_id', 'action', 'known')))),
  'no row holds a phone, a name or a file name — only type, person id and action');
select tests.ok((select (new_data ->> 'doc_type') = 'nid_front' and (new_data ->> 'employee_id') = (select v from t where k = 'emp') from public.audit_logs
                  where actor_id = tests.id('zonal_a') and action = 'DOC_SHARE'), 'the share row names the paper type and the person');
select tests.throws($$update public.audit_logs set action = 'X' where action = 'DOC_SHARE'$$, 'the trail cannot be changed', 'P0001');

-- ---------- 5. a log older than five minutes does not open anything ----------
insert into public.audit_logs (occurred_at, actor_id, action, module, table_name, record_id)
values (now() - interval '6 minutes', tests.id('super'), 'DOC_VIEW', 'hr', 'employee_documents', (select v from t where k = 'nid_doc'));
select tests.login(tests.id('super'));
select tests.ok(not private.can_read_employee_object((select v from t where k = 'nid')), 'a six-minute-old view row does not sign a new link');
-- (separate statements, as in real use: the RPC and the bucket's signing are two requests; a STABLE check sees rows from earlier statements only)
select tests.ok(public.hr_document_access((select v from t where k = 'nid'), 'view'), 'a fresh view is logged');
select tests.ok(private.can_read_employee_object((select v from t where k = 'nid')), 'and that one signs the link');
rollback;
