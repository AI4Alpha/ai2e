// One FIFO queue per ReviewBoard for direct gate/reviewer/describer model calls.
export class ModelConcurrency {
 constructor({getLimit=()=>3,maxQueue=64}={}){this.getLimit=getLimit;this.maxQueue=maxQueue;this.active=0;this.queue=[];this.closed=false;this.idleWaiters=[];this.controller=new AbortController()}
 limit(){const n=this.getLimit();return Number.isInteger(n)&&n>=1&&n<=16?n:1}
 run(task,{signal}={}){return new Promise((resolve,reject)=>{
  if(this.closed||signal?.aborted)return reject(Error('model-call-cancelled'))
  if(this.queue.length>=this.maxQueue)return reject(Error('model-queue-full'))
  signal=signal?AbortSignal.any([signal,this.controller.signal]):this.controller.signal
  const entry={task,signal,resolve,reject,abort:null}
  entry.abort=()=>{const at=this.queue.indexOf(entry);if(at>=0){this.queue.splice(at,1);signal?.removeEventListener('abort',entry.abort);reject(Error('model-call-cancelled'));this.drain()}}
  signal?.addEventListener('abort',entry.abort,{once:true});this.queue.push(entry);this.drain()
 })}
 drain(){while(!this.closed&&this.active<this.limit()&&this.queue.length){const e=this.queue.shift();e.signal?.removeEventListener('abort',e.abort);if(e.signal?.aborted){e.reject(Error('model-call-cancelled'));continue}this.active++;
  Promise.resolve().then(()=>e.task(e.signal)).then(e.resolve,e.reject).finally(()=>{this.active--;this.drain();this.notifyIdle()})
 }}
 whenIdle(){if(!this.active&&!this.queue.length)return Promise.resolve();return new Promise(resolve=>this.idleWaiters.push(resolve))}
 notifyIdle(){if(!this.active&&!this.queue.length)for(const fn of this.idleWaiters.splice(0))fn()}
 dispose(){this.closed=true;this.controller.abort();for(const e of this.queue.splice(0)){e.signal?.removeEventListener('abort',e.abort);e.reject(Error('model-queue-disposed'))}}
}
