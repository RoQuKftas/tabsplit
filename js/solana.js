/* TabSplit — everything that talks to Solana.
 *
 *  - address validation (base58, 32 bytes)
 *  - wallet connect through the injected provider (Phantom, Solflare, Backpack)
 *  - Solana Pay transfer-request URIs (the actual payment)
 *  - a read-only RPC check of transfers that arrived at an address
 *  - QR rendering from the vendored encoder
 *
 * No signing, no key material, no custody. The page only ever builds a request.
 */
(function (global) {
  'use strict';

  var ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  var INDEX = {};
  for (var i = 0; i < ALPHABET.length; i++) INDEX[ALPHABET[i]] = i;

  /** Base58 string -> byte array, or null. */
  function b58decode(text) {
    var str = String(text || '');
    if (!str) return null;
    var bytes = [0];
    for (var i = 0; i < str.length; i++) {
      var value = INDEX[str[i]];
      if (value === undefined) return null;
      var carry = value;
      for (var j = 0; j < bytes.length; j++) {
        carry += bytes[j] * 58;
        bytes[j] = carry & 0xff;
        carry >>= 8;
      }
      while (carry > 0) {
        bytes.push(carry & 0xff);
        carry >>= 8;
      }
    }
    // The array is little-endian: drop the placeholder and any zero padding,
    // then prepend one zero byte per leading '1' in the text.
    while (bytes.length && bytes[bytes.length - 1] === 0) bytes.pop();
    var leading = 0;
    while (leading < str.length && str[leading] === '1') leading++;
    for (var k = 0; k < leading; k++) bytes.push(0);
    return bytes.reverse();
  }

  function isAddress(text) {
    var str = String(text || '').trim();
    if (str.length < 32 || str.length > 44) return false;
    var bytes = b58decode(str);
    return !!bytes && bytes.length === 32;
  }

  // Two public endpoints, tried in order. Solana's own endpoint rate-limits and blocks
  // whole address ranges without warning, so it is the fallback rather than the primary.
  var RPC_ENDPOINTS = [
    'https://solana-rpc.publicnode.com',
    'https://api.mainnet-beta.solana.com'
  ];
  var RPC = RPC_ENDPOINTS[0];

  async function callOnce(endpoint, method, params, timeoutMs) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, timeoutMs || 10000) : null;
    try {
      var res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'tabsplit', method: method, params: params }),
        signal: controller ? controller.signal : undefined
      });
      if (!res.ok) throw new Error('RPC HTTP ' + res.status);
      var body = await res.json();
      if (body.error) throw new Error(body.error.message || 'RPC error');
      return body.result;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function rpc(method, params, timeoutMs) {
    var lastError = null;
    for (var i = 0; i < RPC_ENDPOINTS.length; i++) {
      try {
        return await callOnce(RPC_ENDPOINTS[i], method, params, timeoutMs);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error('No Solana node answered');
  }

  /** Wallet providers inject one of these. Returns the provider or null. */
  function provider() {
    if (global.phantom && global.phantom.solana) return global.phantom.solana;
    if (global.solflare && global.solflare.isSolflare) return global.solflare;
    if (global.backpack) return global.backpack;
    if (global.solana && (global.solana.isPhantom || global.solana.isSolflare || global.solana.connect)) return global.solana;
    return null;
  }

  var WALLET_NAMES = { isPhantom: 'Phantom', isSolflare: 'Solflare', isBackpack: 'Backpack' };

  function providerName(p) {
    if (!p) return 'a wallet';
    var keys = Object.keys(WALLET_NAMES);
    for (var i = 0; i < keys.length; i++) if (p[keys[i]]) return WALLET_NAMES[keys[i]];
    return p.name || 'your wallet';
  }

  async function connect() {
    var p = provider();
    if (!p) {
      var err = new Error('No Solana wallet found in this browser.');
      err.code = 'no_wallet';
      throw err;
    }
    var result = await p.connect();
    var key = (result && result.publicKey) || (p.publicKey);
    if (!key) throw new Error('The wallet did not return an address.');
    return { address: key.toString(), wallet: providerName(p) };
  }

  /** Amount string that Solana Pay accepts: plain decimal, no exponent, no trailing zeros. */
  function amountString(value, places) {
    if (!isFinite(value) || value <= 0) return '0';
    var fixed = Number(value).toFixed(places == null ? 9 : places);
    fixed = fixed.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    if (fixed === '' || fixed === '0') return '0';
    return fixed;
  }

  /**
   * Solana Pay transfer request.
   * https://docs.solanapay.com/spec#transfer-request
   */
  function payUri(opts) {
    var recipient = String(opts.recipient || '').trim();
    if (!isAddress(recipient)) throw new Error('Recipient is not a Solana address.');
    var params = [];
    var amount = amountString(opts.amount, opts.places == null ? 9 : opts.places);
    if (amount !== '0') params.push('amount=' + amount);
    if (opts.mint && !opts.native) params.push('spl-token=' + encodeURIComponent(opts.mint));
    if (opts.label) params.push('label=' + encodeURIComponent(opts.label.slice(0, 128)));
    if (opts.message) params.push('message=' + encodeURIComponent(opts.message.slice(0, 128)));
    if (opts.memo) params.push('memo=' + encodeURIComponent(opts.memo.slice(0, 200)));
    return 'solana:' + recipient + (params.length ? '?' + params.join('&') : '');
  }

  /** Phantom's universal link so a phone can open the request from a web page. */
  function phantomLink(uri) {
    return 'https://phantom.app/ul/browse/' + encodeURIComponent(uri) + '?ref=' + encodeURIComponent(location.origin);
  }

  function qrSvg(text) {
    if (typeof global.qrcode !== 'function') return '';
    try {
      var qr = global.qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch (err) {
      return '';
    }
  }

  /**
   * Transfers that arrived at `owner`, most recent first. Read-only.
   * Returns [] when nothing matches; throws when the network itself is unreachable.
   */
  async function incoming(owner, limit) {
    if (!isAddress(owner)) throw new Error('Not a Solana address.');
    var signatures = await rpc('getSignaturesForAddress', [owner, { limit: limit || 8 }]);
    var out = [];
    for (var i = 0; i < signatures.length; i++) {
      var sig = signatures[i];
      if (sig.err) continue;
      var tx;
      try {
        tx = await rpc('getTransaction', [sig.signature, {
          encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed'
        }]);
      } catch (err) {
        continue;
      }
      if (!tx || !tx.meta) continue;
      var parsed = readTransfer(tx, owner);
      if (parsed) {
        parsed.signature = sig.signature;
        parsed.blockTime = tx.blockTime || sig.blockTime || null;
        out.push(parsed);
      }
    }
    return out;
  }

  /** Pull the amount that landed on `owner` out of a parsed transaction. */
  function readTransfer(tx, owner) {
    var meta = tx.meta || {};
    var message = (tx.transaction && tx.transaction.message) || {};
    var keys = message.accountKeys || [];
    var keyStrings = keys.map(function (k) { return typeof k === 'string' ? k : (k.pubkey || ''); });
    var index = keyStrings.indexOf(owner);

    // Native SOL: the owner's lamport balance grew.
    if (index >= 0 && meta.preBalances && meta.postBalances) {
      var delta = (meta.postBalances[index] || 0) - (meta.preBalances[index] || 0);
      if (delta > 0) {
        return { mint: 'native', amount: delta / 1e9, symbol: 'SOL' };
      }
    }

    // SPL: token balance of the owner's account for one mint grew.
    var pre = meta.preTokenBalances || [];
    var post = meta.postTokenBalances || [];
    var best = null;
    for (var i = 0; i < post.length; i++) {
      var p = post[i];
      if (p.owner !== owner) continue;
      var before = 0;
      for (var j = 0; j < pre.length; j++) {
        if (pre[j].owner === owner && pre[j].mint === p.mint) {
          before = Number(pre[j].uiTokenAmount && pre[j].uiTokenAmount.uiAmount) || 0;
        }
      }
      var after = Number(p.uiTokenAmount && p.uiTokenAmount.uiAmount) || 0;
      var gained = after - before;
      if (gained > 0 && (!best || gained > best.amount)) {
        best = { mint: p.mint, amount: gained, symbol: (p.uiTokenAmount && p.uiTokenAmount.symbol) || '' };
      }
    }
    return best;
  }

  global.TabSplitSolana = {
    isAddress: isAddress,
    amountString: amountString,
    payUri: payUri,
    phantomLink: phantomLink,
    qrSvg: qrSvg,
    connect: connect,
    providerName: function () { return providerName(provider()); },
    hasProvider: function () { return !!provider(); },
    incoming: incoming,
    readTransfer: readTransfer,
    rpc: rpc,
    RPC: RPC
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
