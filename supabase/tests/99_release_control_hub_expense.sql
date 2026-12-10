-- The hub expense register page (#330) is a registered, published module under hub-registers.
begin;
select tests.ok((select parent = 'hub-registers' and legacy_live from private.release_module where id = 'hub-registers.expense'),
  'hub-registers.expense is registered under hub-registers and starts published');
select tests.ok(not exists (select 1 from private.release_config where module = 'hub-registers.expense'),
  'no stored configuration: the default (published) applies');
rollback;
