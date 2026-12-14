import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approvedFooterDiff, fastFooterAllowed } from './fast-ui.mjs'
const paths = ['web/src/components/AppDownloadCard.tsx','web/tests/smoke.mjs']
const raw = ':100644 100644 0631f466f2f914a59e4e2b012950f870e15890b3 28b036a5e5c23b077469e6bae7de5879cb596cac M\0'+paths[0]+'\0:100644 100644 622a5a85e65b9cac40748e830e20f2a99aed786c bbd1cdaefc11ed9ecb3d968c2d4afd9836e581cb M\0'+paths[1]+'\0'
const base = 'a'.repeat(40), head = 'b'.repeat(40)
const args = {event:'pull_request',rc:false,base,head,repo:'owner/repo',headRepo:'owner/repo',changed:paths,git:a=>a[0]==='diff'?raw:a[1]==='HEAD^1'?base:head}
test('only exact reviewed before/after blobs and complete file list qualify',()=>{
  assert.equal(approvedFooterDiff(raw,paths),true)
  for(const bad of [raw.replace('28b036','ffffff'),raw.replace('0631f4','ffffff'),raw.replace('100644 100644','100644 100755'),raw.replace(' M\0',' A\0'),raw+':100644 100644 '+base+' '+head+' M\0supabase/migrations/x.sql\0',raw.slice(0,-1)]) assert.equal(approvedFooterDiff(bad,paths),false)
  for(const bad of [[],[paths[0]],[paths[0],paths[0]],[...paths,'web/src/auth/login.ts'],[...paths,'supabase/migrations/x.sql'],[...paths,'.github/workflows/release-tests.yml'],[...paths,'web/package.json']]) assert.equal(approvedFooterDiff(raw,bad),false)
})
test('RC, fork, manual, invalid or stale merge parents and git errors stay on standard path',()=>{
  assert.equal(fastFooterAllowed(args),true)
  for(const patch of [{rc:true},{event:'workflow_dispatch'},{headRepo:'fork/repo'},{base:'bad'},{git:()=>head},{git:()=>{throw Error('missing commit')}}]) assert.equal(fastFooterAllowed({...args,...patch}),false)
})
