const $ = (id) => document.getElementById(id);

let currentMode = 'token';
let lastTokenReport = null;
let lastWalletReport = null;
let connectedWallet = null;

const FIAT_SYMBOLS = { usd: '$', cny: '¥', eur: '€', gbp: '£', jpy: '¥' };

function formatMoney(usdAmount, fiatRates = { usd: 1 }) {
  const code = $('fiatSelect').value || 'usd';
  const rate = code === 'usd' ? 1 : Number(fiatRates?.[code] || 1);
  const sym = FIAT_SYMBOLS[code] || '$';
  const val = Number(usdAmount || 0) * rate;
  if (!Number.isFinite(val)) return `${sym}0`;
  if (val >= 1e9) return `${sym}${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `${sym}${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `${sym}${Math.round(val).toLocaleString()}`;
  if (val >= 1) return `${sym}${val.toFixed(2)}`;
  if (val >= 0.0001) return `${sym}${val.toFixed(6)}`;
  return val === 0 ? `${sym}0` : `${sym}${val.toExponential(2)}`;
}

function showLoading(msg) {
  $('statusBox').textContent = msg;
  $('statusBox').classList.remove('hidden');
  $('errorBox').classList.add('hidden');
}

function hideLoading() {
  $('statusBox').classList.add('hidden');
}

function showError(msg) {
  hideLoading();
  $('errorBox').textContent = msg;
  $('errorBox').classList.remove('hidden');
}

function renderSparkline(ohlcv = []) {
  const wrap = $('sparklineWrap');
  if (!ohlcv.length) {
    wrap.innerHTML = '<div style="font-size:13px;color:var(--muted);padding-top:42px;text-align:center;">No recent hourly candles returned for top pool.</div>';
    return;
  }
  const closes = ohlcv.map((c) => Number(c.close)).filter(Number.isFinite);
  if (closes.length < 2) {
    wrap.innerHTML = '<div style="font-size:13px;color:var(--muted);padding-top:42px;text-align:center;">Not enough candle points yet.</div>';
    return;
  }
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min || 1;
  const w = 360;
  const h = 110;
  const pad = 8;

  const points = closes.map((v, i) => {
    const x = pad + (i / (closes.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const isUp = closes[closes.length - 1] >= closes[0];
  const stroke = isUp ? '#10b981' : '#ef4444';
  const areaPoints = `${pad},${h - pad} ${points.join(' ')} ${w - pad},${h - pad}`;

  wrap.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" width="100%" height="110" preserveAspectRatio="none">
      <defs>
        <linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${stroke}" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="${stroke}" stop-opacity="0.0"/>
        </linearGradient>
      </defs>
      <polygon points="${areaPoints}" fill="url(#sparkFill)"/>
      <polyline points="${points.join(' ')}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
}

function renderTokenReport(report) {
  lastTokenReport = report;
  $('walletReport').classList.add('hidden');
  $('tokenReport').classList.remove('hidden');

  const rates = report.fiatRates || { usd: 1 };
  const ring = $('scoreRing');
  ring.className = `score-ring ${report.verdict}`;
  $('scoreNum').textContent = report.score;

  $('tokenImg').src = report.token.imageUrl || '/shield-icon.svg';
  $('tokenName').textContent = `${report.token.name} (${report.token.symbol})`;
  const badge = $('verdictBadge');
  badge.className = `badge ${report.verdict}`;
  badge.textContent = report.verdictLabel;
  $('verdictHeadline').textContent = report.plainEnglishHeadline;

  $('statPrice').textContent = formatMoney(report.token.priceUsd, rates);
  const chg = report.token.priceChange24hPct;
  $('statChange').innerHTML = `<span class="${chg >= 0 ? 'pos' : 'neg'}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% (24h)</span>`;
  $('statLiquidity').textContent = formatMoney(report.token.totalReserveUsd, rates);
  $('statPools').textContent = `${report.pools.length} top pool(s) indexed`;

  $('statTradeLabel').textContent = formatMoney(report.customSlippage.tradeUsd, rates);
  $('statSlippage').textContent = `~${report.customSlippage.estimatedImpactPct}%`;
  $('statPoolAge').textContent = report.token.poolAgeDays !== null
    ? `Pool age: ${Math.round(report.token.poolAgeDays)} days`
    : 'Pool age unavailable';

  $('statVolume').textContent = formatMoney(report.token.volume24hUsd, rates);
  $('statProgram').textContent = report.onchain?.programLabel || 'SPL Token';
  $('slotLabel').textContent = report.provenance?.solanaSlot
    ? `Solana Slot #${report.provenance.solanaSlot.toLocaleString()}`
    : 'Solana Mainnet';

  // Render checks
  $('checksList').innerHTML = report.checks.map((c) => {
    const icon = c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✕';
    return `
      <div class="check-item">
        <span class="dot ${c.status}">${icon}</span>
        <div>
          <div class="check-title">${escapeHtml(c.title)}</div>
          <div class="check-summary">${escapeHtml(c.summary)}</div>
          <div class="check-detail">${escapeHtml(c.detail)}</div>
        </div>
      </div>
    `;
  }).join('');

  // Sparkline
  renderSparkline(report.ohlcv);

  // Flow bar
  const f = report.flow || {};
  const buyPct = Math.max(0, Math.min(100, 100 - (f.sellRatioPct ?? 50)));
  const sellPct = 100 - buyPct;
  $('buyBar').style.width = `${buyPct}%`;
  $('sellBar').style.width = `${sellPct}%`;
  $('flowSample').textContent = `${f.sampleSize || 0} recent trades`;
  $('flowCaption').textContent = f.sampleSize
    ? `Buys: ${f.buyCount} (${formatMoney(f.buyVolumeUsd, rates)}) · Sells: ${f.sellCount} (${formatMoney(f.sellVolumeUsd, rates)}) · ${f.uniqueTraders} unique wallets`
    : 'No recent pool trade sample returned.';

  // Slippage table
  $('slippageBody').innerHTML = report.slippageTiers.map((row) => {
    const guide = row.estimatedImpactPct < 1
      ? '<span class="pos">Low impact</span>'
      : row.estimatedImpactPct < 5
        ? '<span style="color:var(--warn)">Split order</span>'
        : '<span class="neg">High slippage</span>';
    return `<tr><td>${formatMoney(row.tradeUsd, rates)}</td><td>~${row.estimatedImpactPct}%</td><td>${guide}</td></tr>`;
  }).join('');

  // Blink section
  const blinkUrl = `${window.location.origin}/api/actions/check?mint=${encodeURIComponent(report.mint)}`;
  $('blinkUrl').textContent = blinkUrl;
  $('previewBlinkLink').href = blinkUrl;
  $('receiptStatus').textContent = '';

  // Provenance
  $('provenanceList').innerHTML = (report.provenance?.sources || []).map((s) =>
    `<li><strong>${escapeHtml(s.label)}:</strong> <code>${escapeHtml(s.url)}</code> (${escapeHtml(s.fetchedAt || '')})</li>`
  ).join('') + `<li><strong>Solana RPC:</strong> <code>${escapeHtml(report.provenance?.solanaRpc || '')}</code></li>`;
}

function renderWalletReport(report) {
  lastWalletReport = report;
  $('tokenReport').classList.add('hidden');
  $('walletReport').classList.remove('hidden');

  const rates = report.fiatRates || { usd: 1 };
  $('walletTotalVal').textContent = formatMoney(report.totalPortfolioUsd, rates);
  $('walletAddrShort').textContent = `${report.wallet.slice(0, 6)}...${report.wallet.slice(-6)}`;
  $('walletSolBal').textContent = `${report.solBalance.toFixed(4)} SOL`;
  $('walletSolVal').textContent = formatMoney(report.solValueUsd, rates);
  $('walletTokCount').textContent = `${report.tokenCount} tokens`;

  const flagBadge = $('walletFlagSummary');
  if (report.flaggedCount === 0) {
    flagBadge.className = 'badge SAFE';
    flagBadge.textContent = 'No Critical Flags';
  } else {
    flagBadge.className = 'badge CAUTION';
    flagBadge.textContent = `${report.flaggedCount} Token(s) Flagged`;
  }

  $('walletTokensList').innerHTML = report.tokens.length === 0
    ? '<div style="color:var(--muted);font-size:13px;">No SPL tokens held in this wallet.</div>'
    : report.tokens.slice(0, 15).map((t) => `
      <div class="check-item" style="justify-content:space-between;align-items:center;">
        <div>
          <div class="check-title">${escapeHtml(t.mint.slice(0, 8))}...${escapeHtml(t.mint.slice(-6))} (${escapeHtml(t.program)})</div>
          <div class="check-summary">Balance: ${Number(t.uiAmount).toLocaleString()} · Est. Value: ${formatMoney(t.valueUsd, rates)}</div>
          <div class="check-detail">${t.flags.length ? t.flags.map(escapeHtml).join(' · ') : 'No on-chain authority red flags'}</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span class="badge ${t.riskLevel}">${t.riskLevel}</span>
          <button class="chip" type="button" data-check-mint="${escapeHtml(t.mint)}">Inspect</button>
        </div>
      </div>
    `).join('');

  $('walletTokensList').querySelectorAll('[data-check-mint]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchMode('token');
      runTokenCheck(btn.dataset.checkMint);
    });
  });
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

async function runTokenCheck(mintOrQuery) {
  const q = String(mintOrQuery || '').trim();
  if (!q) return;
  $('queryInput').value = q;
  const tradeUsd = Number($('tradeSizeInput').value) || 500;
  showLoading(`Inspecting ${q} on Solana Mainnet RPC & CoinGecko Onchain API...`);
  try {
    const res = await fetch(`/api/check?mint=${encodeURIComponent(q)}&tradeUsd=${encodeURIComponent(tradeUsd)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    hideLoading();
    renderTokenReport(data);
  } catch (err) {
    showError(err.message);
  }
}

async function runWalletScan(address) {
  const addr = String(address || '').trim();
  if (!addr) return;
  $('queryInput').value = addr;
  showLoading(`Scanning Solana wallet ${addr.slice(0, 8)}... via RPC & CoinGecko API...`);
  try {
    const res = await fetch(`/api/wallet?address=${encodeURIComponent(addr)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    hideLoading();
    renderWalletReport(data);
  } catch (err) {
    showError(err.message);
  }
}

function switchMode(mode) {
  currentMode = mode;
  document.querySelectorAll('.mode-tab').forEach((el) => el.classList.toggle('active', el.dataset.mode === mode));
  if (mode === 'token') {
    $('heroTitle').textContent = 'Is this Solana token safe to buy?';
    $('heroSubtitle').textContent = 'Paste any Solana token mint address or ticker. GeckoShield checks live CoinGecko liquidity, recent DEX trades, and Solana Mainnet mint/freeze authorities in plain English.';
    $('queryInput').placeholder = 'Paste Solana mint address or symbol (e.g. DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 or BONK)';
    $('checkBtn').textContent = 'Check Safety';
    $('tradeSizeWrap').classList.remove('hidden');
    $('tokenChips').classList.remove('hidden');
  } else {
    $('heroTitle').textContent = 'Scan any Solana wallet for risky tokens';
    $('heroSubtitle').textContent = 'Connect Phantom/Solflare or paste any public Solana wallet address to value holdings with CoinGecko and audit SPL/Token-2022 mint authorities.';
    $('queryInput').placeholder = 'Paste a Solana wallet public key (read-only, never asks for seed phrase)';
    $('checkBtn').textContent = 'Scan Wallet';
    $('tradeSizeWrap').classList.add('hidden');
    $('tokenChips').classList.add('hidden');
  }
}

async function loadTrending() {
  try {
    const res = await fetch('/api/trending');
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.pools)) throw new Error('Could not load trending pools');
    $('trendingGrid').innerHTML = data.pools.map((p) => `
      <div class="trend-card" data-mint="${escapeHtml(p.mint)}">
        <div class="trend-top">
          <span>${escapeHtml(p.symbol)}</span>
          <span class="${p.priceChange24hPct >= 0 ? 'pos' : 'neg'}">${p.priceChange24hPct >= 0 ? '+' : ''}${p.priceChange24hPct.toFixed(1)}%</span>
        </div>
        <div class="trend-sub">${escapeHtml(p.poolName || '')}</div>
        <div class="trend-sub">Liq: $${Math.round(p.reserveUsd).toLocaleString()} · Vol24h: $${Math.round(p.volume24hUsd).toLocaleString()}</div>
      </div>
    `).join('');
    $('trendingGrid').querySelectorAll('.trend-card').forEach((card) => {
      card.addEventListener('click', () => {
        switchMode('token');
        runTokenCheck(card.dataset.mint);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  } catch {
    $('trendingGrid').innerHTML = '<div style="font-size:13px;color:var(--muted);">Live trending feed temporarily rate-limited. Use the search box above to check any mint directly.</div>';
  }
}

// Event wiring
document.querySelectorAll('.mode-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchMode(btn.dataset.mode));
});

$('searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('queryInput').value.trim();
  if (currentMode === 'token') runTokenCheck(q);
  else runWalletScan(q);
});

document.querySelectorAll('.chip[data-mint]').forEach((btn) => {
  btn.addEventListener('click', () => runTokenCheck(btn.dataset.mint));
});

$('fiatSelect').addEventListener('change', () => {
  if (currentMode === 'token' && lastTokenReport) renderTokenReport(lastTokenReport);
  if (currentMode === 'wallet' && lastWalletReport) renderWalletReport(lastWalletReport);
});

$('copyBlinkBtn').addEventListener('click', async () => {
  const txt = $('blinkUrl').textContent;
  await navigator.clipboard.writeText(txt).catch(() => {});
  $('copyBlinkBtn').textContent = 'Copied!';
  setTimeout(() => { $('copyBlinkBtn').textContent = 'Copy Blink URL'; }, 1800);
});

$('connectWalletBtn').addEventListener('click', async () => {
  const provider = window.phantom?.solana || window.solflare || window.solana;
  if (!provider) {
    switchMode('wallet');
    showError('No browser Solana wallet detected (Phantom/Solflare). You can still paste any public Solana wallet address above for a read-only scan.');
    return;
  }
  try {
    const resp = await provider.connect();
    connectedWallet = resp.publicKey.toString();
    $('connectWalletBtn').textContent = `${connectedWallet.slice(0, 4)}...${connectedWallet.slice(-4)}`;
    switchMode('wallet');
    runWalletScan(connectedWallet);
  } catch (err) {
    showError(`Wallet connection cancelled: ${err.message}`);
  }
});

$('stampReceiptBtn').addEventListener('click', async () => {
  if (!lastTokenReport) return;
  const provider = window.phantom?.solana || window.solflare || window.solana;
  let account = connectedWallet;
  if (!account && provider) {
    try {
      const resp = await provider.connect();
      account = resp.publicKey.toString();
      connectedWallet = account;
      $('connectWalletBtn').textContent = `${account.slice(0, 4)}...${account.slice(-4)}`;
    } catch {
      $('receiptStatus').textContent = 'Wallet connection cancelled.';
      return;
    }
  }
  if (!account) {
    // Demonstrate the Blink POST unsigned transaction builder with a demo pubkey if no wallet extension is present
    $('receiptStatus').textContent = 'Connect Phantom or Solflare to sign an on-chain Solana Memo receipt, or test POST /api/actions/check directly via curl/Dialect.';
    return;
  }
  $('receiptStatus').textContent = 'Building Solana Actions Memo transaction...';
  try {
    const res = await fetch(`/api/actions/check?mint=${encodeURIComponent(lastTokenReport.mint)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    $('receiptStatus').textContent = `Built unsigned Solana Memo Tx (${data.transaction.slice(0, 24)}...). Ready to sign in wallet: ${data.message}`;
  } catch (err) {
    $('receiptStatus').textContent = `Error: ${err.message}`;
  }
});

// Initial load: load live BONK check & trending pools
loadTrending();
const urlMint = new URLSearchParams(window.location.search).get('mint');
runTokenCheck(urlMint || 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263');
