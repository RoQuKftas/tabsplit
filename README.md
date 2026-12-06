# TabSplit

**Split a bill. Get paid in SOL — or any token your friends hold.**

Live app → **https://roqukftas.github.io/tabsplit/**  ·  Demo video (2:39) → **https://youtu.be/Vxze55C5TsQ**

Someone puts the whole dinner on their card. Everyone else owes a share. TabSplit turns
"you owe me ₩30,000" into something a friend can actually act on: the exact amount of
USDC, SOL or any Solana token, in a link they tap once, with a QR code for the wallet on
their phone. Every number comes from the Coingecko API, and the app flags the one thing a
newcomer cannot see for themselves — whether the token being sent can actually be turned
back into money.

![The split and the receipt](docs/screenshot-create.png)

<p align="center">
  <img src="docs/screenshot-pay.png" alt="A friend's payment page" width="49%" />
  <img src="docs/screenshot-share.png" alt="One link and one QR per person" width="49%" />
</p>

## Why it exists

Settling a group expense in crypto fails in three places, and none of them is the payment
itself:

1. **The division.** Rounded shares that do not add up, or a payer who is a cent short.
2. **The conversion.** "₩30,000" is not payable on Solana. The token amount depends on a
   rate that moved since you looked, and memecoins have twelve digits.
3. **The trust.** A friend sends you a token that looks like $30 and cannot be sold for
   $3, because the pool is empty. Nobody warns them.

TabSplit does those three things and stops there. It never holds funds, never asks for a
signature, and takes no fee.

## What it does

- **One receipt, one answer.** Enter the total, the currency and the people. The shares
  are computed in the currency's smallest unit, so they add up to exactly the total. The
  leftover minor units go to the first people, never lost.
- **"Get paid in" picker.** Ten Solana tokens people actually hold, plus *any* mint address
  (we resolve it against an index of the 400 best-known Solana tokens).
- **Cash-out check.** For each token the app reads its deepest on-chain pool and estimates
  the price impact of selling this specific share, in plain language: *"Easy to cash out"*,
  *"Sellable, with a small cost"*, *"Thin market"*, *"Hard to cash out"*.
- **A link per person.** Each share becomes a page with the amount locked, a QR code, and a
  Phantom universal link. The payer can switch token — the page quotes the same value in
  whatever they hold (USDC, SOL, JUP, BONK …) and rebuilds the payment request.
- **Fees before you tap.** Network fee, plus the rent a first-time token account needs, in
  the payer's own currency.
- **Did everyone pay?** Read-only RPC check of transfers that actually arrived at your
  address. It never guesses who sent them: the app says *"looks like Jiwon's share"* and
  you tap to mark it off.

![Token facts, the receiving address and the payment check](docs/screenshot-details.png)

## How it is built

Plain HTML, CSS and JavaScript. No framework, no build step, no bundler — the files in this
repository are the files the browser runs. That is a deliberate choice for a three-minute
judging session: open DevTools and you are reading the actual product.

```
index.html            both views (create + pay)
css/style.css         the whole design system
js/engine.js          money maths: splits, conversion, rounding, price impact (no DOM)
js/solana.js          address parsing, Solana Pay URIs, wallet connect, read-only RPC
js/data.js            snapshot + live rate refresh
js/app.js             state -> DOM
js/data/snapshot.json generated rates and on-chain facts (see the workflow below)
scripts/fetch_snapshot.py  builds the snapshot with the API key, offline
vendor/qrcode.js      MIT QR encoder (Kazuhiko Arase), vendored so the page has no CDN
tests/                the engine and Solana helpers, executed in QuickJS
```

## Run it locally

```bash
git clone https://github.com/RoQuKftas/tabsplit.git
cd tabsplit
python3 -m http.server 8080
# open http://localhost:8080
```

The app runs with the snapshot that is committed in the repository. To rebuild the snapshot
with your own Coingecko key:

```bash
cp .env.example .env          # then put your key in it
COINGECKO_API_KEY=CG-... python3 scripts/fetch_snapshot.py
python3 tests/run_engine_tests.py
```

`.env.example` documents the only variable the project uses. There is no runtime key, and
`.env` is ignored by git.

## How the Coingecko API is used

Coingecko data is the product, not decoration. Two paths, deliberately separated:

**1. Build time — `scripts/fetch_snapshot.py` (key in the environment, never in the browser)**

| Endpoint | What it provides | Where it appears |
|---|---|---|
| `/simple/price` (`ids=usd-coin`, 41 currencies) | every supported fiat rate per USD | the currency picker, all local-money conversions |
| `/coins/markets` (10 ids, sparkline, 1h/24h/7d) | price, 24h and 7d change, 7-day sparkline, logo | token cards, receipt rate line, pay page sparkline |
| `/coins/{id}` | the Solana mint behind each curated coin | token → payment request |
| `/coins/list?include_platform=true` + `/coins/markets?category=solana-ecosystem` | address → coin index for the top 400 Solana mints | "paste any Solana token address" |
| `/onchain/networks/solana/tokens/{mint}/pools` | deepest pool reserve & 24h volume, **on-chain** | liquidity, price impact, cash-out verdict |
| `/onchain/networks/solana/tokens/{mint}/info` | decimals, holder count, top-10 concentration, GT score | token detail facts |

The snapshot also carries pool depth and holder facts for the ~24 best-known *non-curated*
Solana tokens, so most pasted mints get a real cash-out check from the first render.

**2. Run time — `js/data.js` (keyless public endpoints)**

