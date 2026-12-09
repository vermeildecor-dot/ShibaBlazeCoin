// Blaze LaunchPad shared page code: wallet connect (Wallet Standard), sign + send through our relay, small helpers.
// Every transaction is built in this page by lp.js (Meteora's own SDK), checked before your wallet is asked, and checked again
// after signing: if the signed copy touches any program the LaunchPad does not use, nothing is sent.
(function () {
  const CHAIN = 'solana:mainnet';
  const TERMS = 1; // Terms of Use version; must match TERMS_VERSION in src/launchpad.js
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const short = a => a ? a.slice(0, 4) + '…' + a.slice(-4) : '';
  const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  // on launchpad.shibablazecoin.io the pages sit at /, /create, /t/<mint>; on any other host (local tests) under /launchpad/
  const BASE = location.hostname.startsWith('launchpad.') ? '' : '/launchpad';
  const path = p => BASE + p;
  // Phantom on Android can close the page right after you approve a launch. Whatever LaunchPad page you open next goes back to
  // the Create page, which checks Solana, lists the new token and takes you to its page.
  try {
    const lp = JSON.parse(localStorage.getItem('lpPending') || 'null');
    if (lp && Date.now() - lp.at < 15 * 60 * 1000 && !/\/create\/?$/.test(location.pathname)) location.replace(path('/create'));
  } catch (e) {}
  const toB64 = b => { let s = ''; b.forEach(x => s += String.fromCharCode(x)); return btoa(s); };
  const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const sol = (lamports, d = 4) => (Number(lamports) / 1e9).toLocaleString(undefined, { maximumFractionDigits: d });
  const big = n => { n = Number(n); return n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : n.toLocaleString(undefined, { maximumFractionDigits: 2 }); };
  const ago = t => { const s = Math.max(1, (Date.now() - t) / 1000); return s < 60 ? Math.floor(s) + 's ago' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; };

  async function api(p, body) {
    const r = await fetch(p, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || 'Server busy. Try again in a minute.');
    return j;
  }
  async function rpc(method, params) {
    const r = await fetch('/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const j = await r.json().catch(() => ({}));
    if (j.error) throw new Error(j.error.message || (typeof j.error === 'string' ? 'Solana request refused: ' + j.error : 'Solana error'));
    if (!r.ok) throw new Error('Solana is busy right now. Try again in a minute.');
    return j.result;
  }

  let cfgP = null;
  const config = () => cfgP || (cfgP = api('/api/lp/config'));
  LP.init(location.origin + '/api/rpc');

  // ---- wallets ----
  const S = { wallet: null, account: null, owner: null, listeners: [] };
  const MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  const wallets = [], reg = { register(...ws) { ws.forEach(addWallet); return () => {}; } };
  function addWallet(w) {
    if (wallets.includes(w)) return;
    const f = w.features || {};
    if (!f['standard:connect'] || !f['solana:signTransaction']) return;
    if (w.chains && !w.chains.includes(CHAIN)) return;
    wallets.push(w); drawWallets();
    // phones (Phantom on Android especially) can reload the page after an approval: quietly reconnect the wallet the
    // person already approved here, so they don't have to connect again. "silent" never shows a pop-up.
    let last = ''; try { last = localStorage.getItem('lpLastWallet') || ''; } catch (e) {}
    if (!S.owner && last && last === w.name) silentConnect(w);
  }
  async function silentConnect(w) {
    try {
      const res = await w.features['standard:connect'].connect({ silent: true });
      const account = (res && res.accounts && res.accounts[0]) || (w.accounts && w.accounts[0]);
      if (!account || S.owner) return;
      Object.assign(S, { wallet: w, account, owner: account.address });
      drawWallets(); S.listeners.forEach(f => f(S.owner));
    } catch (e) {}
  }
  function drawWallets() {
    document.querySelectorAll('[data-wallets]').forEach(box => {
      if (S.owner) {
        // the wallet chip opens your own profile (your launches, and the 🔒 My vested tokens claims)
        box.innerHTML = '<a class="btn btn-sm" href="' + esc(path('/u/' + S.owner)) + '" title="My profile: launches and vested tokens">👤 <b class="mono">' + esc(short(S.owner)) + '</b></a> <button class="btn btn-sm" type="button" data-disc>Disconnect</button>';
        return;
      }
      // on a phone's normal browser there is no wallet to connect: offer to reopen this exact page inside the wallet app's browser
      const here = encodeURIComponent(location.href), ref = encodeURIComponent(location.origin);
      if (!wallets.length && box.closest('header')) { box.innerHTML = ''; return; } // with no wallet, the help text and open-in-app buttons sit next to the action, not in the header
      box.innerHTML = wallets.length ? '' : MOBILE
        ? '<span class="muted" style="display:block;margin-bottom:6px">Open this page in your wallet app:</span>' +
          '<a class="btn btn-sm" href="https://phantom.app/ul/browse/' + here + '?ref=' + ref + '">👻 Open in Phantom</a> ' +
          '<a class="btn btn-sm" href="https://solflare.com/ul/v1/browse/' + here + '?ref=' + ref + '">☀️ Open in Solflare</a>'
        : '<span class="muted">No Solana wallet found. Install Phantom, Solflare or Backpack, or open this page in a wallet app.</span>';
      wallets.forEach(w => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-sm';
        if (w.icon) { const i = document.createElement('img'); i.src = w.icon; i.alt = ''; b.appendChild(i); }
        b.append('Connect ' + w.name); b.addEventListener('click', () => connect(w)); box.appendChild(b);
      });
    });
  }
  window.addEventListener('wallet-standard:register-wallet', e => { try { e.detail(reg); } catch (err) {} });
  window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: reg }));
  setTimeout(drawWallets, 800);
  async function connect(w) {
    try {
      let account = null;
      // one approval: wallets with "Sign in with Solana" connect AND sign in together, so heads-ups, comments, likes,
      // follows and chat never ask the wallet again. Only actions that move funds ask for approval after this.
      if (w.features['solana:signIn']) {
        try { account = await siws(w); }
        catch (e) { if (/reject|cancel|denied|declin|close/i.test(String((e && e.message) || e))) throw new Error('The wallet did not connect.'); account = null; }
      }
      if (!account) {
        const res = await w.features['standard:connect'].connect();
        account = (res && res.accounts && res.accounts[0]) || w.accounts[0];
      }
      if (!account) throw new Error('No account was shared by the wallet.');
      Object.assign(S, { wallet: w, account, owner: account.address });
      try { localStorage.setItem('lpLastWallet', w.name); } catch (e) {}
      drawWallets(); S.listeners.forEach(f => f(S.owner));
    } catch (e) { alert(e.message || e); }
  }
  async function disconnect() {
    const w = S.wallet, prevOwner = S.owner; Object.assign(S, { wallet: null, account: null, owner: null });
    // Disconnect also signs out on this device, so nothing can be posted for that wallet until it connects again
    try { localStorage.removeItem('lpLastWallet'); if (prevOwner) localStorage.removeItem(sessKey(prevOwner)); } catch (e) {}
    try { const f = w && w.features && w.features['standard:disconnect']; if (f) await f.disconnect(); } catch (e) {}
    drawWallets(); S.listeners.forEach(f => f(null));
  }
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-disc]')) disconnect(); });

  // ---- sign + send ----
  const ixKey = ix => ix.programId.toBase58() + ':' + toB64(Uint8Array.from(ix.data));
  const WALLET_GUARDS = new Set(['L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95', 'L1TEVtgA75k273wWz1s6XMmDhQY5i3MwcvKb4VbZzfK']); // Lighthouse
  function checkSigned(built, signedBytes) {
    const signed = LP.fromBytes(signedBytes);
    // wallets may add their own safety checks before signing: Phantom adds Lighthouse "assertion" instructions (they only
    // check balances and make the whole transaction fail if anything unexpected happens). Nothing else extra is accepted.
    for (const ix of signed.instructions) {
      const id = ix.programId.toBase58();
      if (!LP.ALLOWED.has(id) && !WALLET_GUARDS.has(id)) throw new Error('The signed transaction contains a program this page did not use (' + id.slice(0, 8) + '…). Nothing was sent.');
    }
    const have = new Set(signed.instructions.map(ixKey));
    for (const ix of built.instructions) if (!ix.programId.toBase58().startsWith('ComputeBudget') && !have.has(ixKey(ix))) throw new Error('The signed transaction is not the one this page built. Nothing was sent.');
    const sig = signed.signatures.find(s => s.publicKey.toBase58() === S.owner);
    if (!sig || !sig.signature || sig.signature.every(b => b === 0)) throw new Error('The wallet did not sign. Nothing was sent.');
    return { signed, sig: b58(sig.signature) };
  }
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  function b58(bytes) { let n = 0n; for (const x of bytes) n = n * 256n + BigInt(x); let s = ''; while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; } for (const x of bytes) { if (x) break; s = '1' + s; } return s; }
  const ERR = { 6008: 'The price moved more than your slippage allows. Try again or raise slippage.', 6000: 'Math overflow in the curve.', 6012: 'This curve is full and waiting to graduate.' };
  function explain(logs, err) {
    const m = (logs || []).map(l => /Error Number: (\d+)\. Error Message: ([^.]+)/.exec(l)).find(Boolean);
    if (m) return ERR[m[1]] || m[2] + '.';
    if ((logs || []).some(l => /insufficient lamports|insufficient funds/i.test(l))) return 'Not enough SOL in your wallet for this (remember the small network fee).';
    return 'Solana would refuse this: ' + JSON.stringify(err);
  }
  async function signSend(tx, step, opts) {
    if (!S.wallet) throw new Error('Connect a wallet first.');
    opts = opts || {};
    step = step || (() => {});
    const bytes = LP.serialize(tx);
    step('Checking it with Solana…');
    const sim = await rpc('simulateTransaction', [toB64(bytes), { encoding: 'base64', sigVerify: false, commitment: 'confirmed' }]).catch(() => null);
    if (sim && sim.value && sim.value.err) throw new Error(explain(sim.value.logs, sim.value.err) + ' Nothing was sent.');
    step('Approve it in your wallet…');
    const BLOCK = 'If your wallet said "Request blocked" or "could be malicious", that is its safety filter flagging our new site, not a problem with your launch. ';
    // walletSends: the wallet signs AND sends it, so the launch still lands if the phone closes this page mid-approval
    const sas = opts.walletSends && S.wallet.features['solana:signAndSendTransaction'];
    let out, wait;
    try {
      [out] = await Promise.race([
        sas ? sas.signAndSendTransaction({ account: S.account, chain: CHAIN, transaction: bytes, options: { preflightCommitment: 'confirmed', maxRetries: 5 } })
          : S.wallet.features['solana:signTransaction'].signTransaction({ account: S.account, chain: CHAIN, transaction: bytes }),
        new Promise((_, no) => { wait = setTimeout(() => no(new Error('timeout')), 90000); })
      ]);
    } catch (e) {
      const m = String((e && e.message) || e);
      if (m === 'timeout') throw new Error('Your wallet never answered. ' + BLOCK + 'Nothing was sent or charged.');
      if (/reject|cancel|denied|declin|block|close/i.test(m)) throw new Error('The wallet did not approve it. ' + BLOCK + 'Nothing was sent or charged.');
      throw e;
    } finally { clearTimeout(wait); }
    let sig;
    if (sas) {
      if (!out || !out.signature) throw new Error('The wallet did not send it. Nothing was charged.');
      sig = b58(out.signature); step('Sending…');
    } else {
      if (!out || !out.signedTransaction) throw new Error('The wallet did not sign. Nothing was sent.');
      sig = checkSigned(tx, out.signedTransaction).sig;
      const final = opts.addSigner ? opts.addSigner(out.signedTransaction) : out.signedTransaction; // e.g. a new token's mint signs after the wallet
      step('Sending…');
      await rpc('sendTransaction', [toB64(final), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 5 }]);
    }
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 1500));
      const st = await rpc('getSignatureStatuses', [[sig]]).catch(() => null), v = st && st.value && st.value[0];
      if (v && v.err) throw new Error('Solana refused it, so nothing moved. ' + JSON.stringify(v.err));
      if (v && (v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized')) return sig;
      step('Waiting for Solana to confirm…');
    }
    throw new Error('Sent, but not confirmed yet. Check again in a minute: https://solscan.io/tx/' + sig);
  }
  async function signText(text) {
    if (!S.wallet) throw new Error('Connect a wallet first.');
    const f = S.wallet.features['solana:signMessage'];
    if (!f) throw new Error('This wallet cannot sign messages. Try Phantom, Solflare or Backpack.');
    const [out] = await f.signMessage({ account: S.account, message: new TextEncoder().encode(text) });
    return toB64(out.signature);
  }
  // one free sign-in (7 days, per wallet and device) covers heads-ups, comments, likes, follows, reactions and chat
  const sessKey = (w) => 'lpSess:' + (w || S.owner);
  function savedSession() { try { const v = JSON.parse(localStorage.getItem(sessKey()) || 'null'); return v && v.exp > Date.now() + 60000 ? v.session : null; } catch (e) { return null; } }
  // must match LP_SIWS_STATEMENT in src/launchpad.js
  const SIWS = 'Sign in to Blaze LaunchPad to comment, like, follow, give heads-ups, react and chat. I confirm I am 18 or older and agree to the Blaze LaunchPad Terms of Use (version ' + TERMS + '). This is free and does not send a transaction.';
  async function siws(w, address) {
    const input = { domain: location.host, statement: SIWS, issuedAt: new Date().toISOString() };
    if (address) input.address = address;
    const [out] = await w.features['solana:signIn'].signIn(input);
    const account = out && out.account;
    if (!account || !out.signedMessage || !out.signature) throw new Error('The wallet did not sign in.');
    if (address && account.address !== address) throw new Error('The wallet signed in with a different account.');
    const r = await api('/api/lp/login', { wallet: account.address, siws: toB64(out.signedMessage), signature: toB64(out.signature) });
    try { localStorage.setItem(sessKey(account.address), JSON.stringify(r)); } catch (e) {}
    return account;
  }
  async function session(force) {
    if (!S.owner) throw new Error('Connect a wallet first.');
    const have = !force && savedSession(); if (have) return have;
    if (S.wallet.features['solana:signIn']) { await siws(S.wallet, S.owner); setTimeout(bell, 0); const s = savedSession(); if (s) return s; }
    const time = Date.now();
    const signature = await signText('Sign in to Blaze LaunchPad (launchpad.shibablazecoin.io) to comment, like, follow, give heads-ups, react and chat.\nI confirm I am 18 or older and agree to the Blaze LaunchPad Terms of Use (version ' + TERMS + ').\nThis is free and does not send a transaction.\n\nWallet: ' + S.owner + '\nTime: ' + time);
    const r = await api('/api/lp/login', { wallet: S.owner, time, signature });
    try { localStorage.setItem(sessKey(), JSON.stringify(r)); } catch (e) {}
    setTimeout(bell, 0);
    return r.session;
  }
  async function authed(p, body) {
    try { return await api(p, { ...body, session: await session() }); }
    catch (e) { if (/sign in again/i.test(e.message)) return api(p, { ...body, session: await session(true) }); throw e; }
  }
  const userLink = w => '<a class="mono" href="' + esc(path('/u/' + w)) + '">' + esc(short(w)) + '</a>';
  async function tokenBalance(owner, mint) {
    try { const r = await rpc('getTokenAccountBalance', [LP.ata(owner, mint), { commitment: 'confirmed' }]); return BigInt(r.value.amount); } catch (e) { return 0n; }
  }

  // GET with your sign-in attached when you have one (so pages can show "following", "your reaction" and so on)
  async function getMe(p) {
    const sess = S.owner && savedSession();
    const r = await fetch(p, sess ? { headers: { 'x-lp-session': sess } } : {}); const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || 'Server busy. Try again in a minute.');
    return j;
  }
  // market caps in dollars (SOL price from Jupiter, refreshed each minute); falls back to SOL if the price isn't known
  let solUsd = Number(localStorage.getItem('lpSolUsd')) || 0;
  async function loadSolPrice() {
    try { const r = await fetch('/api/lp/sol'); const j = await r.json();
      if (j.usd > 0) { const changed = !solUsd; solUsd = j.usd; localStorage.setItem('lpSolUsd', String(j.usd)); if (changed) window.dispatchEvent(new Event('lp-price')); } } catch (e) {}
  }
  loadSolPrice(); setInterval(loadSolPrice, 60000);
  const usdShort = n => n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : n.toFixed(0);
  const mcSol = lamports => { const s = Number(lamports) / 1e9; return (s >= 1000 ? (s / 1000).toFixed(1) + 'K' : s.toFixed(s >= 100 ? 0 : 1)) + ' SOL'; };
  const mc = lamports => solUsd ? '$' + usdShort(Number(lamports) / 1e9 * solUsd) : mcSol(lamports);
  // tiny prices the way DEX screens show them: 0.000001898 → 0.0₅1898 (the small number counts the zeros after "0.")
  const SUB = '₀₁₂₃₄₅₆₇₈₉';
  const tiny = n => {
    n = Number(n); if (!(n > 0)) return '0';
    if (n >= 1) return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
    if (n >= 0.0001) return n.toPrecision(4).replace(/0+$/, '').replace(/\.$/, '');
    let z = Math.ceil(-Math.log10(n)) - 1, d = Math.round(n * 10 ** (z + 4)); // z = zeros after "0.", d = 4 significant digits
    if (d >= 10000) { z--; d = Math.round(d / 10); } // rounded up to the next power of ten
    const digits = String(d); // always 4 digits, so axis labels line up
    return '0.0' + String(z).split('').map(d => SUB[d]).join('') + digits;
  };
  // a token's price (SOL per whole token): in dollars when we know SOL's price, else in SOL
  const priceUsd = solPer => solUsd ? '$' + tiny(solPer * solUsd) : tiny(solPer) + ' SOL';
  const sniperTag = '<span class="badge b-snipe" title="Bought in the first 2 minutes after launch">⚡ sniper</span>';

  // ---- follow buttons (any element with data-follow="<wallet>") ----
  const followBtn = (w, on, n) => '<button class="btn btn-sm' + (on ? ' on' : '') + '" type="button" data-follow="' + esc(w) + '">' + (on ? '✓ Following' : '➕ Follow') + (n != null ? ' · ' + n : '') + '</button>';
  document.addEventListener('click', async e => {
    const b = e.target.closest && e.target.closest('[data-follow]'); if (!b) return;
    if (!S.owner) return alert('Connect a wallet to follow people.');
    b.disabled = true;
    try {
      const out = await authed('/api/lp/follow', { wallet: b.dataset.follow }); b.outerHTML = followBtn(b.dataset.follow, out.following, out.followers); bell();
      // people you follow can message you, but only once your private messages are on: remind once per wallet
      if (out.following && !sessionStorage.getItem('lpDmKey:' + S.owner) && !localStorage.getItem('lpDmAsk:' + S.owner)) { localStorage.setItem('lpDmAsk:' + S.owner, '1'); toast('✉️ People you follow can now message you. Open ✉️ Messages at the top to turn private messages on.'); }
    }
    catch (err) { alert(err.message || err); b.disabled = false; }
  });

  // ---- ✉️ private messages, end-to-end encrypted in the browser ----
  // Your message key is made from a wallet signature of a fixed text (same wallet, same key, on any device). Only its public half
  // goes to the server. Each pair of wallets shares an AES key (X25519 + HKDF); the server stores only scrambled text.
  const dmText = w => 'Blaze LaunchPad private messages\nOnly sign this on launchpad.shibablazecoin.io.\nIt makes your private message key. It is free and does not send a transaction.\n\nWallet: ' + w;
  const X25519_PKCS8 = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20];
  const unUrl = s => s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4);
  let dmK = null;
  async function dmKeys(setup) {
    if (!S.owner) throw new Error('Connect a wallet first.');
    if (dmK && dmK.w === S.owner) return dmK;
    const sk = 'lpDmKey:' + S.owner; let jwk = null;
    try { jwk = JSON.parse(sessionStorage.getItem(sk) || 'null'); } catch (e) {}
    if (!jwk) {
      if (!setup) return null;
      if (!crypto.subtle || !crypto.subtle.importKey) throw new Error('This browser is too old for private messages. Please update it.');
      const sig = fromB64(await signText(dmText(S.owner)));
      const seed = new Uint8Array(await crypto.subtle.digest('SHA-256', sig));
      let k; try { k = await crypto.subtle.importKey('pkcs8', new Uint8Array([...X25519_PKCS8, ...seed]), { name: 'X25519' }, true, ['deriveBits']); }
      catch (e) { throw new Error('This browser does not support private messages yet. Please update it (Chrome, Safari 17+, Firefox, or your wallet\'s browser).'); }
      jwk = await crypto.subtle.exportKey('jwk', k);
      try { sessionStorage.setItem(sk, JSON.stringify(jwk)); } catch (e) {}
    }
    const priv = await crypto.subtle.importKey('jwk', jwk, { name: 'X25519' }, false, ['deriveBits']);
    dmK = { w: S.owner, priv, pub: unUrl(jwk.x), shared: {} };
    if (setup) await authed('/api/lp/dm/key', { pub: dmK.pub });
    return dmK;
  }
  // the conversation's base secret (X25519); each message then gets its OWN key from it (HKDF with the message's random iv).
  // That way the person who received a message can report just that one message: its key opens nothing else.
  async function dmBase(peer, peerPub) {
    const k = await dmKeys(); if (!k) throw new Error('Turn on private messages first.');
    const id = peer + ':' + peerPub; if (k.shared[id]) return k.shared[id];
    const pk = await crypto.subtle.importKey('raw', fromB64(peerPub), { name: 'X25519' }, false, []);
    const bits = await crypto.subtle.deriveBits({ name: 'X25519', public: pk }, k.priv, 256);
    return (k.shared[id] = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveBits']));
  }
  async function dmMsgKey(peer, peerPub, ivB64) {
    const te = new TextEncoder();
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode([S.owner, peer].sort().join(':')), info: te.encode('blaze-dm-v2:' + ivB64) }, await dmBase(peer, peerPub), 256));
  }
  const aesKey = raw => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  // the sender's wallet is sealed in with the text, so a message can't be passed off as coming from the other person
  async function dmEnc(peer, peerPub, text) {
    const iv = crypto.getRandomValues(new Uint8Array(12)), ivB64 = toB64(iv), key = await aesKey(await dmMsgKey(peer, peerPub, ivB64));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(S.owner) }, key, new TextEncoder().encode(text));
    return { iv: ivB64, body: toB64(new Uint8Array(ct)) };
  }
  async function dmDec(peer, peerPub, m) {
    try {
      const key = await aesKey(await dmMsgKey(peer, peerPub, m.iv));
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(m.iv), additionalData: new TextEncoder().encode(m.sender) }, key, fromB64(m.body));
      return new TextDecoder().decode(pt);
    } catch (e) { return null; }
  }
  const dmReportKey = async (peer, peerPub, m) => toB64(await dmMsgKey(peer, peerPub, m.iv));
  const dmHasLink = s => /https?:|www\.|t\.me|discord\.gg|\b[a-z0-9-]+\.(com|io|xyz|net|org|app|fun|gg|me|co|ly|link|site)\b/i.test(s);

  const HU = '<i class="hu" aria-hidden="true"></i>'; // the small bolt that marks a heads-up
  // ---- 🔔 alerts: new launches and calls from wallets you follow ----
  const seenKey = () => 'lpSeen:' + S.owner;
  async function bell() {
    const nav = document.querySelector('header .hact') || document.querySelector('header nav'); if (!nav) return;
    let el = $('bell');
    if (!S.owner || !savedSession()) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('span'); el.id = 'bell'; el.className = 'bellw'; nav.prepend(el); }
    const since = Number(localStorage.getItem(seenKey()) || 0) || Date.now() - 86400000;
    let d; try { d = await getMe('/api/lp/alerts?since=' + since); } catch (e) { return; }
    el.innerHTML = '<a class="btn btn-sm" href="' + esc(path('/messages')) + '" title="Private messages" aria-label="Private messages' + (d.dms ? ', ' + d.dms + ' unread' : '') + '">✉️' + (d.dms ? '<i class="dot">' + d.dms + '</i>' : '') + '</a>' +
      '<button class="btn btn-sm" type="button" id="bellBtn" title="Alerts from wallets you follow">🔔' + (d.count ? '<i class="dot">' + d.count + '</i>' : '') + '</button>' +
      '<div class="card bellbox" id="bellBox" hidden>' + (d.items.length ? d.items.map(a => '<div class="fi"><span class="fw">' + (a.kind === 'launch' ? '🚀 ' : HU) + userLink(a.wallet) +
        (a.kind === 'launch' ? ' launched ' : ' gave a heads-up on ') + '<a href="' + esc(path('/t/' + a.mint)) + '">' + esc(a.name) + ' <span class="sym">$' + esc(a.symbol) + '</span></a>' +
        (a.kind === 'call' ? ' <span class="muted">at ' + mc(a.sol) + '</span>' : '') + '</span><span class="muted fa">' + ago(a.created) + '</span></div>').join('')
        : '<p class="muted">Nothing new from wallets you follow. Follow creators and spotters from their profile or token page.</p>') + '</div>';
    $('bellBtn').onclick = () => { $('bellBox').hidden = !$('bellBox').hidden; if (!$('bellBox').hidden) { localStorage.setItem(seenKey(), String(Date.now())); const dot = el.querySelector('.dot'); if (dot) dot.remove(); } };
  }
  S.listeners.push(() => bell()); setInterval(bell, 60000);

  // ---- 18+ and Terms of Use: asked once per browser (and again whenever the Terms change) before anything on the LaunchPad can be used ----
  function gate() {
    if (/\/terms\/?$/.test(location.pathname)) return; // the Terms themselves can always be read
    if (localStorage.getItem('lpTerms') === String(TERMS)) return;
    const o = document.createElement('div'); o.className = 'gate'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-labelledby', 'gateT');
    o.innerHTML = '<div class="card gatebox"><img src="/launchpad/logo.svg" alt="" width="56" height="56"><h2 id="gateT">Before you continue</h2>' +
      '<p>Blaze LaunchPad is only for adults. Crypto tokens are very risky: most new tokens lose most or all of their value, and nothing here is financial advice.</p>' +
      '<label class="check" style="margin-top:12px"><input type="checkbox" id="gateAge"> <span>I am <b>18 or older</b> (and old enough to make binding agreements where I live).</span></label>' +
      '<label class="check" style="margin-top:8px"><input type="checkbox" id="gateTerms"> <span>I have read and agree to the <a href="' + esc(path('/terms')) + '" target="_blank" rel="noopener">Terms of Use</a>.</span></label>' +
      '<button class="btn btn-fire" type="button" id="gateGo" style="width:100%;margin-top:14px" disabled>Enter Blaze LaunchPad</button>' +
      '<button class="linkish" type="button" id="gateNo" style="margin-top:10px;font-size:13px">I\'m under 18</button><p class="msg" id="gateMsg"></p></div>';
    document.body.appendChild(o); document.documentElement.classList.add('gated');
    const sync = () => { $('gateGo').disabled = !($('gateAge').checked && $('gateTerms').checked); };
    $('gateAge').addEventListener('change', sync); $('gateTerms').addEventListener('change', sync);
    $('gateGo').addEventListener('click', () => { localStorage.setItem('lpTerms', String(TERMS)); o.remove(); document.documentElement.classList.remove('gated'); });
    $('gateNo').addEventListener('click', () => { $('gateMsg').innerHTML = 'Sorry, Blaze LaunchPad is only for people 18 and older.'; $('gateAge').checked = false; $('gateAge').disabled = true; sync(); });
    setTimeout(() => $('gateAge').focus(), 50);
  }
  document.addEventListener('DOMContentLoaded', () => document.querySelectorAll('[data-terms],#termsLink').forEach(a => { a.href = path('/terms'); }));

  // ---- 📣 call sheet: any element with data-call='{"mint":…,"name":…,"symbol":…,"meta":…,"mcap":…}' opens it ----
  function toast(text) { const d = document.createElement('div'); d.className = 'toast'; d.setAttribute('role', 'status'); d.textContent = text; document.body.appendChild(d); setTimeout(() => d.remove(), 4500); }
  function callSheet(t) {
    const o = document.createElement('div'); o.className = 'sheetbg';
    o.innerHTML = '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="csT">' +
      '<div class="shead"><h3 id="csT">' + HU + 'Heads-up! $' + esc(t.symbol) + '</h3><button class="x" type="button" data-close aria-label="Close">✕</button></div>' +
      '<div class="stok"><img src="/m/' + esc(t.meta) + '.img" alt=""><div><b>' + esc(t.name) + '</b> <span class="sym">$' + esc(t.symbol) + '</span>' +
      (t.mcap ? '<small class="muted">Market cap now ' + mc(t.mcap) + '</small>' : '') + '</div></div>' +
      '<label for="csWhy">Why the heads-up?</label>' +
      '<textarea id="csWhy" maxlength="280" rows="4" placeholder="Tell your followers what you like about it. No links."></textarea>' +
      '<div class="scount"><span id="csN">0</span>/280</div>' +
      '<div class="cwal" id="csWal" data-wallets' + (S.owner ? ' hidden' : '') + '></div>' +
      '<p class="muted" style="font-size:12px;margin-top:6px">Your heads-up is public and stays up with its result, stamped with the market cap right now. It\'s an opinion, not advice.</p>' +
      '<div class="sbtns"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn-fire" type="button" id="csGo">' + HU + 'Heads-up!</button></div>' +
      '<p class="msg" id="csMsg"></p></div>';
    document.body.appendChild(o); document.documentElement.classList.add('gated'); drawWallets();
    const q = s => o.querySelector(s), esc2 = e => { if (e.key === 'Escape') close(); };
    function close() { o.remove(); document.documentElement.classList.remove('gated'); document.removeEventListener('keydown', esc2); }
    document.addEventListener('keydown', esc2);
    o.addEventListener('click', e => { if (e.target === o || e.target.closest('[data-close]')) close(); });
    q('#csWhy').addEventListener('input', () => { q('#csN').textContent = q('#csWhy').value.length; });
    setTimeout(() => q('#csWhy').focus(), 50);
    q('#csGo').addEventListener('click', async () => {
      q('#csMsg').textContent = '';
      if (!S.owner) { q('#csWal').hidden = false; q('#csMsg').innerHTML = '<span class="bad">Connect a wallet first.</span>'; return; }
      q('#csGo').disabled = true; q('#csGo').textContent = 'Sending…';
      try {
        const out = await authed('/api/lp/call', { mint: t.mint, note: q('#csWhy').value });
        close(); toast('⚡ Heads-up sent: $' + t.symbol + ' at ' + mc(out.mcap) + '. Your followers will see it.');
        window.dispatchEvent(new CustomEvent('lp-called', { detail: { mint: t.mint } }));
      } catch (e) { q('#csMsg').innerHTML = '<span class="bad">⚠️ ' + esc(e.message || e) + '</span>'; q('#csGo').disabled = false; q('#csGo').innerHTML = HU + 'Heads-up!'; }
    });
  }
  const callBtn = (t, cls) => t.migrated ? '' : '<button class="btn btn-sm callb' + (cls ? ' ' + cls : '') + '" type="button" title="Give your followers a heads-up on this token" data-call="' +
    esc(JSON.stringify({ mint: t.mint, name: t.name, symbol: t.symbol, meta: t.meta, mcap: t.mcap || 0 })) + '">' + HU + 'Heads-up!</button>';
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-call]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    try { callSheet(JSON.parse(b.dataset.call)); } catch (err) {}
  });

  // ---- live call pop-ups: when anyone makes a call, everyone on the LaunchPad sees it for a few seconds ----
  const popsOn = () => localStorage.getItem('lpCallPops') !== 'off';
  function setPops(on) { localStorage.setItem('lpCallPops', on ? 'on' : 'off'); document.querySelectorAll('[data-popstate]').forEach(el => { el.textContent = on ? '🔔 Heads-up pop-ups on' : '🔕 Heads-up pop-ups off'; }); }
  const avatarOf = w => { let n = 0; for (const c of w) n = (n * 31 + c.charCodeAt(0)) % 3600; const hue = n % 360;
    return '<a class="av" href="' + esc(path('/u/' + w)) + '" style="background:linear-gradient(135deg,hsl(' + hue + ' 80% 55%),hsl(' + ((hue + 60) % 360) + ' 80% 40%))">' + esc(w.slice(0, 2)) + '</a>'; };
  // one pop-up box (top center, just under the sticky header; full width on phones); newest on top; stays 9 s,
  // or longer while the mouse is on it
  function popEl(inner, secs) {
    let box = document.getElementById('pops');
    if (!box) { box = document.createElement('div'); box.id = 'pops'; box.className = 'pops'; box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    // computers: just under the sticky header. Phones: right at the top edge (the header there is ~3 rows tall)
    const hdr = document.querySelector('header'), phone = innerWidth <= 560;
    box.style.top = phone ? 'calc(8px + env(safe-area-inset-top, 0px))' : (Math.round(hdr ? Math.max(0, hdr.getBoundingClientRect().bottom) : 0) + 8) + 'px';
    while (box.children.length >= 3) box.lastChild.remove();
    const el = document.createElement('div'); el.className = 'pop'; el.innerHTML = inner + '<button class="x" type="button" data-popx aria-label="Close">✕</button>';
    box.prepend(el);
    let hold = false; el.addEventListener('mouseenter', () => { hold = true; }); el.addEventListener('mouseleave', () => { hold = false; });
    const end = Date.now() + (secs || 9) * 1000, t = setInterval(() => { if (!hold && Date.now() > end) { clearInterval(t); el.remove(); } }, 500);
  }
  const cut = (s, n) => (s || '').length > n ? s.slice(0, n) + '…' : (s || '');
  const tokA = c => '<a href="' + esc(path('/t/' + c.mint)) + '"><b>$' + esc(c.symbol) + '</b></a>';
  const tooBtn = c => callBtn({ mint: c.mint, name: c.name, symbol: c.symbol, meta: c.meta, mcap: c.now_mcap, migrated: c.migrated }).replace('Heads-up!</button>', 'Heads-up too!</button>');
  const muteBtn = '<button class="linkish" type="button" data-popmute>Mute</button>';
  const who = c => '<b>' + esc(short(c.wallet)) + '</b>' + (c.is_creator ? ' <span class="pill p-dev">🛠️ Creator</span>' : '');
  function showPop(c) {
    const why = cut(c.note, 90);
    popEl(avatarOf(c.wallet) + '<div class="popb"><div class="poph">' + who(c) + ' gave a heads-up on ' + tokA(c) + ' <span class="muted">at ' + mc(c.at_call) + '</span></div>' +
      (why ? '<p>“' + esc(why) + '”</p>' : '') +
      '<div class="popa"><a class="btn btn-sm btn-fire" href="' + esc(path('/t/' + c.mint)) + '">View</a>' + tooBtn(c) + muteBtn + '</div></div>');
  }
  // several heads-ups on the same token at once: one pop-up that names everyone (the token page lists them all with their reasons)
  function showGroupPop(g) {
    const last = g[g.length - 1], names = g.slice(-6).reverse().map(who), extra = g.length - names.length;
    const note = [...g].reverse().find(c => c.note);
    popEl('<div class="avs">' + g.slice(-3).reverse().map(c => avatarOf(c.wallet)).join('') + '</div><div class="popb"><div class="poph"><b>' + g.length + ' heads-ups</b> on ' + tokA(last) + ' <span class="muted">now ' + mc(last.now_mcap) + '</span></div>' +
      '<p class="popn">' + names.join(', ') + (extra > 0 ? ' and ' + extra + ' more' : '') + '</p>' +
      (note ? '<p>“' + esc(cut(note.note, 80)) + '”</p>' : '') +
      '<div class="popa"><a class="btn btn-sm btn-fire" href="' + esc(path('/t/' + last.mint)) + '">See all ' + g.length + '</a>' + tooBtn(last) + muteBtn + '</div></div>', 12);
  }
  // more tokens than pop-up room: one last box that counts the rest and opens the full Heads-ups feed
  function showRestPop(rest, lots) {
    const n = rest.reduce((s, g) => s + g.length, 0), syms = rest.slice(0, 4).map(g => tokA(g[0])).join(', ') + (rest.length > 4 ? ' and ' + (rest.length - 4) + ' more token' + (rest.length === 5 ? '' : 's') : '');
    popEl('<div class="avs"><span class="av hub"><i class="hu" aria-hidden="true"></i></span></div><div class="popb"><div class="poph"><b>' + (lots ? n + '+' : '+' + n) + ' more heads-up' + (n === 1 ? '' : 's') + '</b> on ' + syms + '</div>' +
      '<div class="popa"><a class="btn btn-sm btn-fire" href="' + esc(path('/') || '/') + '#home">See them all</a>' + muteBtn + '</div></div>', 12);
  }
  function showBatch(list, lots) {
    const groups = [], by = {};
    for (const c of list) { if (!by[c.mint]) groups.push(by[c.mint] = []); by[c.mint].push(c); }
    groups.sort((a, b) => b.length - a.length || b[b.length - 1].id - a[a.length - 1].id);
    const shown = groups.length > 3 ? groups.slice(0, 2) : groups;
    shown.forEach(g => g.length === 1 ? showPop(g[0]) : showGroupPop(g));
    if (groups.length > shown.length) showRestPop(groups.slice(shown.length), lots);
  }
  document.addEventListener('click', e => {
    const x = e.target.closest && e.target.closest('[data-popx],[data-popmute],[data-popstate]'); if (!x) return;
    if (x.dataset.popstate !== undefined) { setPops(!popsOn()); if (popsOn()) toast('🔔 You\'ll see a pop-up whenever someone gives a heads-up.'); return; }
    if (x.dataset.popmute !== undefined) { setPops(false); toast('🔕 Heads-up pop-ups muted. Turn them back on from the Heads-ups tab.'); document.querySelectorAll('.pop').forEach(p => p.remove()); return; }
    x.closest('.pop').remove();
  });
  // remembered per browser tab, so moving between pages doesn't replay old calls but doesn't miss new ones either
  let popBusy = false;
  async function pollCalls() {
    if (document.hidden || popBusy) return; popBusy = true;
    try {
      const calls = (await api('/api/lp/callouts?tab=new')).calls || [];
      const max = calls.reduce((m, c) => Math.max(m, c.id), 0), seen = Number(sessionStorage.getItem('lpPopLast'));
      sessionStorage.setItem('lpPopLast', String(Math.max(max, seen || 0)));
      if (!seen) return; // first look in this tab: just note where we are
      const fresh = calls.filter(c => c.id > seen).sort((a, b) => a.id - b.id);
      if (!fresh.length) return;
      window.dispatchEvent(new CustomEvent('lp-newcalls', { detail: fresh }));
      // a full page of new ones means there may be even more than we fetched: the last pop-up then says "N+"
      const lots = fresh.length >= calls.length && calls.length >= 30, others = fresh.filter(c => c.wallet !== S.owner);
      if (popsOn() && !document.querySelector('.gate') && others.length) showBatch(others, lots);
    } catch (e) {} finally { popBusy = false; }
  }
  setTimeout(pollCalls, 1500); setInterval(pollCalls, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pollCalls(); });

  // ---- same header on every page: Home · Tokens · Leaderboard tabs and a search box (the front page has them built in) ----
  function navHeader() {
    const h = document.querySelector('header:not(.hdr)'); if (!h) return;
    const home = path('/') || '/', brand = h.querySelector('.brand'), act = h.querySelector('nav');
    h.classList.add('hdr');
    const tabs = document.createElement('nav'); tabs.className = 'vtabs'; tabs.setAttribute('aria-label', 'Sections');
    tabs.innerHTML = '<a href="' + esc(home) + '">Home</a><a href="' + esc(home) + '#tokens">Tokens</a><a href="' + esc(home) + '#leaderboard">Leaderboard</a>';
    const f = document.createElement('form'); f.className = 'hsearch'; f.setAttribute('role', 'search');
    f.innerHTML = '<span aria-hidden="true">🔎</span><input type="search" name="q" placeholder="Search tokens or wallets" autocomplete="off" maxlength="45" aria-label="Search">';
    f.addEventListener('submit', e => { e.preventDefault(); const q = f.q.value.trim(); if (q) location.href = home + '?q=' + encodeURIComponent(q) + '#search'; });
    if (brand) brand.after(tabs, f); else h.prepend(tabs, f);
    if (act) { act.classList.add('hact'); h.appendChild(act); }
  }
  if (document.body) navHeader(); else document.addEventListener('DOMContentLoaded', navHeader);
  if (document.body) gate(); else document.addEventListener('DOMContentLoaded', gate);

  window.BL = { $, esc, short, ADDR, BASE, path, sol, big, ago, api, rpc, config, S, tiny, priceUsd, solUsd: () => solUsd, onWallet: f => S.listeners.push(f), signSend, signText, tokenBalance, fromB64, toB64, session, savedSession, authed, userLink, getMe, mc, mcSol, sniperTag, followBtn, bell, callSheet, callBtn, toast, popsOn, setPops, showBatch, dmKeys, dmEnc, dmDec, dmHasLink, dmReportKey, avatarOf, drawWallets };
})();
