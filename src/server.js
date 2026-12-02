import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig } from './config.js';
import { CoinGeckoClient } from './coingecko.js';
import { SolanaRpcClient, isValidSolanaAddress } from './solana.js';
import { GeckoShieldAnalyzer } from './analyzer.js';
import { SOLANA_ACTIONS_HEADERS, getActionsManifest, handleBlinkGet, handleBlinkPost } from './blinks.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 128 * 1024) throw Object.assign(new Error('Body too large'), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Invalid JSON request body'), { status: 400 });
  }
}

export function createAppServer({ config = getConfig(), coingecko, solana } = {}) {
  const cg = coingecko || new CoinGeckoClient({ apiKey: config.coingeckoApiKey, tier: config.coingeckoTier });
  const sol = solana || new SolanaRpcClient({ rpcUrl: config.solanaRpcUrl });
  const analyzer = new GeckoShieldAnalyzer({ coingecko: cg, solana: sol });

  return http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    // Handle CORS preflight (required for Solana Blinks & web clients)
    if (req.method === 'OPTIONS') {
      res.writeHead(204, SOLANA_ACTIONS_HEADERS);
      res.end();
      return;
    }

    try {
      // Health check
      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, {
          status: 'ok',
          app: 'GeckoShield',
          coingeckoTier: cg.tier,
          solanaRpc: sol.rpcUrl,
          timestamp: new Date().toISOString(),
        });
      }

      // Solana Actions discovery manifest
      if (pathname === '/actions.json' && req.method === 'GET') {
        return sendJson(res, 200, getActionsManifest(), SOLANA_ACTIONS_HEADERS);
      }

      // Solana Actions / Blinks GET & POST
      if (pathname === '/api/actions/check') {
        const mint = urlObj.searchParams.get('mint') || '';
        const baseUrl = config.publicBaseUrl || `http://${req.headers.host || `localhost:${config.port}`}`;
        if (req.method === 'GET') {
          const card = await handleBlinkGet({ mint, baseUrl, analyzer });
          return sendJson(res, 200, card, SOLANA_ACTIONS_HEADERS);
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req);
          const result = await handleBlinkPost({ mint, account: body.account, analyzer, solana: sol });
          return sendJson(res, 200, result, SOLANA_ACTIONS_HEADERS);
        }
      }

      // REST API: Pre-swap token safety check
      if (pathname === '/api/check' && req.method === 'GET') {
        const query = urlObj.searchParams.get('mint') || urlObj.searchParams.get('q') || '';
        const tradeUsd = Number(urlObj.searchParams.get('tradeUsd') || 500);
        if (!query.trim()) {
          return sendJson(res, 400, { error: 'Missing required ?mint= or ?q= query parameter' });
        }
        const report = await analyzer.analyzeToken(query, { tradeSizeUsd: tradeUsd });
        return sendJson(res, 200, report);
      }

      // REST API: Consumer Wallet Shield scan
      if (pathname === '/api/wallet' && req.method === 'GET') {
        const address = (urlObj.searchParams.get('address') || '').trim();
        if (!isValidSolanaAddress(address)) {
          return sendJson(res, 400, { error: 'Invalid Solana wallet address' });
        }
        const report = await analyzer.scanWallet(address);
        return sendJson(res, 200, report);
      }

      // REST API: Live Trending Solana Pools (CoinGecko Onchain)
      if (pathname === '/api/trending' && req.method === 'GET') {
        const data = await analyzer.getTrendingTokens();
        return sendJson(res, 200, data);
      }

      // Static frontend files
      const safeRel = pathname === '/' || pathname.startsWith('/check/') ? 'index.html' : pathname.replace(/^\/+/, '');
      const filePath = path.resolve(PUBLIC_DIR, safeRel);
      if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
      sendJson(res, status, { error: err.message || 'Internal Server Error' }, SOLANA_ACTIONS_HEADERS);
    }
  });
}

// Start server when run directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const cfg = getConfig();
  const server = createAppServer({ config: cfg });
  server.listen(cfg.port, () => {
    console.log(`GeckoShield running at http://localhost:${cfg.port}`);
    console.log(`CoinGecko API Tier: ${cfg.coingeckoTier} | Solana RPC: ${cfg.solanaRpcUrl}`);
    console.log(`Solana Blink Endpoint: http://localhost:${cfg.port}/api/actions/check`);
  });
}
