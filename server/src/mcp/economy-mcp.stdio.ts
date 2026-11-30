import * as http from 'node:http';
import * as readline from 'node:readline';

const API_BASE = (process.env.ECONOMY_API_URL || 'http://127.0.0.1:3020/api').replace(/\/+$/, '');

async function forwardRpc(rpc: unknown) {
  const res = await fetch(`${API_BASE}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(rpc),
  });
  return res.json();
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const rpc = JSON.parse(trimmed);
    const out = await forwardRpc(rpc);
    process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch (err) {
    process.stdout.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: String(err) } })}\n`,
    );
  }
});

void http;
