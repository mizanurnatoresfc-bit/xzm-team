-- EM-358 (#383, #370): the same New ID application cannot be sent twice.
--
-- The application itself is already safe: hr_submit_application takes only the preparer's open draft, so a second call is refused.
-- The ID CREATE request that travels with it had no such rule in the database: the web looks for an open request before it sends
-- one, but two phones (or a double tap on a slow network, before that look-up answers) could still file two requests for one
-- applicant, and the zonal inbox would show the same person twice.
--
-- One open (submitted / processing) ID CREATE request per applicant, as a unique index on the existing table. No new table,
-- function or module. A finished request (done / rejected / cancelled) does not count, so an application that was rejected or
-- cancelled can be sent again. Requests without an applicant row (the old free-form ID CREATE form) are left alone.
-- The web already answers a refused second request by reading the open one (newIdApi.ensureRequest).
do $$
begin
  if exists (select 1 from public.hr_requests
              where kind = 'id_create' and status in ('submitted', 'processing') and employee_id is not null
              group by employee_id having count(*) > 1) then
    raise exception 'Two open ID CREATE requests exist for one applicant: close the extra one in the zonal inbox before applying this rule';
  end if;
end $$;

create unique index if not exists hr_requests_one_open_id_create
  on public.hr_requests (employee_id)
  where kind = 'id_create' and status in ('submitted', 'processing') and employee_id is not null;
