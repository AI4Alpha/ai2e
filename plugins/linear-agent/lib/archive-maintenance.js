// Local-only maintenance; no Linear/API credentials, model calls, session restoration or issue writes.
import {SessionArchive} from './session-archive.js'
export const ARCHIVE_INTERVAL_MS=5*60*1000
export function createArchiveMaintenance({root,store,host,coordinator,weekly,clock=Date.now,enabled=true,setTimer=(fn,ms)=>{const t=setTimeout(fn,ms);t.unref?.();return ()=>clearTimeout(t)}}={}) {
 const ledger=new SessionArchive({root,sessionHost:()=>host,clock:()=>new Date(clock())})
 let stopped=false,timer=null,current=null,generation=0,last=null
 const state=async()=>store.readFresh?store.readFresh():store.load()
 const allowed=async owned=>{
  if(stopped||coordinator?.running||coordinator?.humanPending?.has(owned.sessionId)||coordinator?.humanRequestChains?.has(owned.sessionId)||coordinator?.permissionSync?.pending(owned.sessionId))return false
  const saved=await state()
  const records=Object.values(saved.issues??{}).filter(r=>r.sessionId===owned.sessionId)
  if(records.some(r=>(r.pending?.length??0)>0||(r.held?.length??0)>0||['human','review','auto','merging'].includes(r.phase)))return false
  if(records.some(r=>!['active','stopped','session-lost','paused','excluded','not-mine','blocked','failed'].includes(r.phase)))return false
  const reports=Object.entries(saved.weekly?.projects??{}).filter(([,r])=>r.sessionId===owned.sessionId)
  if(reports.some(([key,r])=>weekly?.active?.has(key)||['drafting','publishing'].includes(r.status)))return false
  if(reports.some(([,r])=>!['published','failed','skipped'].includes(r.status)))return false
  return true
 }
 // Business mappings (including startedAt/via) do not prove session creation.
 // Only the host onCreated callback may add ownership evidence.
 const run=()=>{
  if(stopped||!enabled)return Promise.resolve({checked:0,archived:0,skipped:0,failed:0,unsupported:0})
  if(current)return current
  const version=generation
  current=(async()=>{const result=await ledger.maintain({workspaceId:'linear',canArchive:allowed,verify:()=>!stopped&&version===generation});last={...result,at:new Date(clock()).toISOString()};return result})().finally(()=>{current=null})
  return current
 }
 return {ledger,run,status:()=>last,start(){if(!enabled)return ()=>{};stopped=false;const version=++generation;const loop=async()=>{try{await run()}catch{}if(!stopped&&version===generation)timer=setTimer(loop,ARCHIVE_INTERVAL_MS)};timer=setTimer(loop,60000);return ()=>{stopped=true;generation++;timer?.();timer=null}},async drain(){await current}}
}
