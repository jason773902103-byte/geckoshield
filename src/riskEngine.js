/**
 * GeckoShield Deterministic Pre-Swap Safety Scoring Engine
 *
 * Translates raw Solana on-chain RPC structs + CoinGecko Onchain DEX data
 * into a 0-100 score, traffic-light grade (SAFE / CAUTION / HIGH_RISK),
 * plain-English consumer explanations, and trade-size slippage estimates.
 */

const WELL_KNOWN_SAFE_MINTS = new Map([
  ['So11111111111111111111111111111111111111112', 'Wrapped SOL (Native)'],
  ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USD Coin (Circle USDC — regulated issuer mint/freeze authority)'],
  ['Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 'Tether USD (USDT — regulated issuer mint/freeze authority)'],
]);

/**
 * Constant-product AMM price impact estimate for a given trade USD size vs total pool reserve USD.
 * In an x*y=k pool, each side holds ~reserveUsd/2. A swap of dx has price impact ≈ dx / (reserve/2 + dx).
 */
export function estimateAmmPriceImpactPct(tradeUsd, poolReserveUsd) {
  if (!Number.isFinite(tradeUsd) || tradeUsd <= 0) return 0;
  if (!Number.isFinite(poolReserveUsd) || poolReserveUsd <= 0) return 100;
  const sideDepth = poolReserveUsd / 2;
  const impact = (tradeUsd / (sideDepth + tradeUsd)) * 100;
  return Math.min(99.99, Math.round(impact * 100) / 100);
}

export function computeTradeFlowStats(trades = []) {
  let buyCount = 0;
  let sellCount = 0;
  let buyVolumeUsd = 0;
  let sellVolumeUsd = 0;
  let anomalousCount = 0;
  const uniqueTraders = new Set();

  for (const t of trades) {
    const attr = t?.attributes || t || {};
    const vol = Number(attr.volume_in_usd || 0);
    if (attr.kind === 'buy') {
      buyCount++;
      buyVolumeUsd += vol;
    } else if (attr.kind === 'sell') {
      sellCount++;
      sellVolumeUsd += vol;
    }
    if (attr.is_anomalous) anomalousCount++;
    if (attr.tx_from_address) uniqueTraders.add(attr.tx_from_address);
  }

  const totalCount = buyCount + sellCount;
  const totalVolumeUsd = buyVolumeUsd + sellVolumeUsd;
  const sellRatioPct = totalVolumeUsd > 0 ? Math.round((sellVolumeUsd / totalVolumeUsd) * 1000) / 10 : 50;

  return {
    sampleSize: totalCount,
    buyCount,
    sellCount,
    buyVolumeUsd: Math.round(buyVolumeUsd * 100) / 100,
    sellVolumeUsd: Math.round(sellVolumeUsd * 100) / 100,
    sellRatioPct,
    anomalousCount,
    uniqueTraders: uniqueTraders.size,
  };
}

export function evaluateTokenSafety({
  mint,
  onchainMint,
  cgToken,
  cgPools = [],
  cgTokenInfo = null,
  trades = [],
  tradeSizeUsd = 500,
}) {
  const checks = [];
  let score = 100;
  const isRegulatedKnown = WELL_KNOWN_SAFE_MINTS.has(mint);

  const tokenAttr = cgToken?.attributes || {};
  const topPool = cgPools[0]?.attributes || {};
  const totalReserveUsd = Number(tokenAttr.total_reserve_in_usd || topPool.reserve_in_usd || 0);
  const topPoolReserveUsd = Number(topPool.reserve_in_usd || totalReserveUsd || 0);
  const volume24hUsd = Number(tokenAttr.volume_usd?.h24 || topPool.volume_usd?.h24 || 0);
  const priceUsd = Number(tokenAttr.price_usd || topPool.base_token_price_usd || 0);
  const fdvUsd = Number(tokenAttr.fdv_usd || topPool.fdv_usd || 0);

  // 1. Mint Authority Check (Solana Mainnet RPC)
  if (!onchainMint?.exists) {
    score -= 45;
    checks.push({
      id: 'mint_exists',
      title: 'On-Chain Mint Account',
      status: 'danger',
      impact: -45,
      summary: 'Mint account was not found on Solana Mainnet.',
      detail: 'Verify the address carefully — this address does not correspond to an active SPL mint.',
    });
  } else if (onchainMint.mintAuthority) {
    const penalty = isRegulatedKnown ? 0 : 28;
    score -= penalty;
    checks.push({
      id: 'mint_authority',
      title: 'Mint Authority (Can Supply Be Inflated?)',
      status: isRegulatedKnown ? 'pass' : 'danger',
      impact: -penalty,
      summary: isRegulatedKnown
        ? `Managed by regulated issuer (${WELL_KNOWN_SAFE_MINTS.get(mint)}).`
        : 'Active mint authority — creator can still mint unlimited new tokens.',
      detail: `Authority: ${onchainMint.mintAuthority}`,
    });
  } else {
    checks.push({
      id: 'mint_authority',
      title: 'Mint Authority (Can Supply Be Inflated?)',
      status: 'pass',
      impact: 0,
      summary: 'Revoked (Fixed Supply). Nobody can print extra tokens.',
      detail: `Verified directly on Solana Mainnet slot ${onchainMint.slot ?? 'latest'}.`,
    });
  }

  // 2. Freeze Authority Check (Solana Mainnet RPC)
  if (onchainMint?.exists) {
    if (onchainMint.freezeAuthority) {
      const penalty = isRegulatedKnown ? 0 : 25;
      score -= penalty;
      checks.push({
        id: 'freeze_authority',
        title: 'Freeze Authority (Can Your Wallet Be Frozen?)',
        status: isRegulatedKnown ? 'pass' : 'danger',
        impact: -penalty,
        summary: isRegulatedKnown
          ? 'Expected compliance freeze authority on regulated stablecoin.'
          : 'Active freeze authority — issuer can block you from selling or transferring.',
        detail: `Freeze authority: ${onchainMint.freezeAuthority}`,
      });
    } else {
      checks.push({
        id: 'freeze_authority',
        title: 'Freeze Authority (Can Your Wallet Be Frozen?)',
        status: 'pass',
        impact: 0,
        summary: 'Revoked. Your tokens cannot be frozen by the deployer.',
        detail: `Program: ${onchainMint.programLabel}`,
      });
    }
  }

  // 3. Token-2022 Dangerous Extensions (Permanent Delegate / Transfer Tax)
  if (onchainMint?.isToken2022) {
    if (onchainMint.permanentDelegate) {
      score -= 35;
      checks.push({
        id: 'token2022_extensions',
        title: 'Token-2022 Extensions',
        status: 'danger',
        impact: -35,
        summary: 'Permanent Delegate enabled — deployer can move/burn tokens out of your wallet.',
        detail: `Delegate: ${onchainMint.permanentDelegate}`,
      });
    } else if (onchainMint.hasTransferFee && (onchainMint.transferFeeBps ?? 0) > 100) {
      const pct = (onchainMint.transferFeeBps / 100).toFixed(2);
      score -= 15;
      checks.push({
        id: 'token2022_extensions',
        title: 'Token-2022 Transfer Tax',
        status: 'warn',
        impact: -15,
        summary: `Token charges a ${pct}% transfer fee on every transfer/swap.`,
        detail: `Extensions: ${onchainMint.extensions.join(', ')}`,
      });
    } else {
      checks.push({
        id: 'token2022_extensions',
        title: 'Token-2022 Extensions',
        status: 'pass',
        impact: 0,
        summary: 'Token-2022 mint has no dangerous permanent delegate or high transfer tax.',
        detail: `Extensions: ${onchainMint.extensions.join(', ') || 'none'}`,
      });
    }
  }

  // 4. Pool Liquidity Depth (CoinGecko Onchain)
  if (totalReserveUsd <= 0) {
    score -= 35;
    checks.push({
      id: 'liquidity',
      title: 'DEX Liquidity Depth',
      status: 'danger',
      impact: -35,
      summary: 'No indexed Solana DEX liquidity found on CoinGecko.',
      detail: 'You may not be able to exit this token without extreme slippage.',
    });
  } else if (totalReserveUsd < 25_000) {
    score -= 28;
    checks.push({
      id: 'liquidity',
      title: 'DEX Liquidity Depth',
      status: 'danger',
      impact: -28,
      summary: `Very thin liquidity ($${Math.round(totalReserveUsd).toLocaleString()}). High rug & slippage risk.`,
      detail: `A $${tradeSizeUsd} buy faces ~${estimateAmmPriceImpactPct(tradeSizeUsd, topPoolReserveUsd)}% estimated impact in the top pool.`,
    });
  } else if (totalReserveUsd < 150_000) {
    score -= 12;
    checks.push({
      id: 'liquidity',
      title: 'DEX Liquidity Depth',
      status: 'warn',
      impact: -12,
      summary: `Moderate liquidity ($${Math.round(totalReserveUsd).toLocaleString()}). Stick to small trade sizes.`,
      detail: `Top pool holds $${Math.round(topPoolReserveUsd).toLocaleString()} across ${cgPools.length} indexed pool(s).`,
    });
  } else {
    checks.push({
      id: 'liquidity',
      title: 'DEX Liquidity Depth',
      status: 'pass',
      impact: 0,
      summary: `Deep liquidity ($${Math.round(totalReserveUsd).toLocaleString()} total reserve).`,
      detail: `Top pool: ${topPool.name || 'Solana DEX'} ($${Math.round(topPoolReserveUsd).toLocaleString()} reserve).`,
    });
  }

  // 5. Pool Age & Survival
  let poolAgeDays = null;
  if (topPool.pool_created_at) {
    const createdMs = new Date(topPool.pool_created_at).getTime();
    if (Number.isFinite(createdMs)) {
      poolAgeDays = Math.max(0, Math.round(((Date.now() - createdMs) / 86_400_000) * 10) / 10);
      if (poolAgeDays < 2) {
        score -= 18;
        checks.push({
          id: 'pool_age',
          title: 'Pool Age & Track Record',
          status: 'danger',
          impact: -18,
          summary: `Brand-new pool (${poolAgeDays} days old). Most Solana rugs happen in the first 48 hours.`,
          detail: `Created at ${topPool.pool_created_at}.`,
        });
      } else if (poolAgeDays < 14) {
        score -= 8;
        checks.push({
          id: 'pool_age',
          title: 'Pool Age & Track Record',
          status: 'warn',
          impact: -8,
          summary: `Young pool (${poolAgeDays} days old). Limited survival history.`,
          detail: `Created at ${topPool.pool_created_at}.`,
        });
      } else {
        checks.push({
          id: 'pool_age',
          title: 'Pool Age & Track Record',
          status: 'pass',
          impact: 0,
          summary: `Established pool (${Math.round(poolAgeDays)} days live).`,
          detail: `Created at ${topPool.pool_created_at}.`,
        });
      }
    }
  }

  // 6. Recent Sell Pressure & Anomalous Flow (CoinGecko Pool Trades)
  const flow = computeTradeFlowStats(trades);
  if (flow.sampleSize >= 10) {
    if (flow.sellRatioPct >= 75) {
      score -= 14;
      checks.push({
        id: 'trade_flow',
        title: 'Recent Buy vs Sell Pressure',
        status: 'warn',
        impact: -14,
        summary: `Heavy recent selling: ${flow.sellRatioPct}% of recent DEX volume is sells.`,
        detail: `${flow.buyCount} buys ($${flow.buyVolumeUsd.toLocaleString()}) vs ${flow.sellCount} sells ($${flow.sellVolumeUsd.toLocaleString()}) across ${flow.uniqueTraders} wallets.`,
      });
    } else if (flow.uniqueTraders <= 3 && flow.sampleSize >= 15) {
      score -= 14;
      checks.push({
        id: 'trade_flow',
        title: 'Recent Buy vs Sell Pressure',
        status: 'warn',
        impact: -14,
        summary: `Possible wash trading: only ${flow.uniqueTraders} wallets drove the last ${flow.sampleSize} trades.`,
        detail: `Sell volume share: ${flow.sellRatioPct}%, anomalous trades flagged: ${flow.anomalousCount}.`,
      });
    } else {
      checks.push({
        id: 'trade_flow',
        title: 'Recent Buy vs Sell Pressure',
        status: 'pass',
        impact: 0,
        summary: `Balanced organic flow (${(100 - flow.sellRatioPct).toFixed(1)}% buys / ${flow.sellRatioPct}% sells across ${flow.uniqueTraders} wallets).`,
        detail: `Analyzed last ${flow.sampleSize} live on-chain DEX trades.`,
      });
    }
  }

  // 7. Top-10 Holder Concentration (Solana RPC or CoinGecko GT Score)
  const top10Pct = onchainMint?.top10ConcentrationPct;
  const gtScore = cgTokenInfo?.attributes?.gt_score ?? null;
  if (typeof top10Pct === 'number') {
    if (top10Pct > 65 && !isRegulatedKnown) {
      score -= 18;
      checks.push({
        id: 'holder_concentration',
        title: 'Top-10 Holder Concentration',
        status: 'danger',
        impact: -18,
        summary: `Top 10 accounts control ${top10Pct.toFixed(1)}% of total supply — high whale dump risk.`,
        detail: 'Note: top accounts may include CEX/DEX liquidity vaults.',
      });
    } else if (top10Pct > 40 && !isRegulatedKnown) {
      score -= 7;
      checks.push({
        id: 'holder_concentration',
        title: 'Top-10 Holder Concentration',
        status: 'warn',
        impact: -7,
        summary: `Top 10 accounts hold ${top10Pct.toFixed(1)}% of supply (watch whale concentration).`,
        detail: 'Includes DEX pools and protocol treasuries where applicable.',
      });
    } else {
      checks.push({
        id: 'holder_concentration',
        title: 'Top-10 Holder Concentration',
        status: 'pass',
        impact: 0,
        summary: `Healthy distribution: Top 10 accounts hold ${top10Pct.toFixed(1)}% of supply.`,
        detail: 'Verified directly via Solana RPC getTokenLargestAccounts.',
      });
    }
  } else if (typeof gtScore === 'number') {
    const status = gtScore >= 70 ? 'pass' : gtScore >= 45 ? 'warn' : 'danger';
    const penalty = status === 'danger' ? 12 : status === 'warn' ? 5 : 0;
    score -= penalty;
    checks.push({
      id: 'gt_score',
      title: 'CoinGecko Onchain Trust Score (GT Score)',
      status,
      impact: -penalty,
      summary: `CoinGecko GT Score: ${Math.round(gtScore)}/100.`,
      detail: onchainMint?.largestAccountsNote || 'Composite liquidity, pool, and metadata score from CoinGecko.',
    });
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const verdict = score >= 75 ? 'SAFE' : score >= 45 ? 'CAUTION' : 'HIGH_RISK';
  const verdictLabel = verdict === 'SAFE'
    ? 'Looks Safe to Swap'
    : verdict === 'CAUTION'
      ? 'Proceed with Caution'
      : 'High Risk — Think Twice';

  const failingChecks = checks.filter((c) => c.status === 'danger');
  const warningChecks = checks.filter((c) => c.status === 'warn');

  let plainEnglishHeadline;
  if (verdict === 'SAFE') {
    plainEnglishHeadline = `${tokenAttr.symbol || 'This token'} passes core on-chain safety checks with $${Math.round(totalReserveUsd).toLocaleString()} in DEX liquidity and no critical authority red flags.`;
  } else if (verdict === 'CAUTION') {
    const topWarn = failingChecks[0]?.summary || warningChecks[0]?.summary || 'Some liquidity or age metrics need care.';
    plainEnglishHeadline = `Watch out before swapping: ${topWarn}`;
  } else {
    const topFail = failingChecks[0]?.summary || 'Multiple critical rug-risk indicators triggered.';
    plainEnglishHeadline = `High risk detected: ${topFail}`;
  }

  const slippageTiers = [100, 500, 1000, 5000, 10000].map((usd) => ({
    tradeUsd: usd,
    estimatedImpactPct: estimateAmmPriceImpactPct(usd, topPoolReserveUsd),
  }));

  return {
    mint,
    score,
    verdict,
    verdictLabel,
    plainEnglishHeadline,
    token: {
      name: tokenAttr.name || cgTokenInfo?.attributes?.name || 'Unknown Token',
      symbol: tokenAttr.symbol || cgTokenInfo?.attributes?.symbol || mint.slice(0, 6),
      imageUrl: tokenAttr.image_url || cgTokenInfo?.attributes?.image_url || null,
      coingeckoCoinId: tokenAttr.coingecko_coin_id || cgTokenInfo?.attributes?.coingecko_coin_id || null,
      priceUsd,
      fdvUsd,
      marketCapUsd: Number(tokenAttr.market_cap_usd || 0) || null,
      totalReserveUsd,
      topPoolReserveUsd,
      topPoolAddress: topPool.address || null,
      topPoolName: topPool.name || null,
      poolAgeDays,
      volume24hUsd,
      priceChange24hPct: Number(topPool.price_change_percentage?.h24 || 0),
    },
    customSlippage: {
      tradeUsd: tradeSizeUsd,
      estimatedImpactPct: estimateAmmPriceImpactPct(tradeSizeUsd, topPoolReserveUsd),
    },
    slippageTiers,
    flow,
    onchain: onchainMint,
    checks,
  };
}
