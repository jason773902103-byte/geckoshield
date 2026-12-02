import {
  PublicKey,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';

export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

export function isValidSolanaAddress(address) {
  if (typeof address !== 'string' || address.length < 32 || address.length > 44) return false;
  try {
    const pk = new PublicKey(address);
    return pk.toBase58() === address;
  } catch {
    return false;
  }
}

export class SolanaRpcClient {
  constructor({ rpcUrl = 'https://api.mainnet-beta.solana.com', fetchImpl = fetch } = {}) {
    this.rpcUrl = rpcUrl;
    this.fetch = fetchImpl;
  }

  async rpcCall(method, params = []) {
    const res = await this.fetch(this.rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      throw new Error(`Solana RPC HTTP ${res.status} on ${method}`);
    }
    const json = await res.json();
    if (json.error) {
      const err = new Error(`Solana RPC ${method} error: ${json.error.message || JSON.stringify(json.error)}`);
      err.code = json.error.code;
      throw err;
    }
    return json.result;
  }

  /**
   * Inspect an SPL Token or Token-2022 mint directly on Solana Mainnet.
   */
  async inspectMint(mintAddress) {
    if (!isValidSolanaAddress(mintAddress)) {
      throw new Error('Invalid Solana mint address');
    }

    const accountRes = await this.rpcCall('getAccountInfo', [mintAddress, { encoding: 'jsonParsed' }]);
    const slot = accountRes?.context?.slot ?? null;
    const value = accountRes?.value;

    if (!value) {
      return {
        exists: false,
        slot,
        mint: mintAddress,
        rpcUrl: this.rpcUrl,
      };
    }

    const owner = value.owner;
    const isToken2022 = owner === TOKEN_2022_PROGRAM_ID;
    const isSplToken = owner === TOKEN_PROGRAM_ID || isToken2022;
    const parsed = value.data?.parsed;
    const info = parsed?.info || {};
    const extensions = Array.isArray(info.extensions) ? info.extensions : [];

    const transferFeeExt = extensions.find((e) => e.extension === 'transferFeeConfig');
    const permanentDelegateExt = extensions.find((e) => e.extension === 'permanentDelegate');
    const defaultAccountStateExt = extensions.find((e) => e.extension === 'defaultAccountState');

    const supplyRaw = info.supply ? BigInt(info.supply) : null;
    const decimals = typeof info.decimals === 'number' ? info.decimals : null;
    const uiSupply = supplyRaw !== null && decimals !== null
      ? Number(supplyRaw) / Math.pow(10, decimals)
      : null;

    // Fetch largest accounts (gracefully tolerate RPC rate-limits on giant tokens like BONK/USDC)
    let largestHolders = null;
    let top10ConcentrationPct = null;
    let largestAccountsNote = null;
    try {
      const largest = await this.rpcCall('getTokenLargestAccounts', [mintAddress]);
      const list = largest?.value || [];
      if (list.length > 0 && supplyRaw && supplyRaw > 0n) {
        const top10 = list.slice(0, 10);
        const top10Sum = top10.reduce((acc, item) => acc + BigInt(item.amount || '0'), 0n);
        top10ConcentrationPct = Number((top10Sum * 10000n) / supplyRaw) / 100;
        largestHolders = top10.map((h) => ({
          address: h.address,
          uiAmount: h.uiAmount,
          sharePct: Number((BigInt(h.amount || '0') * 10000n) / supplyRaw) / 100,
        }));
      }
    } catch (e) {
      largestAccountsNote = `Public RPC skipped getTokenLargestAccounts (${e.message.slice(0, 80)})`;
    }

    return {
      exists: true,
      slot,
      mint: mintAddress,
      ownerProgram: owner,
      programLabel: isToken2022 ? 'SPL Token-2022' : (isSplToken ? 'SPL Token' : 'Non-Token Account'),
      isSplToken,
      isToken2022,
      isInitialized: Boolean(info.isInitialized),
      decimals,
      supplyRaw: info.supply ?? null,
      uiSupply,
      mintAuthority: info.mintAuthority ?? null,
      freezeAuthority: info.freezeAuthority ?? null,
      extensions: extensions.map((e) => e.extension),
      hasTransferFee: Boolean(transferFeeExt),
      transferFeeBps: transferFeeExt?.state?.newerTransferFee?.transferFeeBasisPoints ?? null,
      permanentDelegate: permanentDelegateExt?.state?.delegate ?? null,
      defaultFrozen: defaultAccountStateExt?.state?.accountState === 'frozen',
      top10ConcentrationPct,
      largestHolders,
      largestAccountsNote,
      rpcUrl: this.rpcUrl,
      fetchedAt: new Date().toISOString(),
    };
  }

  /**
   * Read native SOL + SPL & Token-2022 token balances for any Solana wallet.
   */
  async getWalletHoldings(walletAddress) {
    if (!isValidSolanaAddress(walletAddress)) {
      throw new Error('Invalid Solana wallet address');
    }

    const [balRes, splRes, t22Res] = await Promise.all([
      this.rpcCall('getBalance', [walletAddress]),
      this.rpcCall('getTokenAccountsByOwner', [walletAddress, { programId: TOKEN_PROGRAM_ID }, { encoding: 'jsonParsed' }]),
      this.rpcCall('getTokenAccountsByOwner', [walletAddress, { programId: TOKEN_2022_PROGRAM_ID }, { encoding: 'jsonParsed' }]).catch(() => ({ value: [] })),
    ]);

    const solBalance = (balRes?.value ?? 0) / 1e9;
    const slot = balRes?.context?.slot ?? null;

    const allAccounts = [...(splRes?.value || []), ...(t22Res?.value || [])];
    const tokenMap = new Map();
    for (const acc of allAccounts) {
      const parsed = acc?.account?.data?.parsed?.info;
      if (!parsed?.mint) continue;
      const uiAmount = Number(parsed.tokenAmount?.uiAmount || 0);
      if (uiAmount <= 0) continue;
      const prev = tokenMap.get(parsed.mint);
      tokenMap.set(parsed.mint, {
        mint: parsed.mint,
        uiAmount: (prev?.uiAmount || 0) + uiAmount,
        decimals: parsed.tokenAmount?.decimals ?? 0,
        program: acc.account.owner === TOKEN_2022_PROGRAM_ID ? 'Token-2022' : 'SPL',
      });
    }

    return {
      wallet: walletAddress,
      slot,
      solBalance,
      tokens: [...tokenMap.values()],
      fetchedAt: new Date().toISOString(),
    };
  }

  /**
   * Build a real unsigned Solana Transaction containing an SPL Memo instruction
   * recording a GeckoShield safety receipt on-chain (used by Solana Actions / Blinks POST).
   */
  async buildSafetyReceiptTransaction({ payerAddress, mint, symbol, score, verdict }) {
    if (!isValidSolanaAddress(payerAddress)) {
      throw new Error('Invalid payer Solana public key');
    }
    const payer = new PublicKey(payerAddress);
    const blockhashRes = await this.rpcCall('getLatestBlockhash', [{ commitment: 'finalized' }]);
    const blockhash = blockhashRes?.value?.blockhash;
    if (!blockhash) throw new Error('Could not fetch latest Solana blockhash');

    const memoText = `GeckoShield|mint=${mint}|sym=${symbol || 'UNK'}|score=${score}/100|verdict=${verdict}|ts=${new Date().toISOString()}`;
    const memoIx = new TransactionInstruction({
      keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
      programId: MEMO_PROGRAM_ID,
      data: Buffer.from(memoText, 'utf8'),
    });

    const tx = new Transaction({
      feePayer: payer,
      recentBlockhash: blockhash,
    }).add(memoIx);

    const serialized = tx.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });

    return {
      transaction: serialized.toString('base64'),
      memoText,
      blockhash,
    };
  }
}
