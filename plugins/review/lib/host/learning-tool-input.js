/** Strict wire boundary for task-end learning; never infer completion or accept aliases. */
import { invalid } from '../errors.js'

export const LEARNING_COMPLETION_CONTRACT = Object.freeze({
  tool: 'review_learning_complete',
  required: ['task_completed', 'task_id', 'results'],
  sampleKeyMapping: 'review_learning_pending.samples[i].sampleKey -> results[i].sample_key',
  taskId: 'Choose a stable non-secret task_id for this actually finished task; never impersonate another session.',
  resultRequired: ['sample_key', 'root_cause', 'validation_summary'],
  outcome: 'Provide exactly one of lesson or no_rule_change_reason. Use snake_case wire keys, not generalized_lesson, sampleKey, samples, items or sampleResults.',
  taskBoundary: 'Only submit after the original task and manual failure handling actually finish. This example is a shape, not completion evidence; do not submit it unchanged.',
  example: {task_completed:true,task_id:'finished-task-unique-id',results:[{sample_key:'<copy sampleKey from pending response>',root_cause:'<actual abstract root cause>',no_rule_change_reason:'<actual reason no new rule is needed; alternatively use lesson>',validation_summary:'<actual validation and limitations>'}]},
})
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const safeId = value => typeof value === 'string' && value===value.trim() && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value) && !value.includes('..')
const identitySchema = {type:'string',minLength:1,maxLength:128,pattern:'^(?!.*[.][.])[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$(?![^])'}
const textSchema = maxLength => ({type:'string',minLength:1,maxLength,pattern:String.raw`^(?=[\s\S]*\S)[^\u0000-\u0008\u000b-\u001f\u007f]+$`})
export const LEARNING_COMPLETION_PARAMETERS = {
  type:'object',additionalProperties:false,required:['task_completed','task_id','results'],
  properties:{
    workspace_id:identitySchema,task_completed:{type:'boolean',const:true},task_id:identitySchema,
    results:{type:'array',minItems:1,maxItems:100,items:{
      type:'object',additionalProperties:false,required:['sample_key','root_cause','validation_summary'],
      properties:{sample_key:{type:'string',minLength:64,maxLength:64,pattern:'^[a-f0-9]{64}$'},root_cause:textSchema(500),validation_summary:textSchema(800),lesson:textSchema(800),no_rule_change_reason:textSchema(500)},
      oneOf:[{required:['lesson'],not:{required:['no_rule_change_reason']}},{required:['no_rule_change_reason'],not:{required:['lesson']}}],
    }},
  },
}
const keys = ['task_completed','task_id','results','workspace_id']
const rowKeys = ['sample_key','root_cause','lesson','no_rule_change_reason','validation_summary']

export function validateLearningCompleteInput(input) {
  const errors = []
  const add = (path,reason) => {if(errors.length<20)errors.push({path,reason})}
  if(!object(input)) add('$','Expected an object with task_completed, task_id and results.')
  else {
    if(Object.keys(input).some(key=>!keys.includes(key)))add('$','Unknown fields. Use only task_completed, task_id, results and optional workspace_id; samples/items/sampleResults are not accepted.')
    if(input.task_completed!==true)add('task_completed','Must be true only after the original task and manual failure handling actually finish.')
    if(!safeId(input.task_id))add('task_id','Required stable task identifier: 1..128 letters, digits, dot, underscore, colon or hyphen; start with a letter/digit; no double dots.')
    if(input.workspace_id!==undefined&&!safeId(input.workspace_id))add('workspace_id','Expected a valid workspace identifier, not a path.')
    if(!Array.isArray(input.results)||!input.results.length||input.results.length>100)add('results','Required array containing 1..100 result objects; not samples, items or sampleResults.')
    else for(const [index,row] of input.results.entries()) {
      const path='results['+index+']'
      if(!object(row)){add(path,'Expected a result object.');continue}
      if(Object.keys(row).some(key=>!rowKeys.includes(key)))add(path,'Unknown fields. Use sample_key, root_cause, validation_summary and exactly one of lesson/no_rule_change_reason; not sampleKey/generalized_lesson or review identity metadata.')
      if(typeof row.sample_key!=='string'||row.sample_key.length!==64||!/^[a-f0-9]{64}$/.test(row.sample_key))add(path+'.sample_key','Required 64-character lowercase hex value copied from pending.samples[i].sampleKey; wire field is sample_key.')
      for(const [key,max] of [['root_cause',500],['validation_summary',800],['lesson',800],['no_rule_change_reason',500]]) {
        const present=Object.hasOwn(row,key)
        if((['root_cause','validation_summary'].includes(key)||present)&&(typeof row[key]!=='string'||!row[key].trim()||row[key].length>max||/[\u0000-\u0008\u000b-\u001f\u007f]/.test(row[key])))add(path+'.'+key,'Required nonblank text, at most '+max+' characters, with no control characters.')
      }
      if(Object.hasOwn(row,'lesson')===Object.hasOwn(row,'no_rule_change_reason'))add(path+'.lesson','Provide exactly one of lesson or no_rule_change_reason, not both or neither.')
    }
  }
  if(errors.length)throw invalid('review_learning_complete invalid arguments: '+errors.map(e=>e.path+': '+e.reason).join('; '),{errors,completionContract:LEARNING_COMPLETION_CONTRACT})
  return input
}
