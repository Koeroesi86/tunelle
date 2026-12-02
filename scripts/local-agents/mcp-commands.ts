import { createInterface } from 'readline';
import { z } from 'zod';
import { tools } from './tools';

// usage: tsx scripts/local-agents/mcp-commands.ts   an MCP server on stdin and stdout that runs the fixed commands of tools.ts in the current folder,
// for a local client that has no shell. See docs/development/local-agents.md.
const defaultProtocolVersion = '2025-06-18';

const request = z.object({ jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number()]).optional(), method: z.string(), params: z.unknown().optional() });
const initializeParams = z.object({ protocolVersion: z.string() });
const callParams = z.object({ name: z.string(), arguments: z.unknown().optional() });

const failure = (id: string | number | null, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
const success = (id: string | number, result: object) => ({ jsonrpc: '2.0', id, result });

const callTool = async (id: string | number, params: unknown) => {
  const call = callParams.safeParse(params);
  const tool = call.success ? Object.entries(tools).find(([name]) => name === call.data.name)?.[1] : undefined;

  if (!call.success || !tool) return failure(id, -32602, 'unknown tool');

  const { text, isError } = await tool.run(call.data.arguments ?? {}).catch((error: unknown) => ({
    text: `invalid input: ${error instanceof Error ? error.message : String(error)}`,
    isError: true,
  }));

  return success(id, { content: [{ type: 'text', text }], isError });
};

export const handleMessage = async (line: string) => {
  const message = (() => {
    try {
      return request.safeParse(JSON.parse(line));
    } catch {
      return undefined;
    }
  })();

  if (!message) return failure(null, -32700, 'parse error');
  if (!message.success) return failure(null, -32600, 'invalid request');

  const { id, method, params } = message.data;

  if (id === undefined) return undefined;
  if (method === 'initialize') {
    return success(id, {
      protocolVersion: initializeParams.safeParse(params).data?.protocolVersion ?? defaultProtocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'tunelle-commands', version: '1.0.0' },
    });
  }
  if (method === 'ping') return success(id, {});
  if (method === 'tools/list') {
    return success(id, {
      tools: Object.entries(tools).map(([name, { description, inputSchema }]) => ({ name, description, inputSchema })),
    });
  }
  if (method === 'tools/call') return callTool(id, params);

  return failure(id, -32601, 'method not found');
};

if (require.main === module) {
  createInterface({ input: process.stdin }).on('line', (line) => {
    handleMessage(line)
      .then((reply) => reply && process.stdout.write(`${JSON.stringify(reply)}\n`))
      .catch((error: unknown) => console.error(error));
  });
}
