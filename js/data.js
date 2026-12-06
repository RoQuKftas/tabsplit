/* TabSplit data layer.
 *
 * Two sources, one shape:
 *   1. js/data/snapshot.json — built offline with the Coingecko key (see scripts/).
 *      Everything a keyless page cannot reach: on-chain pool depth, holder data, the
 *      Solana mint index. Refreshed by .github/workflows/refresh-data.yml.
 *   2. Coingecko's public, keyless /simple/price — used to keep the numbers a person
 *      actually pays fresh while the page is open. If it is rate limited we stay on the
 *      snapshot and say so on screen; we never invent a price.
 */
(function (global) {
  'use strict';

  var PUBLIC = 'https://api.coingecko.com/api/v3';
  // GeckoTerminal's public API needs no key and allows any origin, so a pasted mint gets
  // live price and pool depth without the app holding a secret.
  var GT = 'https://api.geckoterminal.com/api/v2';
  var SNAPSHOT_URL = 'js/data/snapshot.json';

  var state = {
    ready: false,
    snapshot: null,
    tokensById: {},
    tokensByMint: {},
    fiat: { USD: 1 },
    fetchedAt: null,
    liveAt: null,
    liveOk: false,
    lastError: null
  };

  function normaliseToken(row) {
    return Object.assign({}, row, {
      priceUsd: typeof row.priceUsd === 'number' ? row.priceUsd : null,
      live: false
    });
  }

  async function load() {
    var res = await fetch(SNAPSHOT_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('snapshot ' + res.status);
    var snap = await res.json();
    state.snapshot = snap;
    state.fiat = Object.assign({ USD: 1 }, snap.fiat || {});
    state.fetchedAt = snap.meta && snap.meta.fetchedAt ? new Date(snap.meta.fetchedAt) : null;
    (snap.tokens || []).forEach(function (row) {
      var token = normaliseToken(row);
      state.tokensById[token.id] = token;
      state.tokensByMint[token.mint] = token;
    });
    state.ready = true;
    return state;
  }

  function tokens() {
    return Object.keys(state.tokensById).map(function (id) { return state.tokensById[id]; });
  }

  function byId(id) {
    return state.tokensById[id] || null;
  }

  function byMint(mint) {
    return state.tokensByMint[mint] || null;
  }

  /** Address -> known coin, either a curated token or an entry from the mint index. */
  function resolveMint(mint) {
    var address = String(mint || '').trim();
    if (!address) return null;
    var known = state.tokensByMint[address];
    if (known) return Object.assign({}, known, { indexed: true });
    var entry = (state.snapshot && state.snapshot.mints && state.snapshot.mints[address]) || null;
    if (!entry) return null;
    return {
      id: entry.id,
      symbol: (entry.symbol || '').toUpperCase(),
      name: entry.name,
      mint: address,
      native: false,
      priceUsd: null,
      liquidityUsd: null,
      indexed: true,
      curated: false
    };
  }

  function fiatPerUsd(code) {
    var value = state.fiat[String(code || '').toUpperCase()];
    return isFinite(value) && value > 0 ? value : null;
  }

  function currencies() {
    return Object.keys(state.fiat).sort(function (a, b) {
      if (a === 'USD') return -1;
      if (b === 'USD') return 1;
      if (a === 'KRW') return -1;
      if (b === 'KRW') return 1;
      return a.localeCompare(b);
    });
  }

  function getJSON(url) {
    return fetch(url, { headers: { accept: 'application/json' } }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
  }

  /**
   * One keyless request that refreshes: the price of every curated token, plus the
   * exchange rate for the currency on screen. Silent no-op on failure.
   */
  async function refreshLive(currency, extraIds) {
    var ids = tokens().filter(function (t) { return !t.native; }).map(function (t) { return t.id; });
    ids.push('solana');
    ids = ids.concat((extraIds || []).filter(function (id) { return id && ids.indexOf(id) === -1; }));
    var vs = ['usd'];
    var code = String(currency || 'USD').toUpperCase();
    if (code !== 'USD') vs.push(code.toLowerCase());
    var url = PUBLIC + '/simple/price?ids=' + ids.join(',') + '&vs_currencies=' + vs.join(',') +
      '&include_24hr_change=true';
    try {
      var body = await getJSON(url);
      var changed = 0;
      ids.forEach(function (id) {
        var row = body[id];
        if (!row || typeof row.usd !== 'number') return;
        var token = state.tokensById[id];
        if (token) {
          token.priceUsd = row.usd;
          if (typeof row.usd_24h_change === 'number') token.change24h = row.usd_24h_change;
          token.live = true;
          changed++;
        }
        if (id === 'usd-coin' && typeof row[code.toLowerCase()] === 'number') {
          var perUsd = row[code.toLowerCase()] / row.usd;
          if (isFinite(perUsd) && perUsd > 0) state.fiat[code] = perUsd;
        }
      });
      state.liveAt = new Date();
      state.liveOk = changed > 0;
      state.lastError = null;
      return { ok: state.liveOk, changed: changed };
    } catch (err) {
      state.liveOk = false;
      state.lastError = err.message;
      return { ok: false, error: err.message };
    }
  }

  /** Price for one mint we have no snapshot row for (still keyless). */
  async function priceForMint(mint) {
    var url = PUBLIC + '/simple/token_price/solana?contract_addresses=' +
      encodeURIComponent(mint) + '&vs_currencies=usd&include_24hr_change=true';
    try {
      var body = await getJSON(url);
      var row = body[mint.toLowerCase()] || body[mint] || null;
      if (!row || typeof row.usd !== 'number') return null;
      return { priceUsd: row.usd, change24h: row.usd_24h_change };
    } catch (err) {
      return null;
    }
  }

  /** Live price and pool depth for any Solana mint, straight from GeckoTerminal. */
  async function tokenFacts(mint) {
    var address = String(mint || '').trim();
    if (!address) return null;
    try {
      var res = await fetch(GT + '/networks/solana/tokens/' + encodeURIComponent(address), {
        headers: { accept: 'application/json' }
      });
      if (!res.ok) return null;
      var payload = await res.json();
      var a = (payload.data && payload.data.attributes) || {};
      var price = Number(a.price_usd);
      var liquidity = Number(a.total_reserve_in_usd);
      var volume = Number(a.volume_usd && a.volume_usd.h24);
      return {
        source: 'geckoterminal',
        name: a.name || null,
        symbol: (a.symbol || '').toUpperCase() || null,
        decimals: a.decimals,
        imageUrl: a.image_url || null,
        priceUsd: isFinite(price) && price > 0 ? price : null,
        liquidityUsd: isFinite(liquidity) && liquidity > 0 ? liquidity : null,
        volume24hUsd: isFinite(volume) ? volume : null
      };
    } catch (err) {
      return null;
    }
  }

  global.TabSplitData = {
    load: load,
    state: state,             // read-only in practice
    tokens: tokens,
    byId: byId,
    byMint: byMint,
    resolveMint: resolveMint,
    fiatPerUsd: fiatPerUsd,
    currencies: currencies,
    refreshLive: refreshLive,
    priceForMint: priceForMint,
    tokenFacts: tokenFacts
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
