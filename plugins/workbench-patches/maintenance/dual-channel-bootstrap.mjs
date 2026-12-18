/** Trusted bootstrap injection. Pass the actual same-instance api-remotes public export. */
export function attachDualChannelBootstrap({approval, bindApprovalPresentation, timeoutMs = 900000}) {
  if (typeof approval?.configureHostPorts !== 'function' || typeof approval?.registerExternalAnswerer !== 'function' || typeof bindApprovalPresentation !== 'function') return Object.freeze({supported:false,dispose(){}})
  approval.configureHostPorts({bindApprovalPresentation,timeoutMs})
  Object.defineProperty(approval,'dualChannelPresentationReady',{value:true,configurable:true})
  const originalRegister = approval.registerExternalAnswerer
  const registrations = new Set()
  const register = adapter => { const off = originalRegister.call(approval, adapter); const remove = () => { registrations.delete(remove); off() }; registrations.add(remove); return remove }
  approval.registerExternalAnswerer = register
  let active = true
  return Object.freeze({supported:true,dispose(){if(!active)return;active=false;for(const off of [...registrations])off();if(approval.registerExternalAnswerer===register)approval.registerExternalAnswerer=originalRegister;delete approval.dualChannelPresentationReady}})
}
