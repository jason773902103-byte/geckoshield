import { isValidSolanaAddress } from './solana.js';
import { evaluateTokenSafety } from './riskEngine.js';

export const SOL_MINT = 'So11111111111111111111111111111111111111112';

export class GeckoShieldAnalyzer {
  constructor({ coingecko, solana }) {
    this.cg = coingecko;
    this.sol = solana;
  }

  /**
   * Full Pre-Swap Safety Check combining live Solana Mainnet RPC + CoinGecko Onchain API.
   */
  async analyzeToken(mintOrQuery, { tradeSizeUsd = 500 } = {}) {
    let mint = String(mintOrQuery || '').trim();
    let resolvedViaSearch = false;

    if (!isValidSolanaAddress(mint)) {
      const search = await this.cg.searchSolanaPools(mint);
      const firstPool = search?.data?.data?.[0];
      const baseId = firstPool?.relationships?.base_token?.data?.id || '';
      const candidate = baseId.replace(/^solana_/, '');
      if (!isValidSolanaAddress(candidate)) {
        const err = new Error(`Could not find a Solana token matching "${mintOrQuery}". Paste a valid Solana mint address (e.g. DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263).`);
        err.status = 404;
        throw err;
      }
      mint = candidate;
      resolvedViaSearch = true;
    }

    const [onchainMint, cgTokenWrap, cgInfoWrap, fiatWrap] = await Promise.all([
      this.sol.inspectMint(mint),
      this.cg.getSolanaTokenWithPools(mint).catch((e) => ({ error: e.message, data: null, source: e.url || '' })),
      this.cg.getSolanaTokenInfo(mint),
      this.cg.getFiatRates(),
    ]);

    const cgToken = cgTokenWrap?.data?.data || null;
    const cgPools = (cgTokenWrap?.data?.included || []).filter((x) => x.type === 'pool');
    const topPoolAddress = cgPools[0]?.attributes?.address || null;

    let ohlcv = [];
    let trades = [];
    const sources = [];
    if (cgTokenWrap?.source) sources.push({ label: 'CoinGecko Onchain Token & Top Pools', url: cgTokenWrap.source, fetchedAt: cgTokenWrap.fetchedAt });
    if (cgInfoWrap?.source) sources.push({ label: 'CoinGecko Onchain Token Info', url: cgInfoWrap.source, fetchedAt: cgInfoWrap.fetchedAt });
    if (fiatWrap?.source) sources.push({ label: 'CoinGecko Simple Fiat Price', url: fiatWrap.source, fetchedAt: fiatWrap.fetchedAt });

    if (topPoolAddress) {
      const [ohlcvWrap, tradesWrap] = await Promise.all([
        this.cg.getPoolOhlcv(topPoolAddress, { timeframe: 'hour', aggregate: 1, limit: 24 }),
        this.cg.getPoolTrades(topPoolAddress, { limit: 40 }),
      ]);
      ohlcv = ohlcvWrap?.data?.data?.attributes?.ohlcv_list || [];
      trades = tradesWrap?.data?.data || [];
      if (ohlcvWrap?.source) sources.push({ label: 'CoinGecko Pool OHLCV (24h)', url: ohlcvWrap.source, fetchedAt: ohlcvWrap.fetchedAt });
      if (tradesWrap?.source) sources.push({ label: 'CoinGecko Recent Pool Trades', url: tradesWrap.source, fetchedAt: tradesWrap.fetchedAt });
    }

    const safety = evaluateTokenSafety({
      mint,
      onchainMint,
      cgToken,
      cgPools,
      cgTokenInfo: cgInfoWrap?.data?.data || null,
      trades,
      tradeSizeUsd: Number(tradeSizeUsd) || 500,
    });

    return {
      ...safety,
      resolvedViaSearch,
      ohlcv: ohlcv
        .map(([ts, o, h, l, c, v]) => ({ ts, open: o, high: h, low: l, close: c, volume: v }))
        .reverse(),
      pools: cgPools.slice(0, 5).map((p) => ({
        address: p.attributes?.address,
        name: p.attributes?.name,
        reserveUsd: Number(p.attributes?.reserve_in_usd || 0),
        volume24hUsd: Number(p.attributes?.volume_usd?.h24 || 0),
        priceChange24hPct: Number(p.attributes?.price_change_percentage?.h24 || 0),
        createdAt: p.attributes?.pool_created_at || null,
      })),
      fiatRates: fiatWrap?.data?.['usd-coin'] || { usd: 1 },
      solPriceUsd: fiatWrap?.data?.solana?.usd || null,
      provenance: {
        coingeckoTier: this.cg.tier,
        solanaRpc: this.sol.rpcUrl,
        solanaSlot: onchainMint?.slot ?? null,
        attribution: 'Market & DEX data powered by CoinGecko API',
        sources,
        generatedAt: new Date().toISOString(),
      },
    };
  }

