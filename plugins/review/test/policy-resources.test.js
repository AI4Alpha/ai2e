import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { auditReviews, main } from '../skills/review-policy/scripts/audit-reviews.mjs'
import { SKILL } from '../lib/host/skill.js'
const root = new URL('../skills/review-policy/',import.meta.url)
const review = (id,status,round={}) => ({id,workspaceId:'w',status,source:{sessionId:'source'},rounds:[{n:1,decisions:[],...round}]})
test('offline snapshot audit separates owned candidates, failures and original sources without authorizing archive', () => {
 const a=review('a','executed',{rework:{sessionId:'owned',created:true},decisions:[{decision:'rejected',rework:'auto'}]})
 const b=review('b','execution_failed',{notify:{sessionId:'owned',created:false}})
 const c=review('c','withdrawn',{notify:{sessionId:'terminal',created:true}})
 const input={reviews:[a,b,c]}, before=JSON.stringify(input), out=auditReviews(input)
 assert.equal(JSON.stringify(input),before); assert.equal(out.counts.executed,1);assert.equal(out.counts.execution_failed,1)
 const {workspaceId,...wire}=a
 assert.equal(auditReviews({workspace:{id:workspaceId},review:wire}).counts.executed,1)
 assert.equal(auditReviews({reviews:[{workspace:{id:workspaceId},review:wire}]}).counts.executed,1)
 assert.throws(()=>auditReviews({workspace:{id:'other'},review:a}))
 assert.equal(out.rejected[0].startAi,null);assert.equal(out.rejected[0].reworkMode,'auto');assert.equal(out.rejected[0].dispatched,true)
 assert.equal(out.sessions.find(x=>x.sessionId==='source').eligibility,'not-owned')
 assert.equal(out.sessions.find(x=>x.sessionId==='owned').eligibility,'protected-review')
 assert.equal(out.sessions.find(x=>x.sessionId==='terminal').eligibility,'needs-live-idle-permission-and-revision-check')
 assert.ok(out.sessions.every(x=>x.canArchive===false))
})
test('snapshot audit keeps missing historical startAi unknown and refuses summary-only/duplicate input', () => {
 assert.equal(auditReviews({review:review('a','rejected',{decisions:[{decision:'rejected'}]})}).rejected[0].startAi,null)
 assert.equal(auditReviews({review:review('a','rejected',{gate:{decision:'rejected',startAi:false},decisions:[{decision:'rejected',rework:'none'}]})}).rejected[0].startAi,false)
 for(const input of [{reviews:[]},{reviews:[{id:'a',status:'executed'}]},{reviews:[review('a','executed'),review('a','executed')]}])assert.throws(()=>auditReviews(input))
})
test('audit CLI only reads one explicit bounded regular JSON file',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'review-audit-'));t.after(()=>rm(dir,{recursive:true,force:true}))
 const path=join(dir,'sample.json'), value=JSON.stringify({review:review('a','executed')});await writeFile(path,value)
 assert.equal((await main([path])).counts.executed,1);assert.equal(await readFile(path,'utf8'),value)
 for(const argv of [[],['--help'],[dir],[path,path]])await assert.rejects(main(argv))
 await writeFile(path,'{broken');await assert.rejects(main([path]))
})
test('structured policy resources stay packaged, bounded and explicit about tool/decision/archive boundaries',async()=>{
 const body=await readFile(new URL('SKILL.md',root),'utf8')
 assert.ok(Buffer.byteLength(body)<64*1024)
 for(const phrase of ['先确定角色与能力','审核顺序','AI仅自动通过','decision','manual','没有工具调用循环','30分钟','execution_failed','工作区显示名可重复','需要补材料','默认自动通过','取消','合并','新建'])assert.ok(body.includes(phrase),phrase)
 for(const path of ['references/tool-workflows.md','references/lifecycle.md','scripts/audit-reviews.mjs','evals/cases.json'])assert.ok((await readFile(new URL(path,root),'utf8')).length>50,path)
 const cases=JSON.parse(await readFile(new URL('evals/cases.json',root),'utf8')).cases
 assert.equal(cases.length,14);assert.equal(new Set(cases.map(x=>x.id)).size,cases.length)
 assert.ok(cases.some(x=>x.decision==='manual'));assert.ok(cases.some(x=>x.decision==='approved'));assert.ok(cases.every(x=>!Object.hasOwn(x,'startAi')))
 const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));assert.ok(pkg.files.includes('skills/**'))
 assert.match(SKILL.content,/gate AI may only auto-approve/);assert.match(SKILL.content,/review_learning_complete/)
})
