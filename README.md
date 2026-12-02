# GeckoShield — Plain-English Solana Pre-Swap Safety Companion & Blink

> **Long Tail: Consumer Apps with CoinGecko Data (Superteam Earn × CoinGecko Hackathon)**  
> Paste any Solana token mint, symbol, or wallet address — get an instant **Green / Amber / Red** plain-English verdict backed by live CoinGecko Onchain data and direct Solana Mainnet RPC verification, plus a shareable **Solana Blink (Actions v2.2)**.

---

## Why GeckoShield?

Retail users on Solana shouldn't have to open ten DEX terminals to answer one everyday question: **"Is this token safe for me to buy right now?"**

GeckoShield hides all the raw blockchain and DEX complexity behind one calm, plain-English verdict:
- **0–100 Safety Score** (`Looks Safe to Swap` / `Proceed with Caution` / `High Risk — Think Twice`)
- **Live Authority Audit** directly on Solana Mainnet (SPL Mint Authority, Freeze Authority, and **Token-2022 Permanent Delegate / Transfer Fee** extensions)
- **Live Liquidity & Slippage Stress Test** for your actual trade size (`$100` to `$10,000+`) in **USD, CNY, EUR, GBP, or JPY**
- **Live Buy vs. Sell Pressure & Wash-Trade Detection** from recent on-chain DEX trades
- **Consumer Wallet Shield**: Connect Phantom/Solflare (or paste any public Solana address) to value all holdings and flag risky tokens in your wallet
- **Native Solana Actions / Blinks v2.2** (`/actions.json` and `/api/actions/check?mint=...`) so users can inspect token safety directly inside X/Dialect/Phantom and optionally stamp a signed on-chain **SPL Memo Safety Receipt**

---

## How CoinGecko API Is Used

GeckoShield uses **CoinGecko API & CoinGecko Onchain (GeckoTerminal)** data as the core engine behind every consumer verdict, slippage stress test, and wallet valuation:

1. **Token Overview & Top Pools** (`/networks/solana/tokens/{mint}?include=top_pools`): Live USD price, total indexed DEX reserve USD, 24h volume, FDV, and pool creation timestamps for pool-age rug checks.
2. **Token Info & Trust Metadata** (`/networks/solana/tokens/{mint}/info`): Token branding, CoinGecko coin ID, and GT trust score fallback.
3. **Pool OHLCV Candles** (`/networks/solana/pools/{pool}/ohlcv/hour`): Renders the live 24-hour price sparkline directly from on-chain pool trades.
4. **Live Recent DEX Trades** (`/networks/solana/pools/{pool}/trades`): Computes buy vs. sell volume ratios, unique trader counts (wash-trade screening), and anomalous trade flags.
5. **Trending Solana Pools** (`/networks/solana/trending_pools`): Powers one-click live consumer safety checks on the hottest Solana tokens right now.
6. **Multi-Token Onchain Prices** (`/simple/networks/solana/token_price/{mints}`): Batch-prices all SPL / Token-2022 holdings inside the Wallet Shield scanner.
7. **Fiat Currency Rates** (`/simple/price`): Converts prices, liquidity, and wallet balances into USD, CNY, EUR, GBP, and JPY for everyday global users.

**Seamless Pro / Analyst Tier Upgrade:**
- Works out of the box with zero API key for immediate local judging.
- When `COINGECKO_API_KEY` is added to `.env` (`COINGECKO_API_TIER=pro`), all requests automatically upgrade to `https://pro-api.coingecko.com/api/v3/onchain/...` using `x-cg-pro-api-key`.
- All data surfaces display explicit **CoinGecko API** attribution and an expandable live provenance log listing every endpoint URL and timestamp.

---

## How Solana Is Used

1. **Live Solana Mainnet Mint & Token-2022 Auditing (`getAccountInfo`, `getTokenLargestAccounts`)**:
   - Reads parsed SPL Token (`TokenkegQfe...`) and Token-2022 (`TokenzQdB...`) mint structs directly from Solana Mainnet RPC to verify `mintAuthority`, `freezeAuthority`, `permanentDelegate`, `transferFeeConfig`, and Top-10 holder concentration.
2. **Solana Wallet Connection & Portfolio Scanner (`getBalance`, `getTokenAccountsByOwner`)**:
   - Connects directly to browser wallets (**Phantom** / **Solflare**) or accepts any public Solana wallet address (read-only) to inspect SOL + SPL + Token-2022 holdings.
3. **Native Solana Actions / Blinks v2.2 (`/actions.json`, `GET` & `POST /api/actions/check`)**:
   - Returns Blink-compliant action cards (`X-Action-Version: 2.2`, `X-Blockchain-Ids: solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`).
   - `POST /api/actions/check` constructs a real serialized Solana transaction using `@solana/web3.js` with an **SPL Memo Program (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`)** instruction so users can stamp a verifiable on-chain safety audit receipt with their own wallet.

---

## Screenshots

![GeckoShield Live Solana Pre-Swap Safety Report](docs/geckoshield-live.png)

![GeckoShield Live Solana Wallet Shield Scan](docs/wallet-shield-scan.svg)

![GeckoShield Native Solana Actions / Blink v2.2 Endpoint](docs/solana-blink-v22.svg)

---

## Quickstart (Run Locally in 30 Seconds)

Prerequisites: **Node.js 20+**

```bash
git clone https://github.com/jason773902103-byte/geckoshield.git
cd geckoshield
cp .env.example .env
npm install
npm start
```

Open **http://localhost:3000** in your browser.

### Optional: Enable CoinGecko Hackathon Analyst/Pro API Key
Edit `.env`:
```env
COINGECKO_API_KEY=your_coingecko_analyst_key
COINGECKO_API_TIER=pro
```

### Run Tests
```bash
# Unit & Solana Actions/Blinks transaction verification tests (offline, instant)
npm test

# Include live Solana Mainnet RPC + CoinGecko Onchain API end-to-end tests
npm run test:live
```

---

## API & Solana Blink Endpoints

| Endpoint | Method | Description |
|---|---|---|
| `/api/check?mint=<MINT_OR_SYMBOL>&tradeUsd=500` | `GET` | Full plain-English pre-swap safety report + OHLCV + slippage stress test |
| `/api/wallet?address=<SOLANA_PUBKEY>` | `GET` | Wallet Shield scan (SOL + SPL/Token-2022 valuation & authority flags) |
| `/api/trending` | `GET` | Live trending Solana pools from CoinGecko Onchain API |
| `/actions.json` | `GET` | Solana Actions / Blinks discovery manifest |
| `/api/actions/check?mint=<MINT>` | `GET` | Live Solana Blink metadata card (`X-Action-Version: 2.2`) |
| `/api/actions/check?mint=<MINT>` | `POST` | Builds unsigned Solana SPL Memo Safety Receipt transaction (`{"account":"<PUBKEY>"}`) |

---

## Attribution

Market prices, pool liquidity, OHLCV candles, and DEX trade data are powered by the [CoinGecko API](https://www.coingecko.com/en/api).
