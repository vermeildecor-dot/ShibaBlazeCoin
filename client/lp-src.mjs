// Blaze LaunchPad browser toolkit. Bundled to public/launchpad/lp.js (window.LP).
import "./polyfill.mjs";
import BN from "bn.js";
import { Connection, Keypair, PublicKey, Transaction, VersionedTransaction, TransactionMessage, ComputeBudgetProgram } from "@solana/web3.js";
import { NATIVE_MINT, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { DynamicBondingCurveClient, deriveDbcPoolAddress, ActivationType, BaseFeeMode, buildCurve, CollectFeeMode, DammV2BaseFeeMode, DammV2DynamicFeeMode,
  MigratedCollectFeeMode, MigrationFeeOption, MigrationOption, TokenDecimal, TokenType, TokenAuthorityOption } from "@meteora-ag/dynamic-bonding-curve-sdk";

export const DBC = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
// Programs a LaunchPad transaction may touch; pages refuse to sign anything else.
export const ALLOWED = new Set([DBC, "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG", "LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn",
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s", "11111111111111111111111111111111", "ComputeBudget111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "SysvarRent111111111111111111111111111111111", "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo"]);
const SOL = 1e9;
let conn, client;
export function init(rpcUrl) { conn = new Connection(rpcUrl, "confirmed"); client = new DynamicBondingCurveClient(conn, "confirmed"); return conn; }
const pk = x => (x instanceof PublicKey ? x : new PublicKey(x));
const bn = x => new BN(String(x));

function check(tx) {
  for (const ix of tx.instructions) if (!ALLOWED.has(ix.programId.toBase58())) throw new Error("unexpected program " + ix.programId.toBase58());
  return tx;
}
async function finish(tx, payer) {
  if (!tx.instructions.some(i => i.programId.equals(ComputeBudgetProgram.programId)))
    tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }));
  tx.feePayer = pk(payer);
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  return check(tx);
}
export const serialize = tx => tx instanceof VersionedTransaction ? tx.serialize() : tx.serialize({ requireAllSignatures: false, verifySignatures: false });
// reads a signed transaction back (legacy or v0) as { instructions, signatures: [{ publicKey, signature }] } for the page's checks
export function fromBytes(b) {
  const vt = VersionedTransaction.deserialize(b);
  if (vt.version === "legacy") return Transaction.from(b);
  // program ids always sit in the static keys (never in a lookup table), so the page's checks need no lookups even if a
  // wallet adds a lookup table along with its own safety instructions
  const keys = vt.message.staticAccountKeys;
  return { instructions: vt.message.compiledInstructions.map(ix => ({ programId: keys[ix.programIdIndex], data: ix.data })),
    signatures: vt.signatures.map((signature, i) => ({ publicKey: keys[i], signature })) };
}
export const poolAddress = (mint, config) => deriveDbcPoolAddress(NATIVE_MINT, pk(mint), pk(config)).toBase58();
export const referralAccount = owner => getAssociatedTokenAddressSync(NATIVE_MINT, pk(owner)).toBase58();

