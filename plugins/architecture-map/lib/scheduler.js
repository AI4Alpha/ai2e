// Generation admission and the Host-side timer.
// - One generation per project at a time: a trigger while that project is generating is skipped, not queued.
// - A failed run keeps the previous graph and records the reason in status.json.
// - Scheduled projects run when lastAttemptAt + interval has passed. The timer only exists while DSH runs; the
//   first check shortly after start catches up once on anything that fell due while DSH was closed.
// - stop() (the plugin's ctx.effect disposal: unload, reload or DSH quitting) clears the timer and aborts in-flight
//   generations; an aborted run restores the previous status, so it does not count as an attempt and is caught up
//   on the next start.

export const TICK_MS = 60000;
export const START_DELAY_MS = 8000;

/**
 * @param {{
 *   store: ReturnType<import('./store.js').createStore>,
 *   run: (project: { key: string, path: string, title: string }, options: { signal: AbortSignal }) => Promise<object>,
 *   now?: () => number,
 *   setTimer?: (fn: () => void, ms: number) => unknown,
 *   clearTimer?: (handle: unknown) => void,
 *   log?: (message: string) => void,
 * }} deps
 */
export function createScheduler(deps) {
  const now = deps.now || Date.now;
  const setTimer = deps.setTimer || ((fn, ms) => {
    const handle = setTimeout(fn, ms);
    if (handle && typeof handle.unref === 'function') handle.unref();
    return handle;
  });
  const clearTimer = deps.clearTimer || ((h) => clearTimeout(h));
  const log = deps.log || (() => {});
  const running = new Map();
  let timer = null;
  let stopped = true;

  async function execute(project, trigger, signal) {
    const key = project.key;
    const previous = (await deps.store.readStatus(key)) || {};
    const startedAt = now();
    const base = { ...previous, project: { path: project.path, title: project.title }, lastAttemptAt: startedAt, lastTrigger: trigger };
    await deps.store.writeStatus(key, { ...base, running: true });
    try {
      if (signal.aborted) throw Object.assign(new Error('生成已中止'), { code: 'generate/aborted' });
      const result = await deps.run(project, { signal });
      if (signal.aborted) throw Object.assign(new Error('生成已中止'), { code: 'generate/aborted' });
      const graph = { ...result, project: { key, path: project.path, title: project.title }, trigger };
      await deps.store.writeGraph(key, graph);
      await deps.store.writeStatus(key, { ...base, running: false, lastSuccessAt: now(), generatedAt: graph.generatedAt, lastError: null });
      return { ok: true };
    } catch (error) {
      if (signal.aborted) {
        await deps.store.writeStatus(key, { ...previous, running: false });
        return { ok: false, aborted: true };
      }
      const lastError = { code: (error && error.code) || 'generate/failed', message: String((error && error.message) || error).slice(0, 300), at: now() };
      log('architecture-map: generation failed for ' + project.path + ': ' + lastError.code + ' ' + lastError.message);
      await deps.store.writeStatus(key, { ...base, running: false, lastError });
      return { ok: false, error: lastError };
    }
  }

  const scheduler = {
    isRunning: (key) => running.has(key),
    /** Start a generation unless this project is already generating. Resolves immediately with the admission. */
    trigger(project, trigger = 'manual') {
      if (running.has(project.key)) return { status: 'skipped', reason: 'running' };
      const controller = new AbortController();
      const promise = execute(project, trigger, controller.signal)
        .catch((error) => ({ ok: false, error: { code: 'store/failed', message: String(error && error.message || error) } }))
        .finally(() => running.delete(project.key));
      running.set(project.key, { promise, controller });
      return { status: 'started', promise };
    },
    /** Whether a scheduled project is due at time t. */
    isDue(schedule, status, t) {
      if (!schedule || !schedule.enabled) return false;
      const last = status && typeof status.lastAttemptAt === 'number' ? status.lastAttemptAt : 0;
      return t >= last + schedule.intervalMinutes * 60000;
    },
    /** Check every scheduled project once; returns the keys started. */
    async tick() {
      const started = [];
      const settings = await deps.store.readSettings();
      for (const [key, p] of Object.entries(settings.projects)) {
        if (!p.schedule.enabled || running.has(key)) continue;
        const status = await deps.store.readStatus(key);
        if (!scheduler.isDue(p.schedule, status, now())) continue;
        const admission = scheduler.trigger({ key, path: p.path, title: p.title }, 'schedule');
        if (admission.status === 'started') started.push(key);
      }
      return started;
    },
    start(options = {}) {
      if (!stopped) return;
      stopped = false;
      const loop = (delay) => {
        timer = setTimer(async () => {
          if (stopped) return;
          try {
            await scheduler.tick();
          } catch (error) {
            log('architecture-map: schedule check failed: ' + String(error && error.message || error));
          }
          if (!stopped) loop(options.tickMs || TICK_MS);
        }, delay);
      };
      loop(options.startDelayMs === undefined ? START_DELAY_MS : options.startDelayMs);
    },
    /** Clear the timer and abort in-flight generations; resolves once they have settled. */
    stop() {
      stopped = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
      const inFlight = [...running.values()];
      for (const r of inFlight) r.controller.abort();
      return Promise.all(inFlight.map((r) => r.promise)).then(() => undefined);
    },
    /** Wait for every in-flight generation (tests and disposal). */
    async idle() {
      await Promise.all([...running.values()].map((r) => r.promise));
    },
  };
  return scheduler;
}
