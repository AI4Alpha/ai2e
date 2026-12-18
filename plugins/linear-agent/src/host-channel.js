    // ---- Host channel: exact Fetch route on the authenticated /api bridge (same as experiment-board) ----
    const API_PATH = 'api/linear-agent';
    function apiFetch(input, init) {
      const transport = globalThis.__DSH_TRANSPORT__;
      if (transport && typeof transport.fetch === 'function') return transport.fetch(input, init);
      return globalThis.fetch(input, init);
    }
    async function callApi(body) {
      let timer;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, error: { code: 'timeout', message: null } }), REQUEST_TIMEOUT_MS);
      });
      const request = (async () => {
        const response = await apiFetch(API_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
        let payload = null;
        try {
          payload = await response.json();
        } catch (_error) {
          payload = null;
        }
        if (!payload) return { ok: false, error: { code: 'http/' + response.status, message: 'HTTP ' + response.status } };
        return payload;
      })();
      try {
        return await Promise.race([request, timeout]);
      } finally {
        clearTimeout(timer);
      }
    }

    function createStore(initial) {
      let state = initial;
      const listeners = new Set();
      return {
        get: () => state,
        set(patch) {
          state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
          listeners.forEach((listener) => listener());
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
    }