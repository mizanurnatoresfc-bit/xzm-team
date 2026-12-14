import test from 'node:test'
import assert from 'node:assert/strict'
import { releaseDecision } from './gate-decision.mjs'
const base = { PLAN:'success', DRAFT:'false', LANE:'standard', FAST_PLANNED:'false', WEB_PLANNED:'false', ANDROID_PLANNED:'false', RC:'false', MODULES:'' }
const allow = (e={},w=null,f=[]) => releaseDecision({...base,...e},w,f).open
test('docs and exact fast lane still open only with valid decisions', () => {
  assert.equal(allow(),true)
  assert.equal(allow({DRAFT:'true'}),false)
  assert.equal(allow({DRAFT:undefined}),false)
  assert.equal(allow({WEB_PLANNED:undefined}),false)
  assert.equal(allow({PLAN:'failure'}),false)
  assert.equal(allow({LANE:'fast',FAST_PLANNED:'true',FAST_UI:'success'}),true)
  assert.equal(allow({LANE:'fast',FAST_PLANNED:'true',FAST_UI:'skipped'}),false)
  assert.equal(allow({LANE:'secure',FAST_PLANNED:'true',FAST_UI:'success'}),false)
})
test('Web planned requires successful job and complete exact module evidence', () => {
  const e={WEB_PLANNED:'true',WEB:'success',MODULES:'roles,security'}
  const w={passed:true,modules:['roles','security'],results:[{module:'roles',ok:true},{module:'security',ok:true}]}
  assert.equal(allow(e,w),true)
  assert.equal(allow(e),false)
  assert.equal(allow({...e,WEB:'failure'},w),false)
  assert.equal(allow(e,{...w,passed:false}),false)
  assert.equal(allow(e,{...w,results:w.results.slice(0,1)}),false)
  assert.equal(allow(e,{...w,results:[w.results[0],w.results[0]]}),false)
  assert.equal(allow(e,{...w,results:[w.results[0],{module:'security',ok:false}]}),false)
  assert.equal(allow({...e,MODULES:''},w),false)
})
test('RC cannot omit Android or any Web module; missing failed or skipped Maestro evidence closes gate', () => {
  const names=['roles','security','hk04','hkfinal','routepdf','em358']
  const e={RC:'true',LANE:'secure',WEB_PLANNED:'true',WEB:'success',ANDROID_PLANNED:'true',APK:'success',DROID:'success',RC_BUILD:'candidate',MODULES:names.join(',')}
  const w={passed:true,modules:names,results:names.map(module=>({module,ok:true}))}
  const f=[{name:'role flow',ok:true}]
  assert.equal(allow(e,w,f),true)
  assert.equal(allow(e,w),false)
  assert.equal(allow({...e,RC_BUILD:''},w,f),false)
  assert.equal(allow({...e,DROID:'skipped'},w,f),false)
  assert.equal(allow(e,w,[{name:'flow',ok:false}]),false)
  assert.equal(allow({...e,ANDROID_PLANNED:'false'},w,f),false)
  assert.equal(allow({...e,MODULES:'roles'},w,f),false)
})
