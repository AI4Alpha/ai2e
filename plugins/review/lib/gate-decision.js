// AI may recommend approval or hand off to the owner; it cannot reject or start rework.
export const GATE_DECISION_CONTRACT = 'Output ONLY one of these exact JSON shapes: {"decision":"approved","comment":"specific non-empty opinion"} or {"decision":"manual","comment":"specific non-empty opinion"}. Choose approved only when the exact submission is supported; otherwise choose manual, including uncertainty or missing evidence. Never output rejected, startAi, riskLevel, rework, pending, or extra fields. The Host alone grants authorization; manual remains pending for the owner. Never execute commands.'
export function validateGateDecision(value) {
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('invalid-gate-output')
  if(!['approved','manual'].includes(value.decision)||typeof value.comment!=='string')throw Error('invalid-gate-output')
  const comment=value.comment.trim()
  if(!comment||comment.length>2000)throw Error('invalid-gate-output')
  const keys=Object.keys(value),expected=['decision','comment']
  if(keys.length!==expected.length||keys.some(key=>!expected.includes(key)))throw Error('invalid-gate-output')
  return {decision:value.decision,comment}
}
