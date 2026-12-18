// Opens a DSH conversation in a project's workspace and sends it one user message (the view's "让 AI 生成…" and
// "重新生成"). Same host capabilities as plugins/linear-agent/lib/session-host.js:
// sessionController.create({ workspaceId } | { cwd }) -> { sessionId }, sessionController.rename, then
// sessionController.resolveAgent(sessionId) -> agent.followup(message) and sessions.flush(agent.session), all inside
// agents.withoutInitiator(). The message has the dsh-llm user-message shape with source { kind: 'user', rpcId }.
import { randomUUID } from 'node:crypto';
import { applyRoute, normalizeRoute } from './model-route.js';

export class HostSessionError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function buildUserMessage(text, id = randomUUID()) {
  return Object.freeze({ role: 'user', content: Object.freeze([Object.freeze({ type: 'text', text })]), source: Object.freeze({ kind: 'user', rpcId: 'architecture-map-' + id }), id });
}

/** 这个插件新开的对话，标题以【架构图】开头；已带这个前缀的不重复添加。 */
export const SESSION_TAG = '【架构图】';
export const tagTitle = (title) => {
  const text = String(title == null ? '' : title).trim();
  return text.startsWith(SESSION_TAG) ? text : SESSION_TAG + text;
};

/** @param {(name: string) => any} get host service lookup */
export function createSessionHost(get, { log = () => {} } = {}) {
  const controller = () => {
    const sc = get('sessionController');
    if (!sc || typeof sc.create !== 'function') throw new HostSessionError('session/unavailable', '宿主未提供会话服务，无法开启对话');
    return sc;
  };
  const withoutInitiator = (fn) => {
    const agents = get('agents');
    return agents && typeof agents.withoutInitiator === 'function' ? agents.withoutInitiator(fn) : fn();
  };
  return {
    /**
     * Create a conversation in the project directory (as its workspace when registered), select the saved route on that
     * conversation's agent only and name it. route is required and was checked against the model catalog by the caller
     * (lib/model-settings.js resolve): there is no default model, and sessionController.selectModel is never used because it
     * would also change the host's global default.
     */
    async create({ cwd, title, route }) {
      const selected = normalizeRoute(route);
      if (!selected) throw new HostSessionError('model/unset', '尚未选择生成架构图的模型，没有开启对话');
      const sc = controller();
      let request = { cwd };
      try {
        const registry = get('workspaceRegistry');
        const workspace = registry && typeof registry.resolveByPath === 'function' ? await registry.resolveByPath(cwd) : null;
        if (workspace && workspace.id) request = { workspaceId: workspace.id };
      } catch {
        // not a registered workspace: open by directory
      }
      const created = await sc.create(request);
      const sessionId = String(created && created.sessionId);
      if (!created || !created.sessionId) throw new HostSessionError('session/create-failed', '无法开启对话');
      try {
        await withoutInitiator(async () => {
          const found = await sc.resolveAgent(sessionId);
          if (!found || 'error' in found) throw new Error(String((found && found.error && found.error.message) || '未知原因'));
          applyRoute(found.agent, selected);
        });
      } catch (error) {
        throw new HostSessionError('model/apply-failed', '无法为新对话选择所设的模型，没有发送生成请求：' + String((error && error.message) || error));
      }
      try {
        if (typeof sc.rename === 'function') await sc.rename({ sessionId, title: tagTitle(title) });
      } catch (error) {
        log('architecture-map: rename conversation failed: ' + String(error && error.message || error));
      }
      return { sessionId };
    },
    /** Send one user message to the conversation (wakes it) and wait until the session store has it. */
    deliver(sessionId, text) {
      const sc = controller();
      return withoutInitiator(async () => {
        const found = await sc.resolveAgent(sessionId);
        if (!found || 'error' in found) throw new HostSessionError('session/resolve-failed', '无法打开新对话：' + String((found && found.error && found.error.message) || '未知原因'));
        const agent = found.agent;
        agent.followup(buildUserMessage(text));
        const sessions = get('sessions');
        if (sessions && typeof sessions.flush === 'function' && !(await sessions.flush(agent.session))) throw new HostSessionError('session/not-persisted', '会话存储没有确认这条消息');
      });
    },
  };
}
