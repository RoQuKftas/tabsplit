/* TabSplit UI. Vanilla JS, no framework, no build step.
 *
 * state -> render() -> DOM. Form inputs are never re-rendered (they keep focus);
 * only the computed regions are written.
 */
(function () {
  'use strict';

  var E = window.TabSplitEngine;
  var D = window.TabSplitData;
  var S = window.TabSplitSolana;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var state = {
    route: 'create',
    currency: 'KRW',
    totalRaw: '120,000',
    people: 4,
    namesRaw: '',
    mode: 'even',
    customRaw: [],
    token: null,
    customToken: null,
    wallet: '',
    walletSource: 'none',
    lockedRates: null,
    payments: [],
    paymentsStatus: 'idle',
    paid: {},
    pay: null
  };

  // ---------------------------------------------------------------- formatting

  function fiat(value, places) {
    return E.formatFiat(value, state.currency, places == null ? {} : { places: places });
  }

  function fiatPerUsd() {
    var rate = D.fiatPerUsd(state.currency);
    return rate == null ? 1 : rate;
  }

  function tokenOf() {
    return state.customToken || D.byId(state.token ? state.token.id : 'usd-coin') || D.tokens()[0];
  }

  function amountFor(token, shareFiat) {
    if (!token) return NaN;
    return E.tokenAmount(shareFiat, fiatPerUsd(), token.priceUsd);
  }

  function tokenText(token, amount, mode) {
    if (!isFinite(amount)) return '—';
    return E.formatToken(amount, null, mode || 'up') + ' ' + token.symbol;
  }

  function names() {
    return state.namesRaw.split(',').map(function (part) { return part.trim(); }).filter(Boolean);
  }

  function shares() {
    var total = E.parseAmount(state.totalRaw);
    var out = [];
    if (state.mode === 'custom') {
      var assigned = 0;
      for (var i = 0; i < state.people; i++) {
        var isLast = i === state.people - 1;
        var value = isLast
          ? E.remainder(total, assigned, state.currency).amount
          : (E.parseAmount(state.customRaw[i]) || 0);
        if (!isLast) assigned += E.parseAmount(state.customRaw[i]) || 0;
        out.push({ index: i, fiat: value });
      }
      return out;
    }
    E.splitShares(total, state.people, state.currency).forEach(function (row, i) {
      out.push({ index: i, fiat: row.amount });
    });
    return out;
  }

  /** The amount each person is asked for: rounded up at display precision, so the
   *  receipt, the link and the wallet all show the same number. */
  function shareAmounts() {
    var token = tokenOf();
    return shares().map(function (row) {
      var raw = amountFor(token, row.fiat);
      var places = isFinite(raw) ? E.displayDecimals(raw) : 2;
      var shown = isFinite(raw) ? E.roundTo(raw, places, 'up') : NaN;
      return { fiat: row.fiat, raw: raw, shown: shown, places: places };
    });
  }

  function altTokenFor(token) {
    var preferred = token && token.symbol === 'SOL' ? 'usd-coin' : 'solana';
    var alt = D.byId(preferred);
    if (alt && alt !== token) return alt;
    return D.tokens().filter(function (t) { return t !== token; })[0] || null;
  }

  function peopleNames() {
    var list = names();
    var out = [];
    for (var i = 0; i < state.people; i++) out.push(list[i] || ('Friend ' + (i + 1)));
    return out;
  }

  /** People whose share is exactly zero: they owe nothing, so no payment link is made. */
  function zeroShareNames() {
    var total = E.parseAmount(state.totalRaw);
    if (!isFinite(total) || total <= 0) return [];
    var namesList = peopleNames();
    var out = [];
    shareAmounts().forEach(function (row, i) {
      if (isFinite(row.fiat) && row.fiat === 0) out.push(namesList[i]);
    });
    return out;
  }

  /** Prices need more precision than money: ₩77,630, but also ₩0.0023 for a memecoin. */
  function fiatPrice(value) {
    if (!isFinite(value)) return '—';
    var abs = Math.abs(value);
    var places;
    if (abs >= 10) places = E.minorDigits(state.currency);
    else if (abs >= 1) places = Math.max(2, E.minorDigits(state.currency));
    else if (abs >= 0.01) places = 4;
    else if (abs >= 0.0001) places = 6;
    else places = 8;
    return E.formatFiat(value, state.currency, { places: places });
  }

  function symbolChar(code) {
    return E.symbolFor(code);
  }

  function timeAgo(date) {
    if (!date) return '—';
    var seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
    if (seconds < 45) return 'just now';
    if (seconds < 90) return '1 min ago';
    if (seconds < 3600) return Math.round(seconds / 60) + ' min ago';
    if (seconds < 7200) return '1 hour ago';
    if (seconds < 86400) return Math.round(seconds / 3600) + ' hours ago';
    return Math.round(seconds / 86400) + ' days ago';
  }

  function clock(date) {
    if (!date) return '—';
    try {
      return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(date);
    } catch (err) {
      return date.toISOString().slice(11, 16);
    }
  }

  // ---------------------------------------------------------------- persistence

  function save() {
    try {
      localStorage.setItem('tabsplit.v1', JSON.stringify({
        currency: state.currency,
        wallet: state.wallet,
        walletSource: state.walletSource === 'sample' ? 'none' : state.walletSource,
        token: state.token ? state.token.id : null,
        totalRaw: state.totalRaw,
        people: state.people,
        namesRaw: state.namesRaw
      }));
    } catch (err) { /* private mode */ }
  }

  function restore() {
    try {
      var raw = localStorage.getItem('tabsplit.v1');
      if (!raw) return;
      var saved = JSON.parse(raw);
      if (saved.currency && D.fiatPerUsd(saved.currency)) state.currency = saved.currency;
      if (saved.wallet && S.isAddress(saved.wallet)) {
        state.wallet = saved.wallet;
        state.walletSource = saved.walletSource || 'manual';
      }
      if (saved.token && D.byId(saved.token)) state.token = D.byId(saved.token);
      if (saved.totalRaw) state.totalRaw = saved.totalRaw;
      if (saved.people) state.people = Math.min(20, Math.max(1, saved.people));
      if (saved.namesRaw) state.namesRaw = saved.namesRaw;
    } catch (err) { /* ignore a corrupt blob */ }
  }

  // ---------------------------------------------------------------- rendering

  function render() {
    renderControls();
    renderReceipt();
    renderTokenDetail();
    renderWallet();
    renderPayments();
  }

  function renderControls() {
    $('#total-input').value = state.totalRaw;
    $('#amount-sym').textContent = symbolChar(state.currency);
    var select = $('#currency-select');
    if (select.value !== state.currency) select.value = state.currency;
    $('#people-count').textContent = String(state.people);
    $('#total-hint').textContent = E.minorDigits(state.currency) === 0
      ? 'Tap the field and type — ' + state.currency + ' has no decimals.'
      : 'Tap the field and type — cents are fine.';
    var namesInput = $('#names-input');
    if (document.activeElement !== namesInput) namesInput.value = state.namesRaw;
    $('#people-minus').disabled = state.people <= 1;
    $('#people-plus').disabled = state.people >= 20;
    $('#mode-even').classList.toggle('is-on', state.mode === 'even');
    $('#mode-custom').classList.toggle('is-on', state.mode === 'custom');
    $('#mode-even').setAttribute('aria-checked', state.mode === 'even');
    $('#mode-custom').setAttribute('aria-checked', state.mode === 'custom');
    renderCustomShares();
    renderTokenGrid();
  }

  function renderCustomShares() {
    var box = $('#custom-shares');
    if (state.mode !== 'custom') {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    var list = peopleNames();
    var current = shares();
    var html = list.slice(0, state.people).map(function (name, i) {
      var isLast = i === state.people - 1;
      var value = isLast ? current[i].fiat : (E.parseAmount(state.customRaw[i]) || 0);
      return '<label class="custom-row">' +
        '<span class="custom-name">' + escapeHtml(name) + '</span>' +
        '<span class="custom-input-wrap">' +
        '<span class="custom-sym">' + escapeHtml(symbolChar(state.currency)) + '</span>' +
        '<input type="text" inputmode="decimal" data-custom="' + i + '" value="' +
        escapeHtml(fmtRaw(value)) + '"' + (isLast ? ' readonly aria-readonly="true"' : '') + ' />' +
        '</span></label>';
    }).join('');
    box.innerHTML = html;
    $$('[data-custom]', box).forEach(function (input) {
      input.addEventListener('input', function () {
        var index = Number(input.getAttribute('data-custom'));
        state.customRaw[index] = input.value;
        renderReceipt();
        syncCustomLast();
      });
    });
  }

  /** The last person's field is the leftover. Keep it in step with the receipt without
   *  rebuilding the inputs (a rebuild would drop focus from the field being typed in). */
  function syncCustomLast() {
    var box = $('#custom-shares');
    if (!box || box.hidden || state.mode !== 'custom') return;
    var last = box.querySelector('input[data-custom="' + (state.people - 1) + '"]');
    if (!last) return;
    var list = shares();
    var amount = list.length ? list[list.length - 1].fiat : NaN;
    last.value = fmtRaw(amount);
  }

  function renderTokenGrid() {
    var grid = $('#token-grid');
    if (grid.childElementCount === 0) {
      grid.innerHTML = D.tokens().map(function (token) {
        return '<button type="button" class="token-chip" data-id="' + escapeHtml(token.id) + '" role="radio">' +
          '<img class="token-logo" alt="" loading="lazy" src="' + escapeHtml(token.imageUrl || '') + '"' +
          ' onerror="this.style.visibility=\'hidden\'" />' +
          '<span class="token-sym">' + escapeHtml(token.symbol) + '</span>' +
          '<span class="token-name">' + escapeHtml(token.name) + '</span>' +
          '</button>';
      }).join('');
      $$('.token-chip', grid).forEach(function (chip) {
        chip.addEventListener('click', function () {
          var id = chip.getAttribute('data-id');
          state.customToken = null;
          state.token = D.byId(id);
          save();
          render();
        });
      });
    }
    var current = tokenOf();
    $$('.token-chip', grid).forEach(function (chip) {
      var on = current && !state.customToken && chip.getAttribute('data-id') === current.id;
      chip.classList.toggle('is-on', !!on);
      chip.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  function renderReceipt() {
    var token = tokenOf();
    var total = E.parseAmount(state.totalRaw);
    var list = shares();
    var each = list.length ? list[0].fiat : NaN;

    $('#receipt-label').textContent = ($('#label-input').value || 'The bill').trim() || 'The bill';
    $('#receipt-meta').textContent = state.people + (state.people === 1 ? ' person' : ' people');
    $('#r-total').textContent = isFinite(total) ? fiat(total) : '—';
    $('#r-people').textContent = String(state.people);

    var rate = token && isFinite(token.priceUsd) && token.priceUsd > 0 ? token.priceUsd : null;
    $('#r-rate').textContent = rate
      ? '1 ' + token.symbol + ' = ' + fiatPrice(rate * fiatPerUsd())
      : '—';

    var amounts = shareAmounts();
    var first = amounts[0] || { shown: NaN, fiat: NaN };
    var varied = state.mode === 'custom' && amounts.length > 1 && amounts.some(function (row) {
      return Math.abs(row.fiat - first.fiat) > 1e-9;
    });
    /* A negative total, or custom shares that add up to more than the total, leave a
       negative remainder. Never show a negative "each friend sends" — say nothing fits. */
    var blockedShare = !isFinite(total) || total <= 0 || list.some(function (row) {
      return !isFinite(row.fiat) || row.fiat < 0;
    });
    var alt = altTokenFor(token);
    var altAmount = alt ? E.tokenAmount(first.fiat, fiatPerUsd(), alt.priceUsd) : NaN;
    var bigEl = $('#r-each');
    if (blockedShare) {
      document.querySelector('.answer-label').textContent = 'Each friend sends';
      bigEl.textContent = '—';
      $('#r-each-alt').textContent = '';
    } else if (varied) {
      var fiatValues = amounts.map(function (row) { return row.fiat; });
      var low = Math.min.apply(null, fiatValues);
      var high = Math.max.apply(null, fiatValues);
      var lowToken = amountFor(token, low);
      var highToken = amountFor(token, high);
      document.querySelector('.answer-label').textContent = 'Shares range';
      bigEl.textContent = fiat(low) + ' – ' + fiat(high);
      $('#r-each-alt').textContent = isFinite(lowToken) && isFinite(highToken)
        ? E.formatToken(lowToken, E.displayDecimals(lowToken), 'up') + ' – ' +
          tokenText(token, highToken)
        : '';
    } else {
      document.querySelector('.answer-label').textContent = 'Each friend sends';
      bigEl.textContent = amounts.length === 1
        ? (isFinite(first.shown) ? E.formatToken(first.shown, first.places) + ' ' + token.symbol : '—')
        : (isFinite(first.shown) ? E.formatToken(first.shown, first.places) + ' ' + token.symbol : '—');
      $('#r-each-alt').textContent = isFinite(first.fiat)
        ? fiat(first.fiat) + (state.people > 1 ? ' each' : '') +
          (alt && isFinite(altAmount) ? ' · or ' + tokenText(alt, altAmount) : '')
        : '';
    }

    var shownRows = amounts.length > 8 ? amounts.slice(0, 6) : amounts;
    var hiddenRows = amounts.length - shownRows.length;
    var rows = shownRows.map(function (row, i) {
      var showAmount = isFinite(total) && total > 0 && isFinite(row.shown) && isFinite(row.fiat) && row.fiat > 0;
      return '<li>' +
        '<span class="who">' + escapeHtml(peopleNames()[i]) + '</span>' +
        '<span class="what">' + escapeHtml(showAmount ? E.formatToken(row.shown, row.places) + ' ' + token.symbol : '—') + '</span>' +
        '</li>';
    }).join('');
    if (hiddenRows > 0) {
      rows += '<li class="more"><span class="who">and ' + hiddenRows + ' more</span>' +
        '<span class="what">' + (state.mode === 'even' ? 'same share' : '') + '</span></li>';
    }
    $('#people-list').innerHTML = rows;

    var stamp = state.lockedRates ? 'Rates locked ' + clock(state.lockedRates.at) : 'Rates at ' + clock(new Date());
    $('#r-stamp').textContent = stamp;
    $('#rate-stamp').textContent = D.state.liveOk ? ('live · ' + clock(D.state.liveAt || new Date())) : ('saved · ' + (D.state.fetchedAt ? clock(D.state.fetchedAt) : '—'));
    $('#net-chip').hidden = false;
    $('#net-chip-text').textContent = D.state.liveOk ? 'Live rates' : 'Saved rates';

    renderNotes(token, total, list);
  }

  function renderNotes(token, total, list) {
    var notes = [];
    var walletOk = S.isAddress(state.wallet);

    if (!isFinite(total)) {
      notes.push({ level: 'warn', text: 'Type the total on the receipt to see each share.' });
    } else if (total <= 0) {
      notes.push({ level: 'warn', text: 'The total on the receipt must be more than zero.' });
    }
    if (state.mode === 'custom' && isFinite(total) && total > 0) {
      var sum = 0;
      var badIdx = -1;
      var negIdx = -1;
      var owners = peopleNames();
      list.forEach(function (row, i) {
        if (i >= list.length - 1) return;
        var typed = E.parseAmount(state.customRaw[i]);
        if (!isFinite(typed)) { if (badIdx < 0) badIdx = i; }
        else if (typed < 0) { if (negIdx < 0) negIdx = i; }
        sum += isFinite(typed) && typed > 0 ? typed : 0;
      });
      if (badIdx >= 0) {
        notes.push({ level: 'warn', text: 'One of the shares isn’t a number, so it counts as zero. Type an amount for ' +
          owners[badIdx] + '.' });
      } else if (negIdx >= 0) {
        notes.push({ level: 'bad', text: 'A share can’t be negative. Type 0 or more for each person.' });
      } else if (sum > total + 0.0000001) {
        notes.push({ level: 'bad', text: 'The shares you typed add up to ' + fiat(sum - total) +
          ' more than the total. Lower one of them before creating payment links.' });
      }
    }
    if (isFinite(total) && total > 0) {
      var zeros = zeroShareNames();
      if (zeros.length) {
        notes.push({ level: 'info', text: zeros.join(', ') + (zeros.length > 1 ? ' owe ' : ' owes ') +
          ' nothing, so no payment link is made for ' + (zeros.length > 1 ? 'them' : zeros[0]) + '.' });
      }
    }
    if (state.walletSource === 'sample') {
      notes.push({ level: 'warn', text: 'The address is a sample. Replace it with your own before you send the links.' });
    } else if (!walletOk) {
      notes.push({ level: 'info', text: 'Add your wallet address in step 3 to create payment links.' });
    }
    if (token && token.liquidityUsd != null) {
      var impact = E.priceImpact(E.shareInUsd(list.length ? list[0].fiat : 0, fiatPerUsd()), token.liquidityUsd);
      var check = E.verdict(impact);
      if (check.level === 'warn' || check.level === 'bad') {
        notes.push({ level: check.level, text: check.headline + ' — ' + check.detail });
      }
    }
    if (token && !token.curated && token.indexed && token.priceUsd == null) {
      notes.push({ level: 'warn', text: 'We have no price for this token, so we cannot size the share. Pick another token or check the address.' });
    }
    if (state.lockedRates && token && isFinite(token.priceUsd)) {
      var d = E.drift(state.lockedRates[token.id], token.priceUsd);
      if (d != null && Math.abs(d) > 0.01) {
        notes.push({ level: 'info', text: token.symbol + ' moved ' + E.pct(d * 100) + ' since you opened this page. The links keep the amount you created them with.' });
      }
    }

    var box = $('#receipt-note');
    box.innerHTML = notes.slice(0, 3).map(function (note) {
      return '<span class="note note-' + note.level + '">' + escapeHtml(note.text) + '</span>';
    }).join('');

    var negativeShare = list.some(function (row) { return !isFinite(row.fiat) || row.fiat < 0; });
    var ready = walletOk && isFinite(total) && total > 0 && token && isFinite(token.priceUsd) && !negativeShare;
    $('#share-btn').disabled = !ready;
    $('#copy-all-btn').disabled = !ready;
    $('#share-btn').textContent = ready ? 'Create payment request' : 'Finish the steps above';

    var bar = $('#mini-bar');
    var mini = shareAmounts()[0] || { shown: NaN, places: 2 };
    bar.hidden = state.route !== 'create';
    var miniOk = isFinite(mini.shown) && token && isFinite(total) && total > 0 && !negativeShare;
    $('#mini-amount').textContent = miniOk
      ? E.formatToken(mini.shown, mini.places) + ' ' + token.symbol
      : '—';
    var action = $('#mini-action');
    action.textContent = ready ? 'Request' : (walletOk ? 'Finish' : 'Add wallet');
    action.onclick = function () {
      if (ready) { openShareSheet(); return; }
      var target = walletOk ? $('#token') : $('#wallet');
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  }

  function renderTokenDetail() {
    var token = tokenOf();
    if (!token) {
      $('#token-detail').innerHTML = '';
      return;
    }
    var allAmounts = shareAmounts();
    var firstAmount = allAmounts.length
      ? allAmounts.reduce(function (best, row) {
        return row.fiat > best.fiat ? row : best;
      }, allAmounts[0])
      : { shown: NaN, fiat: 0 };
    var shareFiat = shares().length ? shares()[0].fiat : 0;
    var amount = firstAmount.shown;
    var impact = token.liquidityUsd != null
      ? E.priceImpact(E.shareInUsd(shareFiat, fiatPerUsd()), token.liquidityUsd)
      : null;
    var check = E.verdict(impact);
    var change = token.change24h;
    var chgClass = change == null ? 'flat' : (change >= 0 ? 'up' : 'down');
    var chgText = change == null ? '24h —' : E.pct(change) + ' · 24h';

    var facts = [];
    if (token.liquidityUsd != null) {
      facts.push(['Deepest pool', '$' + compactUsd(token.liquidityUsd)]);
      facts.push(['Impact at this size', impact == null ? '—' : E.formatNumber(impact * 100, impact * 100 < 1 ? 2 : 1) + '%']);
    }
    if (token.top10HolderPct != null) facts.push(['Top 10 holders', E.formatNumber(token.top10HolderPct, 1) + '%']);
    if (token.holdersCount != null) facts.push(['Holders', compactCount(token.holdersCount)]);

    var spark = token.spark7d && token.spark7d.length > 4 ? sparkSvg(token.spark7d, chgClass) : '';

    $('#token-detail').innerHTML =
      '<div class="detail-head">' +
        '<img class="detail-logo" alt="" src="' + escapeHtml(token.imageUrl || '') + '" onerror="this.style.visibility=\'hidden\'" />' +
        '<div class="detail-name"><strong>' + escapeHtml(token.name) + '</strong>' +
          '<span>' + escapeHtml(token.symbol) + ' · Solana</span></div>' +
        '<div class="detail-price"><strong>' + (isFinite(token.priceUsd) ? fiatPrice(token.priceUsd * fiatPerUsd()) : '—') + '</strong>' +
          '<span class="chg ' + chgClass + '">' + escapeHtml(chgText) + '</span></div>' +
      '</div>' +
      (spark ? '<div class="detail-spark">' + spark + '<span class="spark-label">7 days</span></div>' : '') +
      '<p class="verdict ' + check.level + '"><strong>' + escapeHtml(check.headline) + '.</strong> ' + escapeHtml(check.detail) + '</p>' +
      (facts.length ? '<dl class="fact-grid">' + facts.map(function (row) {
        return '<div><dt>' + escapeHtml(row[0]) + '</dt><dd>' + escapeHtml(row[1]) + '</dd></div>';
      }).join('') + '</dl>' : '') +
      '<p class="detail-foot">A share of ' + escapeHtml(isFinite(amount) ? E.formatToken(amount, firstAmount.places) + ' ' + token.symbol : '—') +
        ' at today’s rate' + (isFinite(shareFiat) ? ' (' + escapeHtml(fiat(shareFiat)) + ')' : '') + '.' +
        (token.liquidityUsd != null ? ' On-chain data provided by GeckoTerminal.' : '') + '</p>';
  }

  function renderWallet() {
    var input = $('#wallet-input');
    if (document.activeElement !== input) input.value = state.wallet;
    var valid = S.isAddress(state.wallet);
    var stamp = $('#wallet-stamp');
    var hint = $('#wallet-hint');
    if (state.walletSource === 'connected') stamp.textContent = 'connected';
    else if (state.walletSource === 'sample') stamp.textContent = 'sample';
    else stamp.textContent = valid ? 'ready' : 'not set';

    /* Only rewrite the hint when its content changes. A render() from the total field's
       blur must not replace the button the user is in the middle of clicking — the
       browser would drop that click because the pressed element left the DOM. */
    var html;
    if (state.walletSource === 'sample') {
      html = 'This is a sample address, so payments made now would not reach you. ' +
        '<button type="button" class="link-btn" id="wallet-clear">Clear it</button> and paste yours, or connect a wallet.';
    } else if (state.wallet && !valid) {
      html = 'That does not look like a Solana address (32 bytes, base58).';
    } else if (valid) {
      html = 'Friends pay this address directly — <code>' + escapeHtml(E.shortAddress(state.wallet, 6, 6)) + '</code>. ' +
        'TabSplit never asks for a signature.';
    } else {
      html = 'Paste the address you want to be paid at, or connect a wallet. ' +
        '<button type="button" class="link-btn" id="wallet-sample">Try a sample address</button>';
    }
    if (hint.getAttribute('data-rendered') !== html) {
      hint.innerHTML = html;
      hint.setAttribute('data-rendered', html);
      var clear = $('#wallet-clear');
      if (clear) clear.addEventListener('click', function () {
        state.wallet = '';
        state.walletSource = 'none';
        save();
        render();
      });
      var sample = $('#wallet-sample');
      if (sample) sample.addEventListener('click', function () {
        state.wallet = randomAddress();
        state.walletSource = 'sample';
        render();
      });
    }
    var connect = $('#wallet-connect');
    connect.textContent = S.hasProvider() ? 'Connect ' + S.providerName() : 'Connect wallet';
  }

  function renderPayments() {
    var card = $('#payments');
    var valid = S.isAddress(state.wallet);
    if (!valid || state.walletSource === 'sample') {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    var list = $('#payments-list');
    if (state.paymentsStatus === 'loading') {
      list.innerHTML = '<p class="muted">Reading your recent transfers…</p>';
      return;
    }
    if (state.paymentsStatus === 'error') {
      list.innerHTML = '<p class="muted">Could not reach a Solana node just now. <button type="button" class="link-btn" id="payments-retry">Try again</button></p>';
      var retry = $('#payments-retry');
      if (retry) retry.addEventListener('click', loadPayments);
      return;
    }
    if (!state.payments.length) {
      list.innerHTML = '<p class="muted">' + (state.paymentsStatus === 'idle'
        ? 'Nothing loaded yet — press “Check again” to look for payments.'
        : 'No new transfers in the last few transactions.') + '</p>';
      return;
    }
    var list2 = shares();
    var token = tokenOf();
    list.innerHTML = state.payments.map(function (row) {
      var key = row.signature.slice(0, 12);
      var paid = state.paid[key];
      var match = matchShare(row, list2, token);
      var knownMint = row.mint === 'native' ? D.byId('solana') : D.byMint(row.mint);
      var rowSym = row.symbol || (knownMint && knownMint.symbol) || E.shortAddress(row.mint, 4, 4);
      return '<div class="payment-row' + (paid ? ' is-paid' : '') + '">' +
        '<span class="pay-amt">' + escapeHtml(E.formatToken(row.amount, null, 'round')) + ' ' + escapeHtml(rowSym) + '</span>' +
        '<span class="pay-when">' + escapeHtml(timeAgo(row.blockTime ? new Date(row.blockTime * 1000) : null)) + '</span>' +
        (paid
          ? '<span class="pay-tag">' + escapeHtml(paid) + '</span>'
          : (match
            ? '<button type="button" class="mini-btn" data-mark="' + escapeHtml(key) + '" data-who="' + escapeHtml(match) + '">Looks like ' + escapeHtml(match) + '</button>'
            : '<a class="mini-btn" href="https://solscan.io/tx/' + escapeHtml(row.signature) + '" target="_blank" rel="noopener">View</a>')) +
        '</div>';
    }).join('');
    $$('[data-mark]', list).forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.paid[btn.getAttribute('data-mark')] = btn.getAttribute('data-who');
        try { localStorage.setItem('tabsplit.paid', JSON.stringify(state.paid)); } catch (err) { /* ignore */ }
        renderPayments();
      });
    });
  }

  function matchShare(row, list, token) {
    var names = peopleNames();
    // A friend can switch token on their payment page, so match against the token that
    // actually arrived (when we know its price) rather than only the token on screen.
    var arrived = row.mint === 'native' ? D.byId('solana') : D.byMint(row.mint);
    var compareToken = arrived && isFinite(arrived.priceUsd) && arrived.priceUsd > 0 ? arrived : token;
    for (var i = 0; i < list.length; i++) {
      var expected = amountFor(compareToken, list[i].fiat);
      if (!isFinite(expected) || expected <= 0) continue;
      if (Math.abs(row.amount - expected) / expected < 0.02) return names[i];
    }
    return null;
  }

  var paymentsTimer = null;
  function schedulePayments(delay) {
    if (paymentsTimer) clearTimeout(paymentsTimer);
    if (!S.isAddress(state.wallet) || state.walletSource === 'sample') return;
    paymentsTimer = setTimeout(loadPayments, delay);
  }

  async function loadPayments() {
    state.paymentsStatus = 'loading';
    renderPayments();
    try {
      state.payments = await S.incoming(state.wallet, 8);
      state.paymentsStatus = 'ok';
    } catch (err) {
      state.paymentsStatus = 'error';
    }
    renderPayments();
  }

  // ---------------------------------------------------------------- token lookup

  async function useMint() {
    var input = $('#mint-input');
    var hint = $('#mint-hint');
    var value = input.value.trim();
    if (!S.isAddress(value)) {
      hint.textContent = 'That is not a Solana token address — they are 32–44 characters, base58.';
      hint.className = 'hint hint-bad';
      return;
    }
    var known = D.resolveMint(value);
    hint.textContent = 'Looking this mint up on-chain…';
    hint.className = 'hint';
    var facts = await D.tokenFacts(value);

    if (!known && !facts) {
      hint.textContent = 'No market found for that address. That usually means the token is brand new, has no pool at all, or the address is wrong — worth a second look before anyone pays with it.';
      hint.className = 'hint hint-bad';
      return;
    }

    var base = known || {};
    state.customToken = {
      id: (base.id || facts.id || 'custom'),
      symbol: (facts && facts.symbol) || base.symbol || 'TOKEN',
      name: (facts && facts.name) || base.name || 'Solana token',
      mint: value,
      native: false,
      priceUsd: (facts && facts.priceUsd) || base.priceUsd || null,
      liquidityUsd: (facts && facts.liquidityUsd) || base.liquidityUsd || null,
      volume24hUsd: (facts && facts.volume24hUsd) || base.volume24hUsd || null,
      top10HolderPct: base.top10HolderPct || null,
      holdersCount: base.holdersCount || null,
      imageUrl: (facts && facts.imageUrl) || base.imageUrl || null,
      curated: false,
      live: !!(facts && facts.priceUsd)
    };
    state.lockedRates = null;

    if (state.customToken.priceUsd == null) {
      var live = await D.priceForMint(value);
      if (live) {
        state.customToken.priceUsd = live.priceUsd;
        state.customToken.change24h = live.change24h;
      }
    }
    render();

    var parts = [];
    if (facts && facts.priceUsd) parts.push('live price from GeckoTerminal');
    if (facts && facts.liquidityUsd) parts.push('pool depth $' + compactUsd(facts.liquidityUsd));
    if (state.customToken.priceUsd == null) {
      hint.textContent = 'Found ' + state.customToken.symbol + ', but there is no usable price right now — that is itself a warning.';
      hint.className = 'hint hint-bad';
    } else {
      hint.textContent = 'Using ' + state.customToken.symbol + (parts.length ? ' (' + parts.join(' · ') + ')' : '') + '.';
      hint.className = 'hint';
    }
  }

  // ---------------------------------------------------------------- payment requests

  function payParams(person, shareFiat, amount, places) {
    var token = tokenOf();
    if (!isFinite(amount)) {
      amount = amountFor(token, shareFiat);
    }
    if (!isFinite(places)) places = E.displayDecimals(amount);
    var params = new URLSearchParams();
    params.set('to', state.wallet);
    params.set('m', token.native ? 'native' : token.mint);
    params.set('s', token.symbol);
    params.set('a', S.amountString(amount, places));
    params.set('c', state.currency);
    params.set('f', String(Math.round(shareFiat * Math.pow(10, E.minorDigits(state.currency))) / Math.pow(10, E.minorDigits(state.currency))));
    params.set('n', person);
    params.set('p', String(state.people));
    var label = ($('#label-input').value || '').trim();
    if (label) params.set('l', label.slice(0, 40));
    params.set('t', String(Date.now()));
    return params;
  }

  function payUrl(params) {
    return location.origin + location.pathname + '#/pay?' + params.toString();
  }

  function buildRequests() {
    var namesList = peopleNames();
    return shareAmounts().map(function (row, i) {
      var params = payParams(namesList[i], row.fiat, row.shown, row.places);
      return {
        name: namesList[i], fiat: row.fiat, amount: row.shown, places: row.places,
        url: payUrl(params), params: params
      };
    }).filter(function (req) {
      /* A zero share has no amount a wallet can send — a link with a=0 would not even
         open the pay page — so only people with something to pay get a request. */
      return isFinite(req.fiat) && req.fiat > 0 && isFinite(req.amount) && req.amount > 0;
    });
  }

  function openShareSheet() {
    var requests = buildRequests();
    state.lockedRates = { at: new Date() };
    D.tokens().forEach(function (t) { state.lockedRates[t.id] = t.priceUsd; });
    var token = tokenOf();
    var list = $('#share-list');
    list.innerHTML = requests.map(function (req) {
      return '<li>' +
        '<div class="share-who"><strong>' + escapeHtml(req.name) + '</strong>' +
          '<span>' + escapeHtml(fiat(req.fiat)) + ' · ' +
          escapeHtml(isFinite(req.amount) ? E.formatToken(req.amount, req.places) + ' ' + token.symbol : '—') + '</span></div>' +
        '<div class="share-actions">' +
          '<button type="button" class="mini-btn" data-copy="' + escapeHtml(req.url) + '">Copy link</button>' +
          '<button type="button" class="mini-btn" data-qr="' + escapeHtml(req.url) + '" data-who="' + escapeHtml(req.name) + '">QR</button>' +
        '</div>' +
        '<div class="share-qr" data-qr-box="' + escapeHtml(req.name) + '" hidden></div>' +
        '</li>';
    }).join('');
    $$('[data-copy]', list).forEach(function (btn) {
      btn.addEventListener('click', function () {
        copy(btn.getAttribute('data-copy'));
        btn.textContent = 'Copied';
        setTimeout(function () { btn.textContent = 'Copy link'; }, 1600);
      });
    });
    $$('[data-qr]', list).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var box = list.querySelector('[data-qr-box="' + cssEscape(btn.getAttribute('data-who')) + '"]');
        if (!box) return;
        if (!box.hidden) { box.hidden = true; return; }
        box.innerHTML = S.qrSvg(btn.getAttribute('data-qr'));
        box.hidden = false;
      });
    });

    $('#share-text').value = messageFor(requests, token);
    render();
    var dialog = $('#share-dialog');
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function messageFor(requests, token) {
    var label = ($('#label-input').value || '').trim();
    var lines = [];
    lines.push((label ? label : 'The bill') + ' — ' + fiat(E.parseAmount(state.totalRaw) || 0) + ', split ' + state.people + ' ways.');
    requests.forEach(function (req) {
      lines.push(req.name + ': ' + fiat(req.fiat) + ' (' +
        (isFinite(req.amount) ? E.formatToken(req.amount, req.places) + ' ' + token.symbol : '—') + ')');
      lines.push(req.url);
    });
    var zeros = zeroShareNames();
    if (zeros.length) {
      lines.push(zeros.join(', ') + (zeros.length > 1 ? ' owe ' : ' owes ') + 'nothing — no payment needed.');
    }
    lines.push('');
    lines.push('Tap your link, approve in your wallet — that is the whole payment.');
    return lines.join('\n');
  }

  // ---------------------------------------------------------------- pay view

  function parseHash() {
    var hash = location.hash || '';
    if (hash.indexOf('#/pay') !== 0) return null;
    var queryIndex = hash.indexOf('?');
    var params = new URLSearchParams(queryIndex >= 0 ? hash.slice(queryIndex + 1) : '');
    var to = params.get('to') || '';
    var mint = params.get('m') || 'native';
    var amount = Number(params.get('a'));
    if (!S.isAddress(to) || !isFinite(amount) || amount <= 0) return null;
    return {
      to: to,
      mint: mint,
      symbol: params.get('s') || '',
      amount: amount,
      currency: (params.get('c') || 'USD').toUpperCase(),
      fiatShare: Number(params.get('f') || NaN),
      name: params.get('n') || 'there',
      people: Number(params.get('p') || 0),
      label: params.get('l') || '',
      createdAt: Number(params.get('t') || 0)
    };
  }

  function payToken() {
    var pay = state.pay;
    if (!pay) return null;
    if (pay.mint === 'native') {
      var sol = D.byId('solana');
      return sol ? Object.assign({}, sol, { native: true }) : { id: 'solana', symbol: 'SOL', name: 'Solana', native: true, mint: 'native', priceUsd: null };
    }
    var known = D.byMint(pay.mint);
    if (known) return known;
    var resolved = D.resolveMint(pay.mint);
    if (resolved) return resolved;
    return { id: 'custom', symbol: pay.symbol || 'token', name: pay.symbol || 'Token', mint: pay.mint, priceUsd: null, native: false };
  }

  function renderPay() {
    var pay = state.pay;
    if (!pay) {
      location.hash = '#/';
      return;
    }
    $('#create-view').hidden = true;
    $('#pay-view').hidden = false;
    var token = payToken();
    var currencyOk = D.fiatPerUsd(pay.currency) != null;
    var currency = currencyOk ? pay.currency : 'USD';
    var perUsd = currencyOk ? D.fiatPerUsd(currency) : 1;

    var displayToken = state.pay.tokenChoiceToken || token;
    var rawDisplay = state.pay.tokenChoiceAmount != null ? state.pay.tokenChoiceAmount : pay.amount;
    var places = isFinite(rawDisplay) ? E.displayDecimals(rawDisplay) : 2;
    // Round up at display precision, the same way the request was created, so the big
    // number, the token chip and the wallet URI all ask for the identical amount.
    var displayAmount = isFinite(rawDisplay) ? E.roundTo(rawDisplay, places, 'up') : NaN;

    $('#pay-kicker').textContent = pay.label || 'Payment request';
    $('#pay-title').textContent = 'Hi ' + pay.name + ' — your share';
    $('#pay-sub').textContent = 'Split ' + (pay.people || '') + (pay.people ? ' ways · ' : '') +
      (pay.createdAt ? 'created ' + timeAgo(new Date(pay.createdAt)) : 'ready to pay');

    $('#pay-fiat').textContent = isFinite(pay.fiatShare)
      ? (currencyOk ? E.formatFiat(pay.fiatShare, currency)
        : E.formatNumber(pay.fiatShare, 2) + ' ' + pay.currency)
      : '';
    $('#pay-token').textContent = (isFinite(displayAmount) ? E.formatToken(displayAmount, places) : '—') + ' ' + displayToken.symbol;
    $('#pay-rate').textContent = isFinite(displayToken.priceUsd)
      ? '1 ' + displayToken.symbol + ' = ' + fiatIn(displayToken.priceUsd * perUsd, currency) + ' · Data provided by Coingecko'
      : '';

    var sparkToken = D.byId(displayToken.id) || displayToken;
    $('#pay-spark').innerHTML = sparkToken && sparkToken.spark7d
      ? sparkSvg(sparkToken.spark7d, (sparkToken.change24h || 0) >= 0 ? 'up' : 'down')
      : '';

    var choices = D.tokens().filter(function (t) { return isFinite(t.priceUsd) && t.priceUsd > 0; });
    var chosen = displayToken.symbol;
    $('#pay-tokens').innerHTML = !currencyOk
      ? '<p class="hint">This link names a currency this page doesn’t list (' + escapeHtml(pay.currency) +
        '), so it can be paid in ' + escapeHtml(displayToken.symbol) + ' only.</p>'
      : choices.map(function (t) {
        var value = t.symbol === token.symbol
          ? pay.amount
          : E.tokenAmount(pay.fiatShare, perUsd, t.priceUsd);
        return '<button type="button" class="pay-chip' + (t.symbol === chosen ? ' is-on' : '') + '" data-pay-token="' + escapeHtml(t.id) + '">' +
          '<img alt="" src="' + escapeHtml(t.imageUrl || '') + '" onerror="this.style.visibility=\'hidden\'" />' +
          '<span>' + escapeHtml(t.symbol) + '</span>' +
          '<em>' + escapeHtml(isFinite(value) ? E.formatToken(value, null, 'up') : '—') + '</em>' +
          '</button>';
      }).join('');

    var uri;
    try {
      uri = S.payUri({
        recipient: pay.to,
        amount: displayAmount,
        places: Math.max(places, 6),
        mint: displayToken.native ? null : displayToken.mint,
        native: !!displayToken.native,
        label: 'TabSplit',
        message: (pay.name + (pay.label ? ' · ' + pay.label : '')).slice(0, 100),
        memo: 'TabSplit'
      });
    } catch (err) {
      uri = '';
    }
    // The spec URI itself: phones hand `solana:` to any Solana Pay wallet; on a desktop the
    // QR code is the way in, which is why it sits right under the button.
    $('#pay-open').href = uri || '#';
    $('#pay-qr-box').innerHTML = uri ? S.qrSvg(uri) : '<p class="muted">QR unavailable</p>';
    state.pay.uri = uri;

    var solToken = D.byId('solana') || {};
    var cost = E.payerCost({
      solPriceUsd: solToken.priceUsd,
      fiatPerUsd: perUsd,
      needsTokenAccount: !displayToken.native
    });
    var rows = ['<div><span>Network fee</span><strong>' +
      (isFinite(cost.feeFiat) ? E.formatFiat(cost.feeFiat, currency, { places: 2 }) : '—') + '</strong></div>'];
    if (!displayToken.native) {
      rows.push('<div><span>First ' + escapeHtml(displayToken.symbol) + ' account (rent, stays in your wallet)</span><strong>' +
        (isFinite(cost.rentFiat) ? E.formatFiat(cost.rentFiat, currency, { places: 2 }) : '—') + '</strong></div>');
    }
    $('#pay-fees').innerHTML = rows.join('');

    $('#pay-why').innerHTML = isFinite(pay.fiatShare) && isFinite(displayToken.priceUsd) && currencyOk
      ? escapeHtml(E.formatFiat(pay.fiatShare, currency)) + ' ÷ <b>' +
        escapeHtml(fiatIn(displayToken.priceUsd * perUsd, currency)) + '</b> per ' +
        escapeHtml(displayToken.symbol) + ' = <b>' + escapeHtml(isFinite(displayAmount) ? E.formatToken(displayAmount, places) : '—') + ' ' +
        escapeHtml(displayToken.symbol) + '</b>. The amount was fixed when the request was created, so it will not drift while you decide.'
      : 'The amount was fixed when the request was created.';
    $('#pay-recipient').textContent = E.shortAddress(pay.to, 6, 6);
    $('#pay-stamp').textContent = pay.createdAt ? 'Amount fixed ' + clock(new Date(pay.createdAt)) : '';

    $$('[data-pay-token]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var t = D.byId(btn.getAttribute('data-pay-token'));
        if (!t) return;
        state.pay.tokenChoiceToken = t;
        state.pay.tokenChoiceAmount = t.symbol === token.symbol
          ? pay.amount
          : E.tokenAmount(pay.fiatShare, perUsd, t.priceUsd);
        renderPay();
      });
    });
  }

  function fiatIn(value, code) {
    if (!isFinite(value)) return '—';
    var abs = Math.abs(value);
    var places = abs >= 10 ? E.minorDigits(code) : abs >= 1 ? Math.max(2, E.minorDigits(code)) : abs >= 0.01 ? 4 : 6;
    return E.formatFiat(value, code, { places: places });
  }

  // ---------------------------------------------------------------- helpers

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function cssEscape(text) {
    return String(text).replace(/["\\]/g, '\\$&');
  }

  function fmtRaw(value) {
    if (!isFinite(value)) return '';
    return String(Number(value.toFixed(E.minorDigits(state.currency))));
  }

  function compactUsd(value) {
    if (value >= 1e9) return E.formatNumber(value / 1e9, 1) + 'B';
    if (value >= 1e6) return E.formatNumber(value / 1e6, 1) + 'M';
    if (value >= 1e3) return E.formatNumber(value / 1e3, 1) + 'K';
    return E.formatNumber(value, 0);
  }

  function compactCount(value) {
    if (value >= 1e6) return E.formatNumber(value / 1e6, 1) + 'M';
    if (value >= 1e3) return E.formatNumber(value / 1e3, 1) + 'K';
    return E.formatNumber(value, 0);
  }

  function sparkSvg(points, cls) {
    var width = 132;
    var height = 34;
    var values = points.filter(function (v) { return isFinite(v) && v > 0; });
    if (values.length < 3) return '';
    var min = Math.min.apply(null, values);
    var max = Math.max.apply(null, values);
    var span = max - min || 1;
    var step = width / (values.length - 1);
    var path = values.map(function (v, i) {
      var x = (i * step).toFixed(2);
      var y = (height - ((v - min) / span) * height).toFixed(2);
      return (i ? 'L' : 'M') + x + ' ' + y;
    }).join(' ');
    return '<svg class="spark ' + cls + '" viewBox="0 0 ' + width + ' ' + height + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<path d="' + path + '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" /></svg>';
  }

  function randomAddress() {
    var alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    var bytes = new Uint8Array(32);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (var i = 0; i < 32; i++) bytes[i] = Math.floor(Math.random() * 256);
    // base58-encode
    var digits = [0];
    for (var b = 0; b < bytes.length; b++) {
      var carry = bytes[b];
      for (var j = 0; j < digits.length; j++) {
        carry += digits[j] << 8;
        digits[j] = carry % 58;
        carry = (carry / 58) | 0;
      }
      while (carry > 0) { digits.push(carry % 58); carry = (carry / 58) | 0; }
    }
    var out = '';
    for (var k = 0; k < 32 && bytes[k] === 0; k++) out += '1';
    for (var m = digits.length - 1; m >= 0; m--) out += alphabet[digits[m]];
    return out;
  }

  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); } catch (err) { /* ignore */ }
    document.body.removeChild(area);
  }

  // ---------------------------------------------------------------- wiring

  function wire() {
    var select = $('#currency-select');
    select.innerHTML = D.currencies().map(function (code) {
      return '<option value="' + escapeHtml(code) + '">' + escapeHtml(code) + ' — ' + escapeHtml(currencyName(code)) + '</option>';
    }).join('');
    select.value = state.currency;
    select.addEventListener('change', function () {
      state.currency = select.value;
      state.customRaw = [];
      save();
      render();
      D.refreshLive(state.currency, []).then(render);
    });

    $('#total-input').addEventListener('input', function (ev) {
      state.totalRaw = evaf(ev).value;
      save();
      renderReceipt();
      syncCustomLast();
    });
    $('#total-input').addEventListener('blur', function (ev) {
      var value = E.parseAmount(evaf(ev).value);
      if (isFinite(value)) {
        state.totalRaw = E.formatNumber(value, E.minorDigits(state.currency));
        evaf(ev).value = state.totalRaw;
        save();
        /* Not render(): rebuilding the custom-share inputs here would swallow the
           click that caused this blur (e.g. tapping into a share field or a button). */
        renderReceipt();
        syncCustomLast();
      }
    });

    $('#label-input').addEventListener('input', function () {
      $('#receipt-label').textContent = ($('#label-input').value || 'The bill').trim() || 'The bill';
    });

    $('#people-minus').addEventListener('click', function () {
      state.people = Math.max(1, state.people - 1);
      save();
      render();
    });
    $('#people-plus').addEventListener('click', function () {
      state.people = Math.min(20, state.people + 1);
      save();
      render();
    });
    $('#names-input').addEventListener('input', function (ev) {
      state.namesRaw = evaf(ev).value;
      save();
      renderReceipt();
      renderCustomShares();
    });

    $('#mode-even').addEventListener('click', function () { state.mode = 'even'; render(); });
    $('#mode-custom').addEventListener('click', function () {
      // Start from the even split so the first thing the user sees is their real shares,
      // not a wall of zeroes.
      var even = E.splitShares(E.parseAmount(state.totalRaw), state.people, state.currency);
      state.customRaw = even.slice(0, -1).map(function (row) { return String(row.amount); });
      state.mode = 'custom';
      render();
    });

    $('#mint-use').addEventListener('click', useMint);
    $('#mint-input').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); useMint(); }
    });

    $('#wallet-input').addEventListener('input', function (ev) {
      state.wallet = evaf(ev).value.trim();
      state.walletSource = state.wallet ? 'manual' : 'none';
      save();
      renderWallet();
      renderReceipt();
      renderPayments();
      schedulePayments(900);
    });
    $('#wallet-connect').addEventListener('click', async function () {
      var btn = $('#wallet-connect');
      var original = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Opening wallet…';
      try {
        var result = await S.connect();
        state.wallet = result.address;
        state.walletSource = 'connected';
        save();
        render();
        loadPayments();
      } catch (err) {
        $('#wallet-hint').textContent = err.code === 'no_wallet'
          ? 'No Solana wallet in this browser. Paste your address instead — that works everywhere.'
          : ('Could not connect: ' + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = original;
      }
    });

    $('#share-btn').addEventListener('click', openShareSheet);
    $('#copy-all-btn').addEventListener('click', function () {
      var requests = buildRequests();
      copy(messageFor(requests, tokenOf()));
      var btn = $('#copy-all-btn');
      var original = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(function () { btn.textContent = original; }, 1600);
    });
    $('#share-copy').addEventListener('click', function () {
      copy($('#share-text').value);
      $('#share-copy').textContent = 'Copied';
      setTimeout(function () { $('#share-copy').textContent = 'Copy message'; }, 1600);
    });
    $('#payments-refresh').addEventListener('click', loadPayments);
    $('#pay-copy').addEventListener('click', function () {
      copy(location.href);
      $('#pay-copy').textContent = 'Copied';
      setTimeout(function () { $('#pay-copy').textContent = 'Copy payment link'; }, 1600);
    });
    $('#pay-recipient-copy').addEventListener('click', function () {
      copy(state.pay ? state.pay.to : '');
      $('#pay-recipient-copy').textContent = 'Copied';
      setTimeout(function () { $('#pay-recipient-copy').textContent = 'Copy'; }, 1600);
    });
    $('#example-btn').addEventListener('click', function () {
      state.totalRaw = '120,000';
      state.currency = 'KRW';
      state.people = 4;
      state.namesRaw = 'Jiwon, Minho, Sara, Me';
      state.mode = 'even';
      state.token = D.byId('usd-coin');
      state.customToken = null;
      $('#label-input').value = 'Dinner at Gino’s';
      save();
      render();
      D.refreshLive(state.currency, []).then(render);
    });

    window.addEventListener('hashchange', route);
  }

  function evaf(ev) { return ev.target; }

  function currencyName(code) {
    try {
      var names = new Intl.DisplayNames(['en'], { type: 'currency' });
      return names.of(code) || code;
    } catch (err) {
      return code;
    }
  }

  function route() {
    var dialog = $('#share-dialog');
    if (dialog && dialog.open) dialog.close();
    var pay = parseHash();
    if (pay) {
      state.route = 'pay';
      state.pay = pay;
      renderPay();
      document.title = 'Your share — ' + (isFinite(pay.fiatShare) ? E.formatFiat(pay.fiatShare, pay.currency) : 'TabSplit');
      window.scrollTo(0, 0);
      // Fresh prices on the pay page too, then re-render the alternatives.
      D.refreshLive('USD', []).then(function () { if (state.pay) renderPay(); });
      return;
    }
    state.route = 'create';
    $('#pay-view').hidden = true;
    $('#create-view').hidden = false;
    document.title = 'TabSplit — split the bill, get paid in SOL';
    render();
  }

  async function init() {
    try {
      await D.load();
    } catch (err) {
      $('#receipt-note').innerHTML = '<span class="note note-bad">The rate snapshot did not load (' + escapeHtml(err.message) + '). Reload the page.</span>';
      return;
    }
    state.token = D.byId('usd-coin') || D.tokens()[0];
    restore();
    try {
      var paid = localStorage.getItem('tabsplit.paid');
      if (paid) state.paid = JSON.parse(paid);
    } catch (err) { /* ignore */ }
    wire();
    var label = $('#label-input');
    if (!label.value) label.value = 'Dinner at Gino’s';
    render();
    route();
    D.refreshLive(state.currency, []).then(render);
    if (S.isAddress(state.wallet) && state.walletSource !== 'sample') schedulePayments(1500);
    setInterval(function () {
      if (document.visibilityState === 'visible') {
        D.refreshLive(state.currency, []).then(function () {
          if (state.route === 'pay') renderPay(); else render();
        });
      }
    }, 90000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') D.refreshLive(state.currency, []).then(render);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
