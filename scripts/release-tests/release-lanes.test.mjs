import { test } from 'node:test'
import assert from 'node:assert/strict'
import { releaseLane, secureExtraModules } from './release-lanes.mjs'
const pr = changed => ({fast:false,event:'pull_request',rc:false,changed})
test('risk defaults to standard and only verified fast input enables Fast',()=>{
  assert.equal(releaseLane(pr(['web/src/pages/staff/RiderToday.tsx'])),'standard')
  assert.equal(releaseLane({...pr(['web/src/components/AppDownloadCard.tsx']),fast:true}),'fast')
  assert.equal(releaseLane({...pr([]),fast:true,rc:true}),'secure')
  assert.equal(releaseLane({...pr([]),fast:true,event:'workflow_dispatch'}),'secure')
})
test('sensitive scopes cannot classify as ordinary standard',()=>{
  for(const path of ['supabase/migrations/x.sql','supabase/functions/auth-login/index.ts','web/src/auth/AuthProvider.tsx','web/src/pages/accounts/MyAccounts.tsx','web/src/pages/access/AccessCenter.tsx','web/src/pages/employee/NewIdWizard.tsx','web/src/lib/navAccess.ts','web/src/lib/supabase.ts','web/package-lock.json','.github/workflows/release-tests.yml']) assert.equal(releaseLane(pr([path])),'secure',path)
  assert.deepEqual(secureExtraModules('secure',['supabase/migrations/x.sql']),['roles','security','hk04','hkfinal','routepdf','em358'])
  assert.deepEqual(secureExtraModules('secure',['web/src/pages/accounts/MyAccounts.tsx']),['roles','security','hkfinal'])
  assert.deepEqual(secureExtraModules('standard',['web/src/pages/staff/RiderToday.tsx']),[])
})
