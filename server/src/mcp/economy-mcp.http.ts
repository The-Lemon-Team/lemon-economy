import * as http from 'node:http';

const API_BASE = (process.env.ECONOMY_API_URL || 'http://127.0.0.1:3020/api').replace(/\/+$/, '');
const PORT = Number(process.env.MCP_PORT || process.env.PORT || 4329);

const server = http.createServer(async (req, res) => {
  if (req.url === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'lemon-economy-mcp', apiBase: API_BASE }));
    return;
  }

  if (req.url === '/mcp' && req.method === 'POST') {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', async () => {
      try {
        const upstream = await fetch(`${API_BASE}/mcp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: raw,
        });
        const text = await upstream.text();
        res.writeHead(upstream.status, { 'Content-Type': 'application/json' });
        res.end(text);
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: String(err) } }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[lemon-economy-mcp] HTTP JSON-RPC server listening on :${PORT}/mcp -> ${API_BASE}`);
});
