/** Remote weekly-report identity. Linear has no atomic read-then-create operation. */
import { LinearError } from './errors.js'

export const WEEKLY_UPDATE_PAGE_SIZE = 100
export const WEEKLY_UPDATE_MAX_PAGES = 100
const id = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value) && value===value.trim()
const dateKey = date => [date.getUTCFullYear(),String(date.getUTCMonth()+1).padStart(2,'0'),String(date.getUTCDate()).padStart(2,'0')].join('-')
export function calendarWeek(now=Date.now()) {
  const date=new Date(now)
  if(!Number.isFinite(date.getTime()))throw new LinearError('invalid-input','周报时间无效')
  date.setUTCHours(0,0,0,0);date.setUTCDate(date.getUTCDate()-((date.getUTCDay()+6)%7))
  const end=new Date(date);end.setUTCDate(end.getUTCDate()+7)
  return {start:date.getTime(),end:end.getTime(),key:dateKey(date)}
}
export function weeklyMarker(projectId,week) {
  if(!id(projectId)||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(week?.key??''))throw new LinearError('invalid-input','周报范围无效')
  return '<!-- dsh-weekly-report:v1 project='+projectId+' week='+week.key+' -->'
}
export function isWeeklyUpdate(update,projectId,week) {
  if(!update||update.projectId!==projectId||typeof update.body!=='string')return false
  const time=Date.parse(update.createdAt)
  if(!Number.isFinite(time)||time<week.start||time>=week.end)return false
  const body=update.body
  // A present marker is authoritative: malformed or mismatched markers cannot
  // fall back to a broad weekly heading and masquerade as this project/week.
  if(body.includes('dsh-weekly-report:'))return body.includes(weeklyMarker(projectId,week))
  return /(?:^|\n)\s{0,3}#{1,6}\s+[^\n]{0,200}(?:周报|weekly\s+(?:report|update))[^\n]{0,200}(?:\n|$)/i.test(body)
    || body.includes('_由 Linear 委托插件根据提交与 issue 变动自动汇总。_')
}
export function markWeeklyBody(body,projectId,now) {
  if(typeof body!=='string'||body.includes('dsh-weekly-report:'))throw new LinearError('invalid-input','周报正文不能自带系统去重标记')
  return body+'\n\n'+weeklyMarker(projectId,calendarWeek(now))
}
export async function findExistingWeeklyUpdate({api,call,projectId,now=Date.now()}={}) {
  if(!id(projectId)||typeof api?.projectUpdates!=='function'||typeof call!=='function')throw new LinearError('invalid-response','无法读取远端周报，已暂停生成或发布')
  const week=calendarWeek(now),seen=new Set(),updates=new Set()
  let after
  for(let page=0;page<WEEKLY_UPDATE_MAX_PAGES;page++){
    let result
    try{result=await call(token=>api.projectUpdates(token,{projectId,first:WEEKLY_UPDATE_PAGE_SIZE,...after?{after}:{}}))}
    catch(error){
      const code=['auth','invalid-client','grant-disabled','forbidden','unreachable','rate-limited','invalid-response'].includes(error?.code)?error.code:'unreachable'
      throw new LinearError(code,'读取远端周报失败，已暂停生成或发布')
    }
    if(!Array.isArray(result?.updates)||result.updates.length>WEEKLY_UPDATE_PAGE_SIZE||typeof result.pageInfo?.hasNextPage!=='boolean')throw new LinearError('invalid-response','远端周报分页无效，已暂停生成或发布')
    for(const entry of result.updates){
      if(!id(entry?.id)||entry.projectId!==projectId||typeof entry.body!=='string'||entry.body.length>200000||typeof entry.createdAt!=='string'||!Number.isFinite(Date.parse(entry.createdAt))||updates.has(entry.id))throw new LinearError('invalid-response','远端周报记录无效，已暂停生成或发布')
      updates.add(entry.id)
    }
    const match=result.updates.find(entry=>isWeeklyUpdate(entry,projectId,week))
    if(match)return match
    if(!result.pageInfo.hasNextPage)return null
    const cursor=result.pageInfo.endCursor
    if(typeof cursor!=='string'||!cursor||cursor.length>4096||seen.has(cursor)||result.updates.length===0)throw new LinearError('invalid-response','远端周报游标无效，已暂停生成或发布')
    seen.add(cursor);after=cursor
  }
  throw new LinearError('invalid-response','远端周报分页超过安全上限，已暂停生成或发布')
}
