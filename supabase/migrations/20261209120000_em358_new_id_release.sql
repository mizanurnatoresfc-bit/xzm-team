-- =====================================================================
-- EM-358 — Priority Release 01: what the New ID flow still needed from the database. Additive and idempotent.
-- No table, no function and no policy is created or changed. Only rows:
--
--  1. Role permissions (add-only). Production's `manager` / `zonal_manager` roles had lost the employee permissions of EM-02A,
--     so only Super Admin could use the flow there. They are given again, plus the few this release needs:
--       Manager (own hub)        hr.application.view   see the status of what was sent (after sending, the draft rule no longer applies)
--                                hr.document.view      ordinary papers of the own hub (the photo). NOT identity papers.
--       Zonal Manager (own zone) hr.document.view      ordinary papers
--                                hr.employee_sensitive.view   NID / birth-certificate photos, NID number, date of birth, address — needed to
--                                                             verify an application and to fill the company Excel. Zone scope only.
--                                hr.compensation.view  Basic / Conveyance / Commission in the company Excel
--     Not given to anyone: hr.employee_sensitive.edit, hr.employee.edit, hr.employee.export, compensation approval, Company Format to a Manager.
--     Staff and Rider get nothing. Every company file that carries private columns is written to the audit log by hr_sheet_people, as before.
--
--  2. Seven profile boxes for the company sheet's columns that had no home: Phn bill, Pick & Drop, Return, Weight Bonus, Entry Com.
--     (numbers), Reason, Remarks (text). Not required. A box is made only when the company has not already made one for that heading.
--
--  3. The "New Admin & Rider ID Creat Information" sheet (Format Studio, action add_new) goes back to the company's own 25 columns:
--     the "Birth Certificate Picture" column the system added on 25 Nov is taken out (a birth certificate now answers "NID Front Picture",
--     as the number column already reads "NID/ Birth Certificate Number"), and the seven columns that were "blank" point at their boxes.
--     Only columns that are still exactly as the system left them are touched; a column the company re-pointed is left alone.
--     Format Studio keeps a version of the sheet before this change (company_sheet_versions) and can restore it.
-- Rollback notes are at the bottom.
-- =====================================================================

-- 1 -------------------------------------------------------------------
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
  from (values
    -- EM-02A, again (missing on production)
    ('manager', 'hr.employee.view'), ('manager', 'hr.request.view'), ('manager', 'hr.request.create'), ('manager', 'hr.application.create'), ('manager', 'hr.referral.view'),
    ('hub_manager', 'hr.employee.view'), ('hub_manager', 'hr.request.view'), ('hub_manager', 'hr.request.create'), ('hub_manager', 'hr.application.create'), ('hub_manager', 'hr.referral.view'),
    ('zonal_manager', 'hr.employee.view'), ('zonal_manager', 'hr.request.view'), ('zonal_manager', 'hr.request.approve'), ('zonal_manager', 'hr.request.create'),
    ('zonal_manager', 'hr.application.create'), ('zonal_manager', 'hr.application.view'), ('zonal_manager', 'hr.application.approve'),
    ('zonal_manager', 'hr.status.edit'), ('zonal_manager', 'hr.transfer.edit'), ('zonal_manager', 'hr.employee.archive'),
    ('zonal_manager', 'hr.referral.view'), ('zonal_manager', 'hr.referral.edit'), ('zonal_manager', 'hr.company_format.view'),
    -- EM-358
    ('manager', 'hr.application.view'), ('manager', 'hr.document.view'),
    ('hub_manager', 'hr.application.view'), ('hub_manager', 'hr.document.view'),
    ('zonal_manager', 'hr.document.view'), ('zonal_manager', 'hr.employee_sensitive.view'), ('zonal_manager', 'hr.compensation.view')
  ) g(role_code, permission_code)
  join public.roles r on r.code = g.role_code
  join public.permissions p on p.code = g.permission_code
on conflict do nothing;

-- 2 -------------------------------------------------------------------
do $$
declare
  v_section uuid;
  b record;