- `/simple/price` for the curated ids plus the selected currency, every 90 seconds, so the
  number on screen is fresh while a tab is open.
- GeckoTerminal's public API (`/networks/solana/tokens/{mint}`) when someone pastes a mint we
  have no snapshot row for: price *and* total pool depth in one keyless request.

If Coingecko rate-limits the public endpoint, the app falls back to the snapshot and says so
("saved rates · 16:20") instead of inventing a price. A snapshot refresh job
(`.github/workflows/refresh-data.yml`) runs every 30 minutes with the key in Actions secrets
and commits the result. The hackathon key expires on 31 December 2026: after that the job
stops refreshing (and goes red in Actions) while the site keeps serving the last snapshot —
replace `COINGECKO_API_KEY` to keep it current.

## How Solana is used

- **Solana Pay transfer requests** — every share is a spec-compliant `solana:` URI
  (`amount`, `spl-token`, `label`, `message`, `memo`), rendered as a QR code and opened in
  Phantom through its universal link. Any Solana Pay wallet can pay it.
- **Wallet connection** — the payee can connect Phantom, Solflare or Backpack through the
  injected provider instead of pasting an address. TabSplit only reads the public key.
- **On-chain data** — pool depth, holder concentration and the liquidity verdict are Solana
  on-chain facts, read through the Coingecko on-chain endpoints (GeckoTerminal).
- **Read-only RPC** — `getSignaturesForAddress` + `getTransaction` to list transfers that
  arrived at the payee, including parsed SPL balance changes. Two public endpoints
  (`solana-rpc.publicnode.com`, then `api.mainnet-beta.solana.com`) are tried in order,
  because the official one blocks whole address ranges without warning. No key, no signer.

## Verify it

```bash
python3 tests/run_engine_tests.py      # 595 checks, no network
python3 tests/live_rpc_check.py        # the transfer reader against live mainnet transactions
```

The suite loads `js/engine.js` and `js/solana.js` themselves into QuickJS and runs the
table in `tests/cases.json` (75 named cases) plus 520 generated ones: every split adds up to
exactly the typed total across 400 random totals/currencies/headcounts, token amounts are
linear in the share, base58 addresses are validated byte-wise, and Solana Pay URIs are
compared against the spec format. `live_rpc_check.py` then takes real transactions from a
public RPC and shows the reader picking the credited amount out of them (it prints
`received 0.00095504 SOL` for a real transfer, from the counterparty's side). Cases that are
easy to get wrong and easy to test:

- 100 USD split 3 ways → `33.34 / 33.33 / 33.33` (never 99.99)
- 120,000 KRW split 4 ways → `30,000` each, no minor unit invented
- ₩30,000 at 1 SOL = ₩77,630 → `0.3865 SOL`, rounded **up** so the payee is never short
- 900,000 of a token with a $1,000 pool → judged "Hard to cash out" before anyone sends it

UI checks on the deployed build: the create and pay views at desktop width and at 390 / 768 /
1024 px through `tests/viewport.html` (the app loaded in fixed-width iframes, so the real
breakpoints are evaluated — the 390 px document measures 375 px wide with no element past
the edge and 46 px tap targets), the share dialog and its QR codes, a pasted mint resolved
live on GeckoTerminal, a live RPC payment check, and `window.__tabsplitErrors` at 0 page
errors after the whole run. Two real defects were found
and fixed this way: the pay page double-counted rent inside the network fee, and custom
splits briefly rendered `-0.00`.

## Security notes

- **No API key in the browser.** There is no proxy and no key: prices are static JSON built
  offline. Anything a visitor can inspect is public market data.
- **No secrets in git.** `.env` is ignored; the Actions job reads `secrets.COINGECKO_API_KEY`.
- **No custody, no signing.** The app builds payment requests. It cannot move funds, and it
  never asks for a seed phrase.
- **Untrusted input is validated**: mint addresses are base58-decoded to exactly 32 bytes
  before they are used, and amount strings are re-serialised (never interpolated raw) before
  they enter a payment URI.

## Attribution

Price and market data: **Data provided by Coingecko** — https://www.coingecko.com/en/api.
On-chain pools, holders and volume: **On-chain data provided by GeckoTerminal** —
https://www.geckoterminal.com. Both are linked next to the numbers they describe, on every
view that shows them.

QR encoding: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by
Kazuhiko Arase, MIT.

## About the hackathon

Built for **Coingecko Long Tail: Consumer Apps** (deadline 15 Dec 2026, 23:59 UTC). This is
a new project written on 6 December 2026 for this track; it shares no code or concept with
LiqRadar (a Solana liquidation calculator entered in the Trading track) or RightBin (a
recycling classifier entered in Arbiter Hacks). One project, one track.

Demo video: **https://youtu.be/Vxze55C5TsQ** (2:39, 1080p30, English narration and captions,
recorded from the deployed site). The shot list and narration are in
[`docs/DEMO.md`](docs/DEMO.md).

## Known limits

- Rates are only as good as the last snapshot or the last successful keyless refresh; the
  page always stamps the time it used rather than implying live data.
- "Did everyone pay?" reads the last few transactions only (8 signatures), and never claims
  to know who sent a payment. It links to Solscan for the transaction itself.
- Price-impact estimates assume a constant-product pool and half of the pool's USD value on
  the quote side. They are an order-of-magnitude warning, not a quote.
- Mainnet only. A devnet switch would be a small change to `RPC` in `js/solana.js`.
