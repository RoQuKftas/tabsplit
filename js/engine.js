/* TabSplit engine — all of the arithmetic, none of the DOM.
 *
 * Loaded by the page and by tests/run_engine_tests.py (QuickJS), so the numbers a judge
 * sees are the numbers the test suite checked. Nothing here touches the network.
 */
(function (global) {
  'use strict';

  // Currencies with no minor unit. Intl knows this, but QuickJS in the test runner may not,
  // and money must not depend on which runtime read the file.
  var ZERO_DECIMAL = { JPY: 1, KRW: 1, VND: 1, CLP: 1, ISK: 1, PYG: 1, XOF: 1, XAF: 1, RWF: 1, UGX: 1 };
  var SYMBOLS = {
    USD: '$', KRW: '₩', EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', AUD: 'A$', CAD: 'C$',
    CHF: 'Fr', HKD: 'HK$', SGD: 'S$', NZD: 'NZ$', SEK: 'kr', NOK: 'kr', DKK: 'kr',
    PLN: 'zł', CZK: 'Kč', HUF: 'Ft', TRY: '₺', INR: '₹', IDR: 'Rp', THB: '฿',
    PHP: '₱', VND: '₫', MYR: 'RM', NGN: '₦', BRL: 'R$', MXN: 'MX$', ZAR: 'R',
    AED: 'AED', SAR: 'SAR', ILS: '₪', TWD: 'NT$', PKR: 'Rs', BDT: '৳', LKR: 'Rs',
    UAH: '₴', CLP: 'CLP$', ARS: 'AR$', KES: 'KSh', GHS: '₵'
  };

  function minorDigits(code) {
    code = String(code || '').toUpperCase();
    if (ZERO_DECIMAL[code]) return 0;
    return 2;
  }

  function decimals(code) {
    return minorDigits(code);
  }

  /** "120,000" / " 120000.50 " / "1 200,00" -> number, or NaN. */
  function parseAmount(raw) {
    if (typeof raw === 'number') return isFinite(raw) ? raw : NaN;
    if (raw == null) return NaN;
    var cleaned = String(raw).replace(/[\s\u00a0]/g, '').replace(/,/g, '');
    if (cleaned === '' || cleaned === '.' || cleaned === '-') return NaN;
    if (!/^-?\d*(\.\d*)?$/.test(cleaned)) return NaN;
    var value = Number(cleaned);
    return isFinite(value) ? value : NaN;
  }

  /**
   * Split a total into people shares without losing or inventing a minor unit.
   * The leftover minor units go to the first people, so the shares always add up
   * to exactly the total the user typed.
   */
  function splitShares(total, people, code) {
    var n = Math.max(1, Math.floor(people || 1));
    var scale = Math.pow(10, minorDigits(code));
    var totalMinor = Math.round((isFinite(total) ? total : 0) * scale);
    var base = Math.floor(totalMinor / n);
    var leftover = totalMinor - base * n;
    var out = [];
    for (var i = 0; i < n; i++) {
      var minor = base + (i < leftover ? 1 : 0);
      out.push({ minor: minor, amount: minor / scale });
    }
    return out;
  }

  /** Fixed shares in minor units -> object with the remaining amount still to assign. */
  function remainder(total, assigned, code) {
    var scale = Math.pow(10, minorDigits(code));
    var totalMinor = Math.round((isFinite(total) ? total : 0) * scale);
    var assignedMinor = Math.round((isFinite(assigned) ? assigned : 0) * scale);
    return { minor: totalMinor - assignedMinor, amount: (totalMinor - assignedMinor) / scale };
  }

  function shareInUsd(shareFiat, fiatPerUsd) {
    if (!isFinite(shareFiat) || !isFinite(fiatPerUsd) || fiatPerUsd <= 0) return NaN;
    return shareFiat / fiatPerUsd;
  }

  /** How much of a token equals this share. NaN when the price is unusable. */
  function tokenAmount(shareFiat, fiatPerUsd, priceUsd) {
    var usd = shareInUsd(shareFiat, fiatPerUsd);
    if (!isFinite(usd) || !isFinite(priceUsd) || priceUsd <= 0) return NaN;
    return usd / priceUsd;
  }

  /**
   * Four significant digits is what a wallet screen comfortably shows:
   * 30.00 USDC, 0.1713 SOL, 154.1 JUP, 170,454,545 BONK.
   */
  function displayDecimals(amount) {
    if (!isFinite(amount) || amount === 0) return 2;
    var magnitude = Math.floor(Math.log(Math.abs(amount)) / Math.LN10);
    var digits = 3 - magnitude;
    if (digits < 0) digits = 0;
    if (digits > 9) digits = 9;
    return digits;
  }

  function roundTo(value, places, mode) {
    if (!isFinite(value)) return NaN;
    var step = Math.pow(10, places);
    var scaled = value * step;
    // Guard against 0.1*3 style noise deciding a rounding direction.
    var eps = 1e-9;
    var rounded = mode === 'up'
      ? Math.ceil(scaled - eps)
      : mode === 'down'
        ? Math.floor(scaled + eps)
        : Math.round(scaled);
    var out = rounded / step;
    return out === 0 ? 0 : out;   // never hand back -0, which formats as "-0.00"
  }

  /** "12857608" -> "12,857,608" for runtimes without Intl (the QuickJS test runner). */
  function groupDigits(text) {
    var parts = String(text).split('.');
    var whole = parts[0];
    var sign = '';
    if (whole.charAt(0) === '-') { sign = '-'; whole = whole.slice(1); }
    var out = '';
    for (var i = 0; i < whole.length; i++) {
      if (i > 0 && (whole.length - i) % 3 === 0) out += ',';
      out += whole.charAt(i);
    }
    return sign + out + (parts.length > 1 ? '.' + parts[1] : '');
  }

  function formatNumber(value, places) {
    if (!isFinite(value)) return '—';
    if (typeof Intl !== 'undefined' && Intl.NumberFormat) {
      try {
        return new Intl.NumberFormat('en-US', {
          minimumFractionDigits: places,
          maximumFractionDigits: places
        }).format(value);
      } catch (err) { /* fall through */ }
    }
    return groupDigits(value.toFixed(places));
  }

  function formatToken(value, places, mode) {
    if (!isFinite(value)) return '—';
    var places2 = places == null ? displayDecimals(value) : places;
    return formatNumber(roundTo(value, places2, mode || 'round'), places2);
  }

  function formatFiat(value, code, opts) {
    opts = opts || {};
    var places = opts.places == null ? minorDigits(code) : opts.places;
    if (!isFinite(value)) return '—';
    if (typeof Intl !== 'undefined' && Intl.NumberFormat) {
      try {
        return new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency: String(code || 'USD').toUpperCase(),
          minimumFractionDigits: places,
          maximumFractionDigits: places
        }).format(value);
      } catch (err) { /* fall through to the plain form */ }
    }
    var sym = SYMBOLS[String(code || '').toUpperCase()] || (String(code || '').toUpperCase() + ' ');
    return sym + formatNumber(value, places);
  }

  function symbolFor(code) {
    var upper = String(code || '').toUpperCase();
    if (typeof Intl !== 'undefined' && Intl.NumberFormat) {
      try {
        var parts = new Intl.NumberFormat('en-US', { style: 'currency', currency: upper })
          .formatToParts(1234.5);
        for (var i = 0; i < parts.length; i++) {
          if (parts[i].type === 'currency') return parts[i].value;
        }
      } catch (err) { /* fall through */ }
    }
    return SYMBOLS[upper] || upper;
  }

  function pct(value, places) {
    if (!isFinite(value)) return '—';
    var p = places == null ? 1 : places;
    var prefix = value > 0 ? '+' : '';
    return prefix + formatNumber(value, p) + '%';
  }

  /**
   * Rough price impact of selling `amountUsd` of a token into its deepest pool.
   * Constant-product pool, quote side ≈ half the pool's USD reserve.
   * Returns a fraction (0.004 = 0.4%), or null when we have no pool data.
   */
  function priceImpact(amountUsd, liquidityUsd) {
    if (!isFinite(amountUsd) || amountUsd <= 0) return 0;
    if (!isFinite(liquidityUsd) || liquidityUsd <= 0) return null;
    var quoteSide = liquidityUsd / 2;
    return amountUsd / (quoteSide + amountUsd);
  }

  /** Plain-language verdict for a price impact fraction. */
  function verdict(impact) {
    if (impact == null) return { level: 'unknown', headline: 'No pool data', detail: 'We could not read a pool for this token.' };
    if (impact < 0.001) return { level: 'good', headline: 'Easy to cash out', detail: 'Deep pool — selling this share barely moves the price.' };
    if (impact < 0.01) return { level: 'good', headline: 'Easy to cash out', detail: 'There is enough liquidity to sell this share at close to the quoted price.' };
    if (impact < 0.03) return { level: 'watch', headline: 'Sellable, with a small cost', detail: 'The pool is modest, so selling this share would cost a little in price impact.' };
    if (impact < 0.08) return { level: 'warn', headline: 'Thin market', detail: 'This share is a noticeable part of the pool. Selling it would move the price.' };
    return { level: 'bad', headline: 'Hard to cash out', detail: 'The pool is far too small for this share — expect to lose a lot converting it.' };
  }

  /**
   * What the paying friend needs in their wallet. Base fee is 5,000 lamports per
   * signature (two for a token transfer); a first-time token account also locks rent.
   */
  var NETWORK_FEE_SOL = 0.00001;
  var TOKEN_ACCOUNT_RENT_SOL = 0.00203928;

  function fiatOf(sol, solPriceUsd, fiatPerUsd) {
    if (!isFinite(sol) || !isFinite(solPriceUsd) || !isFinite(fiatPerUsd)) return NaN;
    return sol * solPriceUsd * fiatPerUsd;
  }

  function payerCost(opts) {
    var solPriceUsd = opts && opts.solPriceUsd;
    var fiatPerUsd = opts && opts.fiatPerUsd;
    var needsAccount = !!(opts && opts.needsTokenAccount);
    var rentSol = needsAccount ? TOKEN_ACCOUNT_RENT_SOL : 0;
    var sol = NETWORK_FEE_SOL + rentSol;
    return {
      feeSol: NETWORK_FEE_SOL,
      rentSol: rentSol,
      sol: sol,
      feeUsd: isFinite(solPriceUsd) ? NETWORK_FEE_SOL * solPriceUsd : NaN,
      rentUsd: isFinite(solPriceUsd) ? rentSol * solPriceUsd : NaN,
      usd: isFinite(solPriceUsd) ? sol * solPriceUsd : NaN,
      feeFiat: fiatOf(NETWORK_FEE_SOL, solPriceUsd, fiatPerUsd),
      rentFiat: fiatOf(rentSol, solPriceUsd, fiatPerUsd),
      fiat: fiatOf(sol, solPriceUsd, fiatPerUsd)
    };
  }

  /**
   * The difference between the rate a request was created at and the rate now.
   * Used to warn that a share has drifted instead of silently changing the amount.
   */
  function drift(before, after) {
    if (!isFinite(before) || !isFinite(after) || before <= 0) return null;
    return (after - before) / before;
  }

  /** Shorten an address for display: 9WzD…tAWWM */
  function shortAddress(address, head, tail) {
    var a = String(address || '');
    head = head == null ? 4 : head;
    tail = tail == null ? 4 : tail;
    if (a.length <= head + tail + 1) return a;
    return a.slice(0, head) + '…' + a.slice(-tail);
  }

  var Engine = {
    ZERO_DECIMAL: ZERO_DECIMAL,
    SYMBOLS: SYMBOLS,
    minorDigits: minorDigits,
    decimals: decimals,
    parseAmount: parseAmount,
    splitShares: splitShares,
    remainder: remainder,
    shareInUsd: shareInUsd,
    tokenAmount: tokenAmount,
    displayDecimals: displayDecimals,
    roundTo: roundTo,
    formatNumber: formatNumber,
    formatToken: formatToken,
    formatFiat: formatFiat,
    symbolFor: symbolFor,
    pct: pct,
    priceImpact: priceImpact,
    verdict: verdict,
    payerCost: payerCost,
    drift: drift,
    shortAddress: shortAddress,
    NETWORK_FEE_SOL: NETWORK_FEE_SOL,
    TOKEN_ACCOUNT_RENT_SOL: TOKEN_ACCOUNT_RENT_SOL
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
  global.TabSplitEngine = Engine;
})(typeof globalThis !== 'undefined' ? globalThis : this);
