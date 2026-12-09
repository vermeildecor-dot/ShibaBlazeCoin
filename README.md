# Blaze LaunchPad: browser code

This repository holds the browser code of **Blaze LaunchPad** ([launchpad.shibablazecoin.io](https://launchpad.shibablazecoin.io)),
the token launchpad of the ShibaBlazeCoin ($SBC) project ([shibablazecoin.io](https://shibablazecoin.io)).

It is published so that wallets, reviewers and users can see exactly what the site asks a wallet to sign.
It is the code that builds, checks and sends every LaunchPad transaction.

## What the LaunchPad does

- **Launch a token:** it creates a token on [Meteora's Dynamic Bonding Curve](https://docs.meteora.ag) (DBC) program, using one fixed launch template.
- **Buy and sell:** it trades a token on its bonding curve.
- **Graduate:** when a curve fills (85 SOL), anyone can move it into a permanently locked Meteora DAMM v2 pool.
- **Claim fees:** a token's creator can claim their share of its trading fees.

Every on-chain action is a call to Meteora's audited programs. The LaunchPad has no on-chain program of its own and never holds user funds.

## How the site treats your wallet

| Rule | Where in the code |
|---|---|
| Every transaction is built fresh in the browser and **simulated first** (`simulateTransaction`, `sigVerify: false`). If the simulation fails, the wallet is never opened. | `web/app.js`, `signSend()` |
| **The connected wallet always signs first.** Nothing is pre-signed by the site. | `web/app.js`, `signSend()`; `client/lp-src.mjs`, `buildLaunch()` |
| Swaps and fee claims have **one signer: your wallet.** | `client/lp-src.mjs`, `buildSwap()` and `buildCreatorClaim()` |
| A launch needs one extra signature: the **brand-new token's own mint key**. It is made in the page's memory, is never sent anywhere, and signs only **after** your wallet signs. It signs the same message without changing it, so your wallet's signature stays valid. | `client/lp-src.mjs`, `buildLaunch()` and `addMintSignature()` |
| **Program allow-list:** the page refuses to sign or send any transaction that calls a program outside `ALLOWED`. The only exceptions are the wallet's own safety instructions (Phantom's Lighthouse). | `client/lp-src.mjs`, `ALLOWED` and `check()`; `web/app.js`, `checkSigned()` |
| After signing, the page **re-checks the signed copy** before anything is sent. Every instruction it built must still be there, no unknown program may have been added, and your wallet's signature must be present. | `web/app.js`, `checkSigned()` |
| Transactions are sent with **preflight enabled**. | `web/app.js`, `signSend()` |
| Signing in to comment, like or chat uses **Sign In With Solana**. It is free, is not a transaction, and moves no funds. | `web/app.js`, `siws()` |
| The site **never asks for a private key or recovery phrase.** | (nowhere in the code) |

### Programs a LaunchPad transaction may call (`ALLOWED`)

| Program | Address |
|---|---|
| Meteora Dynamic Bonding Curve | `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` |
| Meteora DAMM v2 (graduated pools) | `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG` |
| Meteora Locker (creator vesting) | `LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn` |
| Metaplex Token Metadata | `metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s` |
| System, Compute Budget, SPL Token, Token-2022, Associated Token Account, Rent sysvar, Memo | standard Solana programs |

## The launch template (on-chain, cannot be changed)

Every LaunchPad token uses one Meteora DBC config. You can read it on-chain at
[`3fQWBdrzMpsK4eo49C6TWrERMgH2zwHvhqM1mJyxJMVc`](https://solscan.io/account/3fQWBdrzMpsK4eo49C6TWrERMgH2zwHvhqM1mJyxJMVc).
Its numbers are in `client/lp-src.mjs` (`TEMPLATE`):

- 1,000,000,000 supply and a fixed token authority, so no one can mint more.
- Graduation at 85 SOL.
- Liquidity permanently locked, 50% creator and 50% platform.
- A 3% creator allocation, vested over 6 months.

## Verify that the site runs this code

The live site serves `client/lp-src.mjs` bundled as `https://launchpad.shibablazecoin.io/launchpad/lp.js`. The build is reproducible:

```sh
npm ci
npm run build
sha256sum dist/lp.js
curl -s https://launchpad.shibablazecoin.io/launchpad/lp.js | sha256sum
```

The two fingerprints match. At the time of publishing, both were
`254f94a5827acabd0840c33848182cb4614524018021c7817c9eb9f18ee32037`.

The files in `web/` are what the site serves:

| File | Live address | Match |
|---|---|---|
| `web/app.js` | `https://launchpad.shibablazecoin.io/launchpad/app.js` | byte-for-byte |
| `web/create.html` | `https://launchpad.shibablazecoin.io/create` | identical, except for a bot-protection script Cloudflare inserts before `</body>` |
| `web/token.html` | `https://launchpad.shibablazecoin.io/t/<token address>` | identical, except for the same Cloudflare script |
| `web/user.html` | `https://launchpad.shibablazecoin.io/u/<wallet address>` | identical, except for the same Cloudflare script |

## What is not here

- **The server.** It keeps the comments, likes and chat, and publishes token metadata.
  It never signs user transactions and cannot move user funds.
- **Secrets of any kind.** None are needed to read or build this code.

## Security

See [SECURITY.md](SECURITY.md).

## Risk

Crypto tokens and coins are very risky. Prices can fall to zero. Do your own research.
Nothing here is financial advice.

## License

Published for transparency and review. All rights reserved.
