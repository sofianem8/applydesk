// MCP stdio server for « Postuler avec Claude »: exposes the ApplyDesk browser window tools to Claude Code.
// No dependencies; every call is forwarded to the ApplyDesk app over loopback HTTP with a per-run token.
// Started with Electron's own Node (ELECTRON_RUN_AS_NODE=1), so no Node install is needed.
import http from 'node:http';
import readline from 'node:readline';

const PORT = Number(process.env.APPLYDESK_TOOLS_PORT || 0);
const TOKEN = process.env.APPLYDESK_TOOLS_TOKEN || '';

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function request(method, path, payload) {
  return new Promise((resolve) => {
    const body = payload === undefined ? '' : JSON.stringify(payload);
    const req = http.request(
      { host: '127.0.0.1', port: PORT, path, method, headers: { 'content-type': 'application/json', 'x-token': TOKEN, 'content-length': Buffer.byteLength(body) } },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve({ content: [{ type: 'text', text: 'Réponse illisible de l’application ApplyDesk.' }], isError: true });
          }
        });
      },
    );
    req.on('error', () => resolve({ content: [{ type: 'text', text: 'L’application ApplyDesk ne répond pas (fenêtre fermée ?).' }], isError: true }));
    req.end(body);
  });
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = msg;
  if (method === 'initialize') {
    send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'applydesk-browser', version: '1.0.0' } } });
  } else if (method === 'tools/list') {
    const r = await request('GET', '/tools');
    send({ jsonrpc: '2.0', id, result: { tools: Array.isArray(r.tools) ? r.tools : [] } });
  } else if (method === 'tools/call') {
    const r = await request('POST', '/call', { name: params?.name, arguments: params?.arguments || {} });
    send({ jsonrpc: '2.0', id, result: r });
  } else if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
  } else if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method ${method}` } });
  }
});