// New token: returns the UNSIGNED tx, the mint address and the fresh mint key (the wallet signs first; see addMintSignature).
export async function buildLaunch({ creator, config, name, symbol, uri, firstBuySol, referral }) {
  const mint = Keypair.generate(), createPoolParam = { name, symbol, uri, payer: pk(creator), poolCreator: pk(creator), config: pk(config), baseMint: mint.publicKey };
  const tx = firstBuySol > 0
    ? await client.creator.createPoolWithFirstBuy({ createPoolParam, firstBuyParam: { buyer: pk(creator), buyAmount: bn(Math.round(firstBuySol * SOL)), minimumAmountOut: bn(0), referralTokenAccount: referral ? pk(referral) : null } })
    : await client.creator.createPool(createPoolParam);
  // Built the same way other Meteora DBC launchpads build theirs (checked on mainnet 2026-12-07): a v0 transaction holding
  // only Meteora's create instruction, no compute-budget instruction (a launch uses ~107k compute units, under the default).
  const ixs = check({ instructions: tx.instructions.filter(i => !i.programId.equals(ComputeBudgetProgram.programId)) }).instructions;
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const vtx = new VersionedTransaction(new TransactionMessage({ payerKey: pk(creator), recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());
  vtx.instructions = ixs; // what the page compares the wallet-signed copy against
  // Not pre-signed (2026-12-07, Solflare/Phantom guard rules): the creator's wallet signs first, then addMintSignature() adds the
  // new mint's signature to exactly the message the wallet signed. The mint key only lives in this page's memory.
  return { tx: vtx, mint: mint.publicKey.toBase58(), pool: poolAddress(mint.publicKey, config), mintKey: mint };
}
// signs the wallet-signed bytes with the new mint key, without changing the message (so the wallet's signature stays valid)
export function addMintSignature(signedBytes, mintKey) {
  const vt = VersionedTransaction.deserialize(signedBytes);
  vt.sign([mintKey]);
  return vt.serialize();
}

export async function poolInfo(pool) {
  const r = await client.state.getPool(pk(pool)); if (!r) return null;
  const p = r.poolState || r, cfg = await client.state.getPoolConfig(p.config);
  return { pool: p, raw: r.poolState ? r : { poolState: p }, config: cfg };
}
async function nowPoint() { const s = await conn.getSlot("confirmed"); return bn((await conn.getBlockTime(s)) || Math.floor(Date.now() / 1000)); }

// Quote a buy (sell=false, amount in lamports) or sell (sell=true, amount in raw token units).
export async function quote({ pool, amount, sell, slippageBps = 100, info }) {
  info = info || await poolInfo(pool);
  const q = client.pool.swapQuote({ virtualPool: info.raw, config: info.config, swapBaseForQuote: !!sell, amountIn: bn(amount), slippageBps, hasReferral: true, currentPoint: await nowPoint() });
  const s = x => (x == null ? null : x.toString());
  return { out: s(q.outputAmount || q.amountOut), minOut: s(q.minimumAmountOut), fee: s(q.tradingFee ?? q.fee?.trading), raw: q };
}

export async function buildSwap({ owner, pool, amount, minOut, sell, referral }) {
  const tx = await client.pool.swap({ owner: pk(owner), pool: pk(pool), amountIn: bn(amount), minimumAmountOut: bn(minOut || 0), swapBaseForQuote: !!sell, referralTokenAccount: referral ? pk(referral) : null });
  return finish(tx, owner);
}

export async function buildCreatorClaim({ creator, pool }) {
  const tx = await client.creator.claimCreatorTradingFee({ creator: pk(creator), payer: pk(creator), pool: pk(pool), maxBaseAmount: bn("18446744073709551615"), maxQuoteAmount: bn("18446744073709551615") });
  return finish(tx, creator);
}
export async function buildPartnerClaim({ feeClaimer, pool }) {
  const tx = await client.partner.claimPartnerTradingFee({ feeClaimer: pk(feeClaimer), payer: pk(feeClaimer), pool: pk(pool), maxBaseAmount: bn("18446744073709551615"), maxQuoteAmount: bn("18446744073709551615") });
  return finish(tx, feeClaimer);
}

// "Graduate now": anyone can push a full curve into its locked pool. Returns 1 or 2 txs to sign in order.
export async function buildGraduate({ payer, pool }) {
  const info = await poolInfo(pool), out = [];
  if (Number(info.pool.migrationProgress) < 2) out.push({ tx: await finish(await client.migration.createLocker({ payer: pk(payer), pool: pk(pool) }), payer) });
  const m = await client.migration.migrateToDammV2({ payer: pk(payer), pool: pk(pool) });
  const tx = await finish(m.transaction, payer); tx.partialSign(m.firstPositionNftKeypair, m.secondPositionNftKeypair);
  out.push({ tx });
  return out;
}

// ---- the launch template (DBC config), created once on mainnet by the owner from the admin page ----
// Same numbers as launchpad/rehearsal/template.mjs (real, not FAST), which passed rehearsal 1. A config can never be changed.
// Graduation boost (2026-12-07): graduation fee 8% = 1.52% creator (19% of it) + 1.48% LaunchPad + 5% Blaze buy & burn, all
// paid to the boost wallet (fee claimer), whose bot buys + burns and forwards the LaunchPad part to the treasury.
export const TEMPLATE = { supply: 1_000_000_000, startFeeBps: 9000, endFeeBps: 100, feePeriods: 60, feeSeconds: 120, creatorFeePct: 50,
  launchFeeSol: 0.03, gradFeePct: 8, gradCreatorPct: 19, boostPct: 5, poolFeeBps: 100, lockedLpPct: 100, vestTokens: 30_000_000, vestMonths: 6,
  supplyOnMigrationPct: 20, graduateSol: 85 };
function blazeCurve() {
  const T = TEMPLATE;
  return buildCurve({
    token: { tokenType: TokenType.SPLToken, tokenBaseDecimal: TokenDecimal.SIX, tokenQuoteDecimal: TokenDecimal.NINE,
      tokenAuthorityOption: TokenAuthorityOption.Immutable, totalTokenSupply: T.supply, leftover: 0 },
    fee: {
      baseFeeParams: { baseFeeMode: BaseFeeMode.FeeSchedulerExponential,
        feeSchedulerParam: { startingFeeBps: T.startFeeBps, endingFeeBps: T.endFeeBps, numberOfPeriod: T.feePeriods, totalDuration: T.feeSeconds } },
      dynamicFeeEnabled: true, collectFeeMode: CollectFeeMode.QuoteToken,
      creatorTradingFeePercentage: T.creatorFeePct, poolCreationFee: T.launchFeeSol, enableFirstSwapWithMinFee: false },
    migration: { migrationOption: MigrationOption.MET_DAMM_V2, migrationFeeOption: MigrationFeeOption.Customizable,
      migrationFee: { feePercentage: T.gradFeePct, creatorFeePercentage: T.gradCreatorPct },
      migratedPoolFee: { collectFeeMode: MigratedCollectFeeMode.QuoteToken, dynamicFee: DammV2DynamicFeeMode.Enabled,
        poolFeeBps: T.poolFeeBps, baseFeeMode: DammV2BaseFeeMode.FeeTimeSchedulerLinear } },
    liquidityDistribution: { partnerPermanentLockedLiquidityPercentage: 50, partnerLiquidityPercentage: 0,
      creatorPermanentLockedLiquidityPercentage: 50, creatorLiquidityPercentage: 0 },
    lockedVesting: { totalLockedVestingAmount: T.vestTokens, numberOfVestingPeriod: T.vestMonths, cliffUnlockAmount: 0,
      totalVestingDuration: T.vestMonths * 30 * 86400, cliffDurationFromMigrationTime: 0 },
    activationType: ActivationType.Timestamp,
    percentageSupplyOnMigration: T.supplyOnMigrationPct, migrationQuoteThreshold: T.graduateSol,
  });
}
// One transaction, paid and signed by the payer (the owner's payout wallet): creates the template with the LaunchPad treasury
// wallet as fee claimer and leftover receiver, plus the treasury's wrapped-SOL account that collects the referral share of
// trades on our pages (paid for by the payer). The treasury does not sign and needs no SOL for this.
// The template's own address is a fresh key made here, used once to sign, then thrown away (it controls nothing later).
export async function buildTemplate({ payer, treasury, boost }) {
  const cfg = Keypair.generate(), p = pk(payer), t = pk(treasury), referral = getAssociatedTokenAddressSync(NATIVE_MINT, t);
  const tx = await client.partner.createConfig2({ config: cfg.publicKey, feeClaimer: pk(boost), leftoverReceiver: t, payer: p, quoteMint: NATIVE_MINT, ...blazeCurve() });
  tx.add(createAssociatedTokenAccountIdempotentInstruction(p, referral, t, NATIVE_MINT));
  await finish(tx, p);
  tx.partialSign(cfg);
  return { tx, config: cfg.publicKey.toBase58(), referral: referral.toBase58() };
}
// reads a template back from the chain (for the admin page's after-check)
export async function readTemplate(config) {
  const c = await client.state.getPoolConfig(pk(config)); if (!c) return null;
  const s = x => (x && x.toBase58 ? x.toBase58() : x == null ? null : x.toString());
  return { feeClaimer: s(c.feeClaimer), leftoverReceiver: s(c.leftoverReceiver), quoteMint: s(c.quoteMint), migrationQuoteThreshold: s(c.migrationQuoteThreshold),
    creatorTradingFeePercentage: s(c.creatorTradingFeePercentage), migrationFeePercentage: s(c.migrationFeePercentage), creationFee: s(c.creationFee ?? c.poolCreationFee) };
}

export const ata = (owner, mint) => getAssociatedTokenAddressSync(pk(mint), pk(owner)).toBase58();
// price in SOL per whole token, from the curve's sqrt price (Q64.64); tokens have 6 decimals, SOL 9
export function priceSol(poolState) { const s = Number(BigInt(poolState.sqrtPrice.toString())) / 2 ** 64; return s * s * 1e-3; }
export { Keypair, PublicKey, Transaction, VersionedTransaction, TransactionMessage };
