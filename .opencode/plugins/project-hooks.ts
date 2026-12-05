// Runs the hooks of scripts/hooks/ in OpenCode. See docs/development/plugin-development.md.
import { Plugin } from '@opencode/plugin';
import { checkToolCall, planContext } from '../../scripts/hooks/opencode-hooks.ts';

export default Plugin.define({
  id: 'tunelle-project-hooks',
  async setup(ctx) {
    const dir = ctx.location.directory;
    const models = new Map<string, string>();
    await ctx.tool.hook('execute.before', async (event) => {
      const { blocked, input } = await checkToolCall(dir, event.tool, event.input, { AGENT_MODEL: models.get(event.sessionID) });
      if (blocked) throw new Error(blocked);
      event.input = input;
    });
    await ctx.session.hook('context', async (event) => {
      models.set(event.sessionID, `${event.model.providerID}/${event.model.id}`);
      const text = await planContext(dir, event.sessionID);
      if (text) event.system.push({ type: 'text', text });
    });
  },
});
