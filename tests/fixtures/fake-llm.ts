/*
 * A scripted OpenAI-compatible chat-completions server for testing the pi
 * integration without a real model. Each request pops the next scripted turn:
 * a tool call or a final text answer, streamed as SSE chunks.
 */
import * as http from 'http';

/** One scripted turn: a tool call, a text answer, or an HTTP error; with `when` (a regular expression), only a request whose user messages match takes it. */
export type Turn = ({ tool: string; args: Record<string, unknown> } | { text: string } | { status: number; message: string }) & { when?: string };

/** A running fake model: its URL, the requests it got, add() to script more turns at the end of the queue, and close(). */
export interface FakeLlm { url: string; requests: { messages: { role: string; content?: unknown }[]; tools?: { function: { name: string } }[] }[]; add(turns: Turn[]): void; close(): Promise<void> }

/** Start the fake model on a free local port with its first turns (add() appends more). */
export function startFakeLlm(script: Turn[]): Promise<FakeLlm> {
  const queue = [...script];
  const requests: FakeLlm['requests'] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method !== 'POST' || !/chat\/completions/.test(req.url || '')) { res.writeHead(404); res.end(); return; }
      let parsed: FakeLlm['requests'][number] = { messages: [] };
      try { parsed = JSON.parse(body) as typeof parsed; } catch { /* keep empty */ }
      requests.push(parsed);
      // the first turn without a condition, or whose condition matches this conversation's user messages
      const asked = parsed.messages.filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
      const at = queue.findIndex((t) => !t.when || new RegExp(t.when).test(asked));
      const turn: Turn = at >= 0 ? queue.splice(at, 1)[0] : { text: 'Done.' };
      if ('status' in turn) { res.writeHead(turn.status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: turn.message, type: 'server_error' } })); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      const chunk = (delta: Record<string, unknown>, finish: string | null) => res.write(`data: ${JSON.stringify({
        id: 'chatcmpl-fake', object: 'chat.completion.chunk', created: 0, model: 'fake-model',
        choices: [{ index: 0, delta, finish_reason: finish }],
      })}\n\n`);
      if ('tool' in turn) {
        chunk({ role: 'assistant', content: null, tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: turn.tool, arguments: '' } }] }, null);
        chunk({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(turn.args) } }] }, null);
        chunk({}, 'tool_calls');
      } else {
        chunk({ role: 'assistant', content: '' }, null);
        for (const part of turn.text.match(/.{1,12}/gs) || []) chunk({ content: part }, null);
        chunk({}, 'stop');
      }
      res.write(`data: ${JSON.stringify({ id: 'chatcmpl-fake', object: 'chat.completion.chunk', created: 0, model: 'fake-model', choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const port = (server.address() as { port: number }).port;
    resolve({ url: `http://127.0.0.1:${port}/v1`, requests, add: (turns) => { queue.push(...turns); }, close: () => new Promise((r) => server.close(() => r())) });
  }));
}
