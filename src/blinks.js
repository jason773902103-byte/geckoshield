/**
 * Native Solana Actions / Blinks Protocol v2.2 Handlers
 * Spec: https://solana.com/developers/guides/advanced/actions
 *
 * Allows any Blink-compatible client (Dialect, Phantom, Solflare, X) to:
 *  - GET  /actions.json                       -> Action routing rules
 *  - GET  /api/actions/check?mint=<MINT>      -> Rich Blink card with live CoinGecko + Solana RPC safety grade
 *  - POST /api/actions/check?mint=<MINT>      -> Real unsigned Solana Memo transaction recording the safety audit receipt
 */

export const SOLANA_ACTIONS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids',
  'Access-Control-Expose-Headers': 'X-Action-Version, X-Blockchain-Ids',
  'X-Action-Version': '2.2',
  'X-Blockchain-Ids': 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
};

export function getActionsManifest() {
  return {
    rules: [
      {
        pathPattern: '/check/*',
        apiPath: '/api/actions/check?mint=*',
      },
      {
        pathPattern: '/api/actions/check',
        apiPath: '/api/actions/check',
      },
    ],
  };
}

export async function handleBlinkGet({ mint, baseUrl, analyzer }) {
  const defaultMint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'; // BONK default preview
  const targetMint = (mint || '').trim() || defaultMint;

  const report = await analyzer.analyzeToken(targetMint, { tradeSizeUsd: 500 });
  const badge = report.verdict === 'SAFE' ? 'GREEN SAFE' : report.verdict === 'CAUTION' ? 'AMBER CAUTION' : 'RED HIGH RISK';
  const mintAuth = report.onchain?.mintAuthority ? 'ACTIVE' : 'REVOKED';
  const freezeAuth = report.onchain?.freezeAuthority ? 'ACTIVE' : 'REVOKED';

  return {
    type: 'action',
    icon: report.token.imageUrl || `${baseUrl}/shield-icon.svg`,
    title: `GeckoShield: ${report.token.symbol} — ${report.score}/100 (${badge})`,
    description: `${report.plainEnglishHeadline} | Liquidity: $${Math.round(report.token.totalReserveUsd).toLocaleString()} | Mint: ${mintAuth} | Freeze: ${freezeAuth} | $500 Slippage: ~${report.customSlippage.estimatedImpactPct}% | Powered by CoinGecko API.`,
    label: 'Stamp Safety Receipt',
    links: {
      actions: [
        {
          type: 'transaction',
          label: `Stamp On-Chain Receipt (${report.score}/100)`,
          href: `${baseUrl}/api/actions/check?mint=${encodeURIComponent(report.mint)}`,
        },
        {
          type: 'transaction',
          label: 'Inspect Another Token Mint',
          href: `${baseUrl}/api/actions/check?mint={mint}`,
          parameters: [
            {
              name: 'mint',
              label: 'Paste Solana Token Mint Address',
              required: true,
            },
          ],
        },
      ],
    },
  };
}

export async function handleBlinkPost({ mint, account, analyzer, solana }) {
  if (!account) {
    const err = new Error('Missing required "account" (Solana wallet public key) in request body');
    err.status = 400;
    throw err;
  }
  const targetMint = (mint || '').trim() || 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const report = await analyzer.analyzeToken(targetMint, { tradeSizeUsd: 500 });

  const built = await solana.buildSafetyReceiptTransaction({
    payerAddress: account,
    mint: report.mint,
    symbol: report.token.symbol,
    score: report.score,
    verdict: report.verdict,
  });

  return {
    type: 'transaction',
    transaction: built.transaction,
    message: `GeckoShield Audit Receipt for ${report.token.symbol}: ${report.score}/100 (${report.verdict}). ${report.plainEnglishHeadline}`,
  };
}
