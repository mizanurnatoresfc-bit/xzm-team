-- Read-only schema fingerprint of the app schemas (public, private): one row per object, kind|name|md5.
-- Used by scripts/db-drift/compare.sh to find drift between main, a release branch, staging and production.
with objs as (
  select 'function' as kind, n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' as name,
         md5(replace(pg_get_functiondef(p.oid), E'\r', '')) as h
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public','private') and p.prokind in ('f','p')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  union all
  select 'table', n.nspname||'.'||c.relname,
         md5(coalesce((select string_agg(a.attname||' '||format_type(a.atttypid,a.atttypmod)||' '||a.attnotnull||' '||coalesce(pg_get_expr(ad.adbin, ad.adrelid),''), ',' order by a.attname)
                       from pg_attribute a left join pg_attrdef ad on ad.adrelid = a.attrelid and ad.adnum = a.attnum
                       where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped),'')||c.relrowsecurity)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public','private') and c.relkind in ('r','p','v','m')
  union all
  select 'policy', schemaname||'.'||tablename||'.'||policyname,
         md5(cmd||coalesce(qual,'')||coalesce(with_check,'')||array_to_string(roles,',')||permissive)
  from pg_policies where schemaname in ('public','private','storage')
  union all
  select 'index', schemaname||'.'||indexname, md5(indexdef) from pg_indexes where schemaname in ('public','private')
  union all
  select 'trigger', n.nspname||'.'||c.relname||'.'||t.tgname, md5(pg_get_triggerdef(t.oid))
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
  where not t.tgisinternal and n.nspname in ('public','private')
)
select kind||'|'||name||'|'||h from objs order by 1;
