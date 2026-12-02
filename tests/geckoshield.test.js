import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Transaction, Keypair } from '@solana/web3.js';
import { estimateAmmPriceImpactPct, computeTradeFlowStats, evaluateTokenSafety } from '../src/riskEngine.js';
import { CoinGeckoClient } from '../src/coingecko.js';
import { SolanaRpcClient, isValidSolanaAddress, MEMO_PROGRAM_ID, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '../src/solana.js';
import { createAppServer } from '../src/server.js';

describe('GeckoShield Risk Engine', () => {
  it('computes constant-product AMM slippage accurately', () => {
    // $500 trade in a $100,000 pool ($50,000 per side) => 500 / 50500 ≈ 0.99%
    assert.equal(estimateAmmPriceImpactPct(500, 100_000), 0.99);
    // $10,000 trade in a $20,000 pool ($10,000 per side) => 50%
    assert.equal(estimateAmmPriceImpactPct(10_000, 20_000), 50);
    // Zero reserve => 100% impact
    assert.equal(estimateAmmPriceImpactPct(100, 0), 100);
  });

  it('scores a clean, liquid, revoked-authority Solana token as SAFE', () => {
    const res = evaluateTokenSafety({
      mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      onchainMint: {
        exists: true,
        slot: 390_000_000,
        programLabel: 'SPL Token',
        isSplToken: true,
        isToken2022: false,
        mintAuthority: null,
        freezeAuthority: null,
        top10ConcentrationPct: 22.4,
      },
      cgToken: {
        attributes: {
          name: 'Bonk',
          symbol: 'BONK',
          price_usd: '0.000012',
          total_reserve_in_usd: '12500000',
          volume_usd: { h24: '8400000' },
        },
      },
      cgPools: [{
        attributes: {
          address: 'pool1',
          name: 'BONK / SOL',
          reserve_in_usd: '4500000',
          pool_created_at: '2023-06-01T00:00:00Z',
          price_change_percentage: { h24: '4.2' },
        },
      }],
      trades: Array.from({ length: 20 }, (_, i) => ({
        attributes: {
          kind: i % 2 === 0 ? 'buy' : 'sell',
          volume_in_usd: '250',
          tx_from_address: `wallet_${i}`,
          is_anomalous: false,
        },
      })),
      tradeSizeUsd: 500,
    });

    assert.equal(res.verdict, 'SAFE');
    assert.ok(res.score >= 90, `expected score >= 90, got ${res.score}`);
    assert.equal(res.customSlippage.tradeUsd, 500);
    assert.ok(res.customSlippage.estimatedImpactPct < 0.1);
  });

  it('flags a rug-risk Token-2022 mint with active mint/freeze/permanentDelegate and thin new pool as HIGH_RISK', () => {
    const nowIso = new Date(Date.now() - 3 * 3600_000).toISOString();
    const res = evaluateTokenSafety({
      mint: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
      onchainMint: {
        exists: true,
        slot: 390_000_001,
        programLabel: 'SPL Token-2022',
        isSplToken: true,
        isToken2022: true,
        mintAuthority: 'AttackerMintAuth1111111111111111111111111111',
        freezeAuthority: 'AttackerFreezeAuth11111111111111111111111111',
        permanentDelegate: 'AttackerDelegate1111111111111111111111111111',
        extensions: ['permanentDelegate'],
        top10ConcentrationPct: 88.5,
      },
      cgToken: {
        attributes: {
          name: 'RugCoin',
          symbol: 'RUG',
          price_usd: '0.001',
          total_reserve_in_usd: '6500',
          volume_usd: { h24: '50000' },
        },
      },
      cgPools: [{
        attributes: {
          address: 'pool_rug',
          name: 'RUG / SOL',
          reserve_in_usd: '6500',
          pool_created_at: nowIso,
          price_change_percentage: { h24: '-68.5' },
        },
      }],
      trades: Array.from({ length: 16 }, (_, i) => ({
        attributes: {
          kind: i < 14 ? 'sell' : 'buy',
          volume_in_usd: '400',
          tx_from_address: `bot_${i % 2}`,
          is_anomalous: true,
        },
      })),
      tradeSizeUsd: 500,
    });

    assert.equal(res.verdict, 'HIGH_RISK');
    assert.ok(res.score <= 25, `expected score <= 25, got ${res.score}`);
    assert.ok(res.checks.some((c) => c.id === 'token2022_extensions' && c.status === 'danger'));
    assert.ok(res.checks.some((c) => c.id === 'mint_authority' && c.status === 'danger'));
    assert.ok(res.checks.some((c) => c.id === 'freeze_authority' && c.status === 'danger'));
  });

  it('recognizes regulated USDC issuer authorities without false-alarm rug penalties', () => {
    const res = evaluateTokenSafety({
      mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      onchainMint: {
        exists: true,
        slot: 390_000_002,
        programLabel: 'SPL Token',
        isSplToken: true,
        isToken2022: false,
        mintAuthority: 'BJE5MMbqUkVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG',
        freezeAuthority: '7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar',
      },
      cgToken: {
        attributes: { name: 'USD Coin', symbol: 'USDC', price_usd: '1.00', total_reserve_in_usd: '500000000' },
      },
      cgPools: [{ attributes: { reserve_in_usd: '100000000', pool_created_at: '2022-01-01T00:00:00Z' } }],
    });
    assert.equal(res.verdict, 'SAFE');
    assert.equal(res.score, 100);
  });

  it('computes trade flow statistics accurately', () => {
    const stats = computeTradeFlowStats([
      { attributes: { kind: 'buy', volume_in_usd: '100', tx_from_address: 'A' } },
      { attributes: { kind: 'sell', volume_in_usd: '300', tx_from_address: 'B', is_anomalous: true } },
    ]);
    assert.equal(stats.buyCount, 1);
    assert.equal(stats.sellCount, 1);
    assert.equal(stats.sellRatioPct, 75);
    assert.equal(stats.anomalousCount, 1);
    assert.equal(stats.uniqueTraders, 2);
  });
});

describe('CoinGecko Client Routing', () => {
  it('routes to Pro API with x-cg-pro-api-key when configured', () => {
    const pro = new CoinGeckoClient({ apiKey: 'CG-test-key', tier: 'pro' });
    assert.equal(pro.onchainBase, 'https://pro-api.coingecko.com/api/v3/onchain');
    assert.equal(pro.buildHeaders()['x-cg-pro-api-key'], 'CG-test-key');
  });

  it('routes to public GeckoTerminal + CoinGecko v3 when no key is provided', () => {
    const pub = new CoinGeckoClient({});
    assert.equal(pub.tier, 'public');
    assert.equal(pub.onchainBase, 'https://api.geckoterminal.com/api/v2');
    assert.equal(pub.marketBase, 'https://api.coingecko.com/api/v3');
  });
});

describe('Solana Validation & Actions/Blinks Server', () => {
  it('validates real Solana addresses and rejects invalid strings', () => {
    assert.equal(isValidSolanaAddress('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'), true);
    assert.equal(isValidSolanaAddress('not-a-solana-key'), false);
    assert.equal(isValidSolanaAddress('0x1234567890abcdef'), false);
  });

  it('serves /actions.json, GET /api/actions/check, and POST /api/actions/check with a valid serialized Solana Memo Transaction', async () => {
    const bonkMint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
    const fakeBlockhash = Keypair.generate().publicKey.toBase58();
    const payer = Keypair.generate().publicKey.toBase58();

    const mockCg = {
      tier: 'public',
      async getSolanaTokenWithPools() {
        return {
          data: {
            data: { attributes: { name: 'Bonk', symbol: 'BONK', price_usd: '0.000012', total_reserve_in_usd: '5000000', volume_usd: { h24: '2000000' } } },
            included: [{ type: 'pool', attributes: { address: 'pool_addr', name: 'BONK / SOL', reserve_in_usd: '5000000', pool_created_at: '2023-05-01T00:00:00Z', price_change_percentage: { h24: '2.5' } } }],
          },
          source: 'https://api.geckoterminal.com/api/v2/networks/solana/tokens/mock',
          fetchedAt: new Date().toISOString(),
        };
      },
      async getSolanaTokenInfo() { return null; },
      async getPoolOhlcv() { return { data: { data: { attributes: { ohlcv_list: [[1700000000, 1, 2, 0.9, 1.5, 1000]] } } }, source: 'mock', fetchedAt: new Date().toISOString() }; },
      async getPoolTrades() { return { data: { data: [] }, source: 'mock', fetchedAt: new Date().toISOString() }; },
      async getFiatRates() { return { data: { 'usd-coin': { usd: 1, cny: 7.1 }, solana: { usd: 100 } }, source: 'mock', fetchedAt: new Date().toISOString() }; },
    };

    const mockSol = new SolanaRpcClient({
      rpcUrl: 'http://mock-rpc',
      fetchImpl: async (_u, opts) => {
        const body = JSON.parse(opts.body);
        if (body.method === 'getAccountInfo') {
          return {
            ok: true,
            json: async () => ({
              result: {
                context: { slot: 123456 },
                value: {
                  owner: TOKEN_PROGRAM_ID,
                  data: { parsed: { info: { decimals: 5, isInitialized: true, mintAuthority: null, freezeAuthority: null, supply: '100000000000' } } },
                },
              },
            }),
          };
        }
        if (body.method === 'getTokenLargestAccounts') {
          return { ok: true, json: async () => ({ result: { value: [{ address: 'H1', amount: '10000000000', uiAmount: 100000 }] } }) };
        }
        if (body.method === 'getLatestBlockhash') {
          return { ok: true, json: async () => ({ result: { value: { blockhash: fakeBlockhash, lastValidBlockHeight: 999 } } }) };
        }
        throw new Error(`Unexpected RPC method ${body.method}`);
      },
    });

    const server = createAppServer({
      config: { port: 0, publicBaseUrl: 'http://127.0.0.1', coingeckoTier: 'public', solanaRpcUrl: 'http://mock-rpc' },
      coingecko: mockCg,
      solana: mockSol,
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const manifestRes = await fetch(`${base}/actions.json`);
      assert.equal(manifestRes.status, 200);
      assert.equal(manifestRes.headers.get('x-action-version'), '2.2');
      const manifest = await manifestRes.json();
      assert.ok(Array.isArray(manifest.rules) && manifest.rules.length >= 1);

      const blinkGet = await fetch(`${base}/api/actions/check?mint=${bonkMint}`);
      assert.equal(blinkGet.status, 200);
      const card = await blinkGet.json();
      assert.equal(card.type, 'action');
      assert.match(card.title, /BONK/);
      assert.match(card.description, /CoinGecko API/);

      const blinkPost = await fetch(`${base}/api/actions/check?mint=${bonkMint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: payer }),
      });
      assert.equal(blinkPost.status, 200);
      const txPayload = await blinkPost.json();
      assert.equal(txPayload.type, 'transaction');

      // Deserialize the returned base64 Solana transaction to verify integrity!
      const tx = Transaction.from(Buffer.from(txPayload.transaction, 'base64'));
      assert.equal(tx.feePayer.toBase58(), payer);
      assert.equal(tx.recentBlockhash, fakeBlockhash);
      assert.equal(tx.instructions.length, 1);
      assert.equal(tx.instructions[0].programId.toBase58(), MEMO_PROGRAM_ID.toBase58());
      const memoStr = tx.instructions[0].data.toString('utf8');
      assert.match(memoStr, /GeckoShield\|mint=DezXAZ8z/);
    } finally {
      server.close();
    }
  });
});

if (process.env.RUN_LIVE_TESTS === '1') {
  describe('LIVE Integration (Solana Mainnet RPC + CoinGecko Onchain API)', () => {
    it('evaluates live BONK token end-to-end against CoinGecko and Solana Mainnet', async () => {
      const server = createAppServer();
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = server.address().port;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/check?mint=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263&tradeUsd=1000`);
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.equal(data.mint, 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263');
        assert.ok(data.token.priceUsd > 0, 'Expected live BONK price > 0');
        assert.ok(data.token.totalReserveUsd > 100_000, 'Expected live BONK liquidity > $100k');
        assert.equal(data.onchain.exists, true);
        assert.equal(data.onchain.mintAuthority, null);
        assert.equal(data.onchain.freezeAuthority, null);
        assert.equal(data.verdict, 'SAFE');
      } finally {
        server.close();
      }
    });
  });
}
