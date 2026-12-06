// The chat route (rule 31): POST /api/chat + GET /api/chat/meta, mounted on the app beside the flow
// routes (same 256 kB body limit and workspace middleware apply to both). Mock answers from the
// lab's own offline interpreter (chatMock.js), which calls flow.runStep — the exact code the Hop
// buttons call — so the chat and the buttons can never disagree. Real runs the shared Claude loop
// with the lab's one tool (run a walkthrough step); without MERIDIAN_ANTHROPIC_API_KEY it answers
// 503 agent_not_configured with the variable named, and Mock keeps working. The key is write-only.
// The model host joins the netguard's live origins for the duration of a Real turn (grace, released
// in finally); Mock chat never reaches fetchImpl at all.
import { mockTurn } from './chatMock.js';
import { agentConfig, turn as agentTurn, AgentError, AGENT_LIMITS } from './chatAgent.js';
import { observeStep } from './runLog.js';

const ENV_PREFIX = 'MERIDIAN';
const MODEL_HOST = 'api.anthropic.com';

export function mountChat(app, { getMode, env = process.env, flowRunner, netguard, runLog, who }) {
  const mode = () => (getMode ? getMode() : 'mock');
  app.get('/api/chat/meta', (_req, res) => {
    const cfg = agentConfig(env, { envPrefix: ENV_PREFIX });
    res.set('Cache-Control', 'no-store');
    res.json({ mode: mode(), agent: { configured: cfg.configured, model: cfg.configured ? cfg.model : null, reason: cfg.configured ? null : cfg.reason }, limits: { messageChars: AGENT_LIMITS.messageChars } });
  });

  app.post('/api/chat', async (req, res) => {
    if (mode() !== 'real') {
      const out = await mockTurn({ message: req.body?.message, history: req.body?.history }, {
        flow: flowRunner.mock,
        // Rule 27: a chat-driven hop leaves the SAME decisions the button path leaves — one stdout
        // line and one event per step, from what the mock computed. Never invented.
        observe: (stepId, result) => {
          for (const e of observeStep({ source: 'mock', stepId, result, who: who ? who() : {} })) runLog.record(e);
        },
      });
      if (out.error) return res.status(out.error.status).json({ error: out.error.code, message: out.error.message });
      return res.json({ mode: 'mock', reply: out.reply, ok: out.ok, steps: out.steps });
    }
    const cfg = agentConfig(env, { envPrefix: ENV_PREFIX });
    if (!cfg.configured) return res.status(503).json({ error: 'agent_not_configured', message: cfg.reason });
    // Real: the shared loop with this lab's one tool — run one walkthrough step through the SAME
    // mode-aware runner /api/flow/run uses (realFlow.runStep in Real), so the chat can never run
    // the mock machinery under a real label. The model origin is allowed for the duration of the
    // turn only, released in finally.
    netguard?.allowModelHost?.(MODEL_HOST);
    try {
      const out = await agentTurn({ message: req.body?.message, history: req.body?.history }, {
        env, envPrefix: ENV_PREFIX,
        runTool: {
          name: 'run_flow_step',
          description: 'Run one hop of the Meridian A2A walkthrough: sign-in, external-agent, third-party-exchange, concierge-decides (with overrides.intent), exchange-payouts, or mcp-payouts.',
          input_schema: { type: 'object', properties: { step: { type: 'string' }, overrides: { type: 'object' } }, required: ['step'] },
          run: async (args) => {
            const stepId = String(args.step ?? '').slice(0, 40);
            const result = await flowRunner.real(stepId, args.overrides && typeof args.overrides === 'object' ? args.overrides : {});
            for (const e of observeStep({ source: 'real', stepId, result, who: who ? who() : {} })) runLog.record(e);
            return result;
          },
        },
      });
      return res.json({ mode: 'real', reply: out.reply, steps: out.steps, ...(out.stopped ? { stopped: out.stopped } : {}) });
    } catch (e) {
      if (e instanceof AgentError) return res.status(e.status).json({ error: e.code, message: e.message });
      throw e;
    } finally {
      netguard?.releaseModelHost?.(MODEL_HOST);
    }
  });
}
