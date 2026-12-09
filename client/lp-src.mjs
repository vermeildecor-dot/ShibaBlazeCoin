// Blaze LaunchPad browser toolkit. Bundled to public/launchpad/lp.js (window.LP).
import "./polyfill.mjs";
import BN from "bn.js";
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, VersionedTransaction, TransactionMessage, ComputeBudgetProgram } from "@solana/web3.js";
import { NATIVE_MINT, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { DynamicBondingCurveClient, deriveDbcPoolAddress, deriveBaseKeyForLocker, deriveLockerEscrowAddress, ActivationType, BaseFeeMode, buildCurve, CollectFeeMode, DammV2BaseFeeMode, DammV2DynamicFeeMode,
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
  // fee = everything the buyer pays: the trading share (creator + LaunchPad) PLUS Meteora's protocol share and any referral cut.
  // (Until 2026-12-09 this returned only the trading share, which understated the fee by 20%.)
  const part = x => (x == null ? 0n : BigInt(x.toString()));
  const fee = part(q.tradingFee ?? q.fee?.trading) + part(q.protocolFee ?? q.fee?.protocol) + part(q.referralFee ?? q.fee?.referral);
  return { out: s(q.outputAmount || q.amountOut), minOut: s(q.minimumAmountOut), fee: fee.toString(), raw: q };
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

// ---- the creator's 3% vesting (added 2026-12-09) ----
// At graduation Meteora puts the creator's locked tokens in a Jupiter Lock escrow (program LocpQguc…, already in ALLOWED)
// whose recipient is the pool's creator. Layout and instruction from the program's own on-chain IDL (locker 0.4.0):
// VestingEscrow = 8-byte discriminator, recipient, token_mint, creator, base (32 bytes each), 4 flag bytes, 4 padding,
// then u64s: cliff_time, frequency, cliff_unlock_amount, amount_per_period, number_of_period, total_claimed_amount,
// vesting_start_time, cancelled_at. claim(max_amount: u64) pays whatever is unlocked and not yet claimed, up to max_amount.
export const LOCKER = "LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn";
const ESCROW_DISC = [244, 119, 183, 4, 73, 116, 135, 195], CLAIM_DISC = [62, 198, 214, 193, 213, 159, 108, 210];
export const vestingEscrow = pool => deriveLockerEscrowAddress(deriveBaseKeyForLocker(pk(pool))).toBase58();
// null before graduation (no escrow yet). Amounts are raw token units (6 decimals) as strings; times are unix seconds.
export async function vestingInfo(pool, nowSec) {
  const escrow = vestingEscrow(pool), acc = await conn.getAccountInfo(pk(escrow), "confirmed");
  if (!acc || acc.data.length < 208 || !ESCROW_DISC.every((b, i) => acc.data[i] === b)) return null;
  const d = acc.data, key = o => new PublicKey(d.subarray(o, o + 32)).toBase58();
  const u = o => { let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(d[o + i]); return v; };
  const v = { escrow, recipient: key(8), mint: key(40), cliffTime: u(144), frequency: u(152), cliffUnlock: u(160), perPeriod: u(168),
    periods: u(176), claimed: u(184), start: u(192), cancelledAt: u(200) };
  const now = BigInt(Math.floor(nowSec ?? Date.now() / 1000)), total = v.cliffUnlock + v.perPeriod * v.periods;
  let done = 0n; if (now >= v.cliffTime && v.frequency > 0n) { done = (now - v.cliffTime) / v.frequency; if (done > v.periods) done = v.periods; }
  const unlocked = now < v.cliffTime ? 0n : v.cliffUnlock + done * v.perPeriod;
  const next = now < v.cliffTime ? (v.cliffUnlock > 0n ? v.cliffTime : v.cliffTime + v.frequency) // first unlock still ahead
    : done >= v.periods ? null : v.cliffTime + (done + 1n) * v.frequency;
  const s = x => x.toString();
  return { escrow, recipient: v.recipient, mint: v.mint, total: s(total), unlocked: s(unlocked), claimed: s(v.claimed),
    claimable: s(unlocked > v.claimed ? unlocked - v.claimed : 0n), periodsDone: Number(done), periods: Number(v.periods),
    perPeriod: s(v.perPeriod), nextUnlock: next == null ? null : Number(next), start: Number(v.start), cancelled: v.cancelledAt > 0n };
}
// The recipient (the token's creator) claims everything unlocked so far into their own token account (made if missing).
export async function buildVestingClaim({ recipient, pool }) {
  const info = await vestingInfo(pool);
  if (!info) throw new Error("This token has no vesting lock yet. It's created at graduation.");
  if (info.recipient !== pk(recipient).toBase58()) throw new Error("Only the token's creator can claim its vested tokens.");
  const mint = pk(info.mint), escrow = pk(info.escrow), me = pk(recipient), TOKEN = pk("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"), prog = pk(LOCKER);
  const escrowToken = getAssociatedTokenAddressSync(mint, escrow, true), myToken = getAssociatedTokenAddressSync(mint, me);
  const [eventAuthority] = PublicKey.findProgramAddressSync([new TextEncoder().encode("__event_authority")], prog);
  const data = new Uint8Array(16); data.set(CLAIM_DISC); data.fill(255, 8); // max_amount = u64 max: claim all that is unlocked
  const tx = new Transaction();
  tx.add(createAssociatedTokenAccountIdempotentInstruction(me, myToken, me, mint));
  tx.add(new TransactionInstruction({ programId: prog, data: Buffer.from(data), keys: [
    { pubkey: escrow, isSigner: false, isWritable: true }, { pubkey: escrowToken, isSigner: false, isWritable: true },
    { pubkey: me, isSigner: true, isWritable: true }, { pubkey: myToken, isSigner: false, isWritable: true },
    { pubkey: TOKEN, isSigner: false, isWritable: false }, { pubkey: eventAuthority, isSigner: false, isWritable: false },
    { pubkey: prog, isSigner: false, isWritable: false }] }));
  return finish(tx, recipient);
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
