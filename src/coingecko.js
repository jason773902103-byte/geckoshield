/**
 * CoinGecko + Onchain (GeckoTerminal) API Client
 *
 * Automatically routes to:
 *  - Pro / Analyst API (https://pro-api.coingecko.com/api/v3 + /onchain) when COINGECKO_API_KEY + tier=pro
 *  - Demo API (https://api.coingecko.com/api/v3 + /onchain) when COINGECKO_API_KEY + tier=demo
 *  - Public CoinGecko v3 + CoinGecko GeckoTerminal v2 when no key is set (zero-config local evaluation)
 *
 * Never fabricates data: every response includes its live source URL and fetch timestamp.
 */

const CACHE = new Map();

function getCached(key) {
  const hit = CACHE.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    CACHE.delete(key);
    return null;
  }
  return hit.value;
}

function setCached(key, value, ttlMs) {
  CACHE.set(key, { value, expiresAt: Date.now() + ttlMs });
  if (CACHE.size > 400) {
    const oldest = CACHE.keys().next().value;
    CACHE.delete(oldest);
  }
}

export class CoinGeckoClient {
  constructor({ apiKey = '', tier = 'public', fetchImpl = fetch } = {}) {
    this.apiKey = apiKey;
    this.tier = apiKey ? tier : 'public';
    this.fetch = fetchImpl;
  }

  get onchainBase() {
    if (this.tier === 'pro' && this.apiKey) return 'https://pro-api.coingecko.com/api/v3/onchain';
    if (this.tier === 'demo' && this.apiKey) return 'https://api.coingecko.com/api/v3/onchain';
    return 'https://api.geckoterminal.com/api/v2';
  }

  get marketBase() {
    if (this.tier === 'pro' && this.apiKey) return 'https://pro-api.coingecko.com/api/v3';
    return 'https://api.coingecko.com/api/v3';
  }

  buildHeaders(isMarket = false) {
    const headers = {
      Accept: 'application/json',
      'User-Agent': 'GeckoShield/1.0 (CoinGecko-Long-Tail-Hackathon)',
    };
    if (this.apiKey) {
      if (this.tier === 'pro') {
        headers['x-cg-pro-api-key'] = this.apiKey;
      } else if (this.tier === 'demo' || isMarket) {
        headers['x-cg-demo-api-key'] = this.apiKey;
      }
    }
    return headers;
  }

  async requestJson(url, { ttlMs = 30_000, isMarket = false } = {}) {
    const cacheKey = `${this.tier}:${url}`;
    const cached = getCached(cacheKey);
    if (cached) return { ...cached, cached: true };

    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await this.fetch(url, {
        headers: this.buildHeaders(isMarket),
        signal: AbortSignal.timeout(12_000),
      });

      if (res.ok) {
        const data = await res.json();
        const wrapped = {
          data,
          source: url,
          fetchedAt: new Date().toISOString(),
          tier: this.tier,
          cached: false,
        };
        setCached(cacheKey, wrapped, ttlMs);
        return wrapped;
      }

      const body = await res.text().catch(() => '');
      lastErr = new Error(`CoinGecko API HTTP ${res.status} for ${url}: ${body.slice(0, 180)}`);
      lastErr.status = res.status;
      lastErr.url = url;
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        const retryAfter = Number(res.headers.get('retry-after') || 0);
        const delayMs = retryAfter > 0 ? retryAfter * 1000 : (1500 * Math.pow(2, attempt) + Math.floor(Math.random() * 400));
        await new Promise((r) => setTimeout(r, Math.min(delayMs, 8000)));
        continue;
      }
      throw lastErr;
    }
    throw lastErr;
  }

  async getSolanaTokenWithPools(mint) {
    const url = `${this.onchainBase}/networks/solana/tokens/${encodeURIComponent(mint)}?include=top_pools`;
    return this.requestJson(url, { ttlMs: 30_000 });
  }

  async getSolanaTokenInfo(mint) {
    const url = `${this.onchainBase}/networks/solana/tokens/${encodeURIComponent(mint)}/info`;
    try {
      return await this.requestJson(url, { ttlMs: 120_000 });
    } catch {
      return null;
    }
  }

  async getPoolOhlcv(poolAddress, { timeframe = 'hour', aggregate = 1, limit = 24 } = {}) {
    const url = `${this.onchainBase}/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=${limit}`;
    try {
      return await this.requestJson(url, { ttlMs: 45_000 });
    } catch {
      return null;
    }
  }

  async getPoolTrades(poolAddress, { limit = 50 } = {}) {
    const url = `${this.onchainBase}/networks/solana/pools/${encodeURIComponent(poolAddress)}/trades?trade_volume_in_usd_greater_than=1`;
    try {
      const res = await this.requestJson(url, { ttlMs: 25_000 });
      if (Array.isArray(res.data?.data)) {
        res.data = { ...res.data, data: res.data.data.slice(0, limit) };
      }
      return res;
    } catch {
      return null;
    }
  }

  async getTrendingSolanaPools(page = 1) {
    const url = `${this.onchainBase}/networks/solana/trending_pools?include=base_token,quote_token,dex&page=${page}`;
    return this.requestJson(url, { ttlMs: 60_000 });
  }

  async getNewSolanaPools(page = 1) {
    const url = `${this.onchainBase}/networks/solana/new_pools?include=base_token,quote_token,dex&page=${page}`;
    return this.requestJson(url, { ttlMs: 45_000 });
  }

  async getMultiTokenPricesUsd(mints) {
    const clean = [...new Set(mints.filter(Boolean))].slice(0, 30);
    if (clean.length === 0) return { data: { data: { attributes: { token_prices: {} } } }, source: '', fetchedAt: new Date().toISOString() };
    const url = `${this.onchainBase}/simple/networks/solana/token_price/${clean.map(encodeURIComponent).join(',')}`;
    return this.requestJson(url, { ttlMs: 30_000 });
  }

  async getFiatRates() {
    const url = `${this.marketBase}/simple/price?ids=solana,usd-coin&vs_currencies=usd,eur,gbp,cny,jpy,sgd`;
    try {
      return await this.requestJson(url, { ttlMs: 120_000, isMarket: true });
    } catch {
      return {
        data: { 'usd-coin': { usd: 1 }, solana: { usd: null } },
        source: url,
        fetchedAt: new Date().toISOString(),
        fallback: true,
      };
    }
  }

  async searchSolanaPools(query) {
    const url = `${this.onchainBase}/search/pools?query=${encodeURIComponent(query)}&network=solana&page=1`;
    return this.requestJson(url, { ttlMs: 30_000 });
  }
}
