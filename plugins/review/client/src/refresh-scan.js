// Manual refresh owns one bounded scan operation. Focus/interval reads never request work.
const { useEffect, useRef, useState } = require('react');
const SCAN_POLL_MS = 1000;
const SCAN_TIMEOUT_MS = 120000;

function matchingTerminal(scan, operation) {
  if (!operation.requestId) return null;
  const terminals = [...(scan?.recentRequests || []), scan?.progress];
  return terminals.find(receipt => receipt?.finishedAt &&
    (receipt.phase === 'completed' || receipt.phase === 'failed') &&
    (receipt.requestId === operation.requestId || receipt.requestIds?.includes(operation.requestId))) || null;
}

function scanCompletion(scan, operation) {
  const receipt = matchingTerminal(scan, operation);
  if (receipt) return receipt.phase === 'failed' ? 'failed' : 'complete';
  // Old hosts have no request progress. A queued acknowledgement alone is never completion.
  if ((!operation.requestId || !scan?.progress) && scan?.scannedAt && scan.scannedAt !== operation.scannedAt && !scan.scanning && !scan.requestedAt) return 'complete';
  return null;
}

function useRefreshScan({ api, scan, read, onChanged }) {
  const [state, setState] = useState({ busy: false, phase: '', error: null });
  const current = useRef(null);
  const latest = useRef(null);
  latest.current = { scan, read, onChanged };
  useEffect(() => {
    setState({ busy: false, phase: '', error: null });
    return () => {
      const operation = current.current;
      current.current = null;
      if (operation) { clearTimeout(operation.poll); clearTimeout(operation.timeout); }
    };
  }, [api]);

  function refresh() {
    if (current.current) return;
    const operation = { scannedAt: latest.current.scan?.scannedAt, requestId: null, poll: null, timeout: null };
    current.current = operation;
    const active = () => current.current === operation;
    const finish = (error) => {
      if (!active()) return;
      clearTimeout(operation.poll);
      clearTimeout(operation.timeout);
      current.current = null;
      setState({ busy: false, phase: '', error: error || null });
    };
    const fail = outcome => finish(outcome?.error || { code: 'UNKNOWN', message: '' });
    const inspect = snapshot => {
      const result = scanCompletion(snapshot, operation);
      if (result === 'failed') {
        const receipt = matchingTerminal(snapshot, operation);
        // A newer scan's lastError must never be attributed to this request.
        finish(receipt?.lastError || (receipt === snapshot.progress ? snapshot.lastError : null) || { code: 'UNKNOWN', message: '' });
        return true;
      }
      if (result === 'complete') { finish(); return true; }
      return false;
    };
    const poll = async () => {
      if (!active()) return;
      let outcome;
      try { outcome = await latest.current.read(); }
      catch (error) { outcome = { ok: false, error: { code: error?.code || 'TRANSPORT', message: error?.message || '' } }; }
      if (!active()) return;
      latest.current.onChanged?.();
      if (!outcome?.ok) { fail(outcome); return; }
      if (inspect(outcome.value)) return;
      setState(s => ({ ...s, phase: outcome.value?.scanning ? 'running' : 'queued' }));
      operation.poll = setTimeout(poll, SCAN_POLL_MS);
    };
    setState({ busy: true, phase: 'refreshing', error: null });
    // Read immediately, in parallel with scanNow; preserve the currently rendered rows.
    const initialRead = latest.current.read({ force: true });
    latest.current.onChanged?.();
    operation.timeout = setTimeout(() => finish({ code: 'SCAN_TIMEOUT', message: '' }), SCAN_TIMEOUT_MS);
    (async () => {
      // Unknown scan settings must be read before deciding whether writes are enabled.
      let settings = latest.current.scan;
      if (!settings) {
        const outcome = await initialRead;
        if (!active()) return;
        if (!outcome?.ok) { fail(outcome); return; }
        settings = outcome.value;
        operation.scannedAt = settings?.scannedAt;
      }
      if (settings?.enabled === false) { finish(); return; }
      let outcome;
      try { outcome = await api.scanNow({}); }
      catch (error) { outcome = { ok: false, error: { code: error?.code || 'TRANSPORT', message: error?.message || '' } }; }
      if (!active()) return;
      if (!outcome?.ok) { fail(outcome); return; }
      const ack = outcome.value || {};
      operation.requestId = ack.requestId;
      if (ack.mode === 'ran') {
        await latest.current.read({ force: true });
        if (!active()) return;
        latest.current.onChanged?.();
        finish();
        return;
      }
      if (inspect(ack)) return;
      setState({ busy: true, phase: ack.mode === 'queued' ? 'queued' : 'running', error: null });
      operation.poll = setTimeout(poll, SCAN_POLL_MS);
    })().catch(error => fail({ error: { code: error?.code || 'TRANSPORT', message: error?.message || '' } }));
  }
  return { ...state, refresh };
}
module.exports = { useRefreshScan, scanCompletion, matchingTerminal, SCAN_POLL_MS, SCAN_TIMEOUT_MS };