  /**
   * Consumer Wallet Shield: scan a Solana wallet's SOL + SPL holdings and flag risky tokens.
   */
  async scanWallet(walletAddress) {
    const [holdings, fiatWrap] = await Promise.all([
      this.sol.getWalletHoldings(walletAddress),
      this.cg.getFiatRates(),
    ]);

    const solPriceUsd = Number(fiatWrap?.data?.solana?.usd || 0);
    const mints = holdings.tokens.map((t) => t.mint).slice(0, 20);
    const pricesWrap = await this.cg.getMultiTokenPricesUsd(mints).catch(() => null);
    const priceMap = pricesWrap?.data?.data?.attributes?.token_prices || {};

    // Sort holdings by estimated USD value descending and inspect top 6 SPL tokens on-chain
    const enriched = holdings.tokens.map((t) => {
      const priceUsd = Number(priceMap[t.mint] || 0);
      const valueUsd = priceUsd * t.uiAmount;
      return { ...t, priceUsd, valueUsd };
    }).sort((a, b) => b.valueUsd - a.valueUsd);

    const inspected = await Promise.all(
      enriched.slice(0, 6).map(async (tok) => {
        const mintInfo = await this.sol.inspectMint(tok.mint).catch(() => null);
        const flags = [];
        if (mintInfo?.mintAuthority && tok.mint !== 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' && tok.mint !== 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB') {
          flags.push('Active Mint Authority');
        }
        if (mintInfo?.freezeAuthority && tok.mint !== 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' && tok.mint !== 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB') {
          flags.push('Active Freeze Authority');
        }
        if (mintInfo?.permanentDelegate) {
          flags.push('Token-2022 Permanent Delegate');
        }
        if (tok.priceUsd <= 0) {
          flags.push('Unpriced / Illiquid Token');
        }
        return {
          ...tok,
          riskLevel: flags.length >= 2 ? 'HIGH_RISK' : flags.length === 1 ? 'CAUTION' : 'SAFE',
          flags,
        };
      })
    );

    const remaining = enriched.slice(6).map((tok) => ({
      ...tok,
      riskLevel: tok.priceUsd > 0 ? 'UNSCANNED' : 'CAUTION',
      flags: tok.priceUsd > 0 ? [] : ['Unpriced / Illiquid Token'],
    }));

    const solValueUsd = holdings.solBalance * solPriceUsd;
    const totalTokensUsd = enriched.reduce((acc, t) => acc + t.valueUsd, 0);
    const totalPortfolioUsd = solValueUsd + totalTokensUsd;

    return {
      wallet: walletAddress,
      slot: holdings.slot,
      solBalance: holdings.solBalance,
      solPriceUsd,
      solValueUsd,
      totalPortfolioUsd,
      tokenCount: holdings.tokens.length,
      flaggedCount: inspected.filter((t) => t.flags.length > 0).length,
      fiatRates: fiatWrap?.data?.['usd-coin'] || { usd: 1 },
      tokens: [...inspected, ...remaining],
      provenance: {
        attribution: 'Token valuations powered by CoinGecko API',
        solanaRpc: this.sol.rpcUrl,
        fetchedAt: new Date().toISOString(),
      },
    };
  }

  /**
   * Fetch live trending Solana pools from CoinGecko Onchain API for 1-click consumer checking.
   */
  async getTrendingTokens() {
    const wrap = await this.cg.getTrendingSolanaPools(1);
    const includedMap = new Map((wrap.data?.included || []).map((item) => [item.id, item.attributes]));
    const pools = (wrap.data?.data || []).slice(0, 10).map((p) => {
      const a = p.attributes || {};
      const baseId = p.relationships?.base_token?.data?.id || '';
      const baseMeta = includedMap.get(baseId) || {};
      const dexId = p.relationships?.dex?.data?.id || '';
      const dexMeta = includedMap.get(dexId) || {};
      const mint = baseId.replace(/^solana_/, '');
      return {
        mint,
        symbol: baseMeta.symbol || (a.name || '').split('/')[0]?.trim() || 'SOL',
        name: baseMeta.name || a.name || mint.slice(0, 6),
        imageUrl: baseMeta.image_url || null,
        poolName: a.name,
        dex: dexMeta.name || dexId,
        priceUsd: Number(a.base_token_price_usd || 0),
        reserveUsd: Number(a.reserve_in_usd || 0),
        volume24hUsd: Number(a.volume_usd?.h24 || 0),
        priceChange24hPct: Number(a.price_change_percentage?.h24 || 0),
      };
    });

    return {
      pools,
      provenance: {
        source: wrap.source,
        fetchedAt: wrap.fetchedAt,
        attribution: 'Trending pools powered by CoinGecko API',
      },
    };
  }
}
