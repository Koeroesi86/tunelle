import { beforeEach, describe, expect, it, vi } from 'vitest';

const { runCommand } = vi.hoisted(() => ({ runCommand: vi.fn() }));
vi.mock('./tools', async (importOriginal) => {
  const original = await importOriginal<typeof import('./tools')>();
  const run = vi.fn(async (input: unknown) => runCommand(input));

  return { ...original, tools: { run_check: { ...original.tools.run_check, run } } };
});

import { handleMessage } from './mcp-commands';

const send = (message: object) => handleMessage(JSON.stringify({ jsonrpc: '2.0', ...message }));

describe('handleMessage', () => {
  beforeEach(() => {
    runCommand.mockReset();
  });

  it('answers initialize with the protocol version of the client and the tools capability', async () => {
    await expect(send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } })).resolves.toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'tunelle-commands', version: '1.0.0' } },
    });
  });

  it('falls back to a protocol version when the client names none', async () => {
    await expect(send({ id: 1, method: 'initialize' })).resolves.toMatchObject({ result: { protocolVersion: '2025-06-18' } });
  });

  it('answers ping', async () => {
    await expect(send({ id: 'a', method: 'ping' })).resolves.toEqual({ jsonrpc: '2.0', id: 'a', result: {} });
  });

  it('does not answer a notification', async () => {
    await expect(send({ method: 'notifications/initialized' })).resolves.toBeUndefined();
  });

  it('lists the tools with name, description and input schema', async () => {
    await expect(send({ id: 2, method: 'tools/list' })).resolves.toMatchObject({
      result: { tools: [{ name: 'run_check', description: expect.any(String), inputSchema: { type: 'object' } }] },
    });
  });

  it('runs a tool and returns its output as text', async () => {
    runCommand.mockResolvedValue({ text: 'ok\nexit code 0', isError: false });

    await expect(send({ id: 3, method: 'tools/call', params: { name: 'run_check', arguments: { name: 'lint' } } })).resolves.toEqual({
      jsonrpc: '2.0',
      id: 3,
      result: { content: [{ type: 'text', text: 'ok\nexit code 0' }], isError: false },
    });
    expect(runCommand).toHaveBeenCalledWith({ name: 'lint' });
  });

  it('returns the error of a tool that rejects its input as a result, not as a crash', async () => {
    runCommand.mockRejectedValue(new Error('bad name'));

    await expect(send({ id: 4, method: 'tools/call', params: { name: 'run_check', arguments: {} } })).resolves.toMatchObject({
      result: { content: [{ type: 'text', text: 'invalid input: bad name' }], isError: true },
    });
  });

  it.each(['rm', 'constructor', '__proto__'])('refuses the unknown tool %s', async (name) => {
    await expect(send({ id: 5, method: 'tools/call', params: { name } })).resolves.toMatchObject({ error: { code: -32602 } });
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('refuses a call without a tool name', async () => {
    await expect(send({ id: 6, method: 'tools/call', params: {} })).resolves.toMatchObject({ error: { code: -32602 } });
  });

  it('refuses an unknown method', async () => {
    await expect(send({ id: 7, method: 'resources/list' })).resolves.toMatchObject({ id: 7, error: { code: -32601 } });
  });

  it('reports text that is not JSON and JSON that is not a request', async () => {
    await expect(handleMessage('{nope')).resolves.toEqual({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
    await expect(handleMessage('{"id":1}')).resolves.toMatchObject({ error: { code: -32600 } });
  });
});
