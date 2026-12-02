# Bounty #1 Submission Guide — Long Tail: Consumer Apps with CoinGecko Data

- **Bounty URL:** https://earn.superteam.fun/listing/long-tail-consumer-apps-with-coingecko-data
- **Sponsor:** CoinGecko × Superteam Earn
- **Prize Pool:** 1st **$3,000 USDC** + 1yr CoinGecko Lite Plan ($5,988) | 2nd **$2,000 USDC** + Lite Plan | 3rd **$1,250 USDC** + Lite Plan | 4th–5th: 1yr Analyst Plan ($1,548)
- **Payout Rail:** Native **USDC on Solana** directly to your Superteam Earn Solana wallet
- **Deadline:** **2026-12-15 23:59:59 UTC** (2026-12-16 07:59:59 北京时间)
- **Complimentary CoinGecko Analyst Key Deadline:** **2026-12-12 23:59 UTC** (optional — app already works without a key, but claiming the free Analyst key gives 500k calls / 500 RPM for your live demo!)

---

## Step-by-Step Submission Checklist

1. **Create a Public GitHub Repository** (e.g., `geckoshield`) and push this folder:
   ```bash
   cd C:\Users\LS\.gemini\antigravity\scratch\bounty-hunt\geckoshield
   git remote add origin https://github.com/<YOUR_GITHUB>/geckoshield.git
   git push -u origin main
   ```
   *(Never commit `.env`! `.gitignore` already excludes it.)*

2. **Deploy a Live Demo URL (Free in 2 minutes):**
   - Push to **Render.com** (Web Service, Start Command: `npm start`) or **Railway** or **Fly.io**, set `PUBLIC_BASE_URL=https://your-app.onrender.com` (and optionally `COINGECKO_API_KEY` from the hackathon form).
   - Take **2–4 screenshots** of your live app (1. BONK Green Safe verdict + sparkline + slippage table; 2. Wallet Shield scan; 3. Blink endpoint JSON/card) and add them to `README.md` under `## Screenshots` (the hackathon checklist explicitly asks for 2–4 screenshots or GIFs in README!).

3. **Record a ≤3-Minute Demo Video (YouTube Unlisted / Loom / X):**
   - **0:00–0:25:** Show the problem: newcomers buying Solana tokens without checking mint/freeze authorities, Token-2022 permanent delegate, or AMM slippage.
   - **0:25–1:15:** Open GeckoShield, click BONK & a live CoinGecko Trending Solana pool -> show the instant 0–100 plain-English verdict, live fiat switcher (USD/CNY/EUR), 24h OHLCV sparkline, buy/sell pressure bar, and `$100–$10,000` slippage table.
   - **1:15–2:00:** Switch to **Wallet Shield**, connect Phantom (or paste a public Solana wallet) -> show live CoinGecko portfolio valuation + SPL/Token-2022 authority flags.
   - **2:00–2:45:** Click **Inspect Blink JSON** (`/api/actions/check?mint=...`) and **Stamp On-Chain Memo Receipt** -> explain how Solana Actions v2.2 lets anyone inspect safety right inside a Blink and stamp an on-chain Memo receipt.
   - **2:45–3:00:** Show CoinGecko attribution + live provenance drawer + `npm test` passing cleanly.

4. **Copy-Paste Superteam Earn Submission Form Fields:**
   - **Public GitHub repository:** `https://github.com/jason773902103-byte/geckoshield`
   - **Demo video (up to 3 minutes):** `<YOUR_YOUTUBE_OR_LOOM_URL>`
   - **Project name and one-line pitch:**
     `GeckoShield — Plain-English Solana pre-swap safety companion, Wallet Shield, and native Solana Blink powered by CoinGecko Onchain API & live Solana RPC.`
   - **What role does Coingecko API play in your project?**
     `CoinGecko API drives every market, liquidity, and trade-flow check in GeckoShield: Onchain Token & Top Pools for reserve depth and pool age, Token Info for GT Score, Pool OHLCV for live 24h price sparklines, Pool Trades for real-time buy/sell pressure and wash-trade detection, Trending Pools for one-click discovery, Multi-Token Onchain Prices for Wallet Shield valuation, and Simple Fiat Prices for multi-currency display (USD/CNY/EUR/GBP/JPY). It seamlessly upgrades from public endpoints to Pro/Analyst endpoints via COINGECKO_API_KEY.`
   - **How does your project use Solana?**
     `GeckoShield integrates directly with Solana Mainnet in three ways: (1) Live Solana JSON-RPC mint auditing (getAccountInfo jsonParsed & getTokenLargestAccounts) to verify SPL Token and Token-2022 mintAuthority, freezeAuthority, permanentDelegate, transferFeeConfig, and holder concentration; (2) Wallet Shield via Phantom/Solflare wallet connect and getBalance/getTokenAccountsByOwner across both SPL and Token-2022 programs; and (3) Native Solana Actions / Blinks v2.2 (/actions.json and GET/POST /api/actions/check) that build real unsigned SPL Memo transactions via @solana/web3.js to stamp verifiable safety audit receipts on-chain.`
   - **Team members' X handles:** `<@YOUR_X_HANDLE>`
   - **Any feedback on building with Coingecko API? (optional):**
     `Unified onchain token + top_pools + trades + OHLCV endpoints made building a consumer-grade pre-swap safety engine remarkably clean. Exposing SPL Token-2022 extension flags (like permanentDelegate and transferFeeBps) directly alongside /tokens/{address}/info would be a great future addition.`