begin
  select s.id into v_section from public.employee_field_sections s
   where s.archived_at is null and s.code in ('personal', 'employment', 'job')
   order by (s.code = 'personal') desc, s.sort_order limit 1;
  if v_section is null then
    select s.id into v_section from public.employee_field_sections s where s.archived_at is null order by s.sort_order limit 1;
  end if;
  if v_section is null then
    raise notice 'EM-358: no profile section found; the seven boxes were not made';
    return;
  end if;
  for b in select * from (values
      ('phn_bill',       'Phn bill',     'ফোন বিল',        'number', 81),
      ('pick_drop',      'Pick & Drop',  'পিক ও ড্রপ',      'number', 82),
      ('return_com',     'Return',       'রিটার্ন',         'number', 83),
      ('weight_bonus',   'Weight Bonus', 'ওয়েট বোনাস',     'number', 84),
      ('entry_com',      'Entry Com.',   'এন্ট্রি কমিশন',   'number', 85),
      ('new_id_reason',  'Reason',       'আইডি খোলার কারণ', 'text',   86),
      ('new_id_remarks', 'Remarks',      'মন্তব্য',          'text',   87)
    ) v(code, label, label_bn, field_type, sort_order) loop
    -- the company may already have a box for this heading under its own code: then that one is used, and none is added
    continue when exists (select 1 from public.employee_custom_fields f
                           where f.archived_at is null
                             and (f.code = b.code::extensions.citext or private.norm_name(f.label) = private.norm_name(b.label)
                                  or private.norm_name(f.code::text) = private.norm_name(b.label)));
    begin
      insert into public.employee_custom_fields (section_id, code, label, label_bn, field_type, is_required, validation, options, sort_order)
      values (v_section, b.code, b.label, b.label_bn, b.field_type, false,
              case when b.field_type = 'number' then '{"min":0}'::jsonb else '{"maxLength":500}'::jsonb end, '[]'::jsonb, b.sort_order);
    exception when unique_violation then
      raise notice 'EM-358: a box like "%" already exists; left as it is', b.label;
    end;
  end loop;
end $$;

-- 3 -------------------------------------------------------------------
do $$
declare
  s public.company_sheets;
  c jsonb;
  v jsonb;
  h text;
  v_code text;
begin
  for s in select * from public.company_sheets x
            where x.source = 'staff' and x.archived_at is null and x.name ilike '%creat%'
              and exists (select 1 from jsonb_array_elements(x.columns) k where k ->> 'src' = 'doc:nid_back') loop
    v := '[]'::jsonb;
    for c in select t.col from jsonb_array_elements(s.columns) with ordinality t(col, ord) order by t.ord loop
      h := private.norm_name(c ->> 'head');
      -- the 26th column the system added on 25 Nov (20261125000300): out, unless the company re-pointed it
      continue when h = 'birthcertificatepicture' and c ->> 'src' = 'doc:birth_certificate';
      if c ->> 'src' = 'doc:nid_front' then
        c := jsonb_set(c, '{src}', to_jsonb('doc:nid_front|doc:birth_certificate'::text));
      elsif c ->> 'src' = 'blank' and h in ('phnbill', 'pickdrop', 'return', 'weightbonus', 'entrycom', 'reason', 'remarks') then
        select f.code::text into v_code from public.employee_custom_fields f
         where f.archived_at is null and f.field_type in ('number', 'text', 'textarea')
           and (private.norm_name(f.label) = h or private.norm_name(f.code::text) = h)
         order by f.sort_order limit 1;
        if v_code is not null then c := jsonb_set(c, '{src}', to_jsonb('emp:cf:' || v_code)); end if;
      end if;
      v := v || jsonb_build_array(c);
    end loop;
    if v is distinct from s.columns then
      perform set_config('app.sheet_note', 'EM-358: back to the company''s 25 columns; Phn bill, Pick & Drop, Return, Weight Bonus, Entry Com., Reason, Remarks filled from the profile', true);
      update public.company_sheets set columns = v where id = s.id;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Rollback (nothing is destroyed by either direction):
--   3. Format Studio → the sheet → versions → restore the version before the "EM-358" note
--      (or: select public.company_sheet_restore('<sheet id>', <version>, 'undo EM-358');).
--   2. update public.employee_custom_fields set archived_at = now(), archive_reason = 'undo EM-358'
--       where code in ('phn_bill','pick_drop','return_com','weight_bonus','entry_com','new_id_reason','new_id_remarks');   -- values are kept
--   1. delete from public.role_permissions rp using public.roles r, public.permissions p
--       where r.id = rp.role_id and p.id = rp.permission_id
--         and ((r.code in ('manager','hub_manager') and p.code in ('hr.application.view','hr.document.view'))
--           or (r.code = 'zonal_manager' and p.code in ('hr.document.view','hr.employee_sensitive.view','hr.compensation.view')));
--      (the EM-02A rows are not part of this rollback: they belong to 20261129000200.)
-- ---------------------------------------------------------------------
