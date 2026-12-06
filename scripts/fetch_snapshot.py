#!/usr/bin/env python3
"""Build js/data/snapshot.json — the data TabSplit ships with.

Why a snapshot: the site is static (GitHub Pages), so the Coingecko API key must never
reach the browser. This script runs with the key in the environment, on a developer
machine or in the scheduled GitHub Action, and writes a compact JSON file the page can
read from the same origin. No key, no proxy, nothing for a visitor to inspect.

What it collects
  1. Fiat rates: every supported currency per 1 USD (Coingecko simple/price, usd-coin).
  2. Curated Solana tokens people actually hold: price, 24h/7d change, 7-day sparkline,
     mint address, decimals, on-chain liquidity (GeckoTerminal pools via Coingecko API)
     and holder concentration.
  3. A mints index (address -> coin id/symbol/name) for the top Solana tokens, so the
     "paste any token address" field can resolve most real tokens without a live call.

Usage
    COINGECKO_API_KEY=CG-... python3 scripts/fetch_snapshot.py            # write file
    COINGECKO_API_KEY=CG-... python3 scripts/fetch_snapshot.py --dry-run  # report only
    COINGECKO_API_KEY=CG-... python3 scripts/fetch_snapshot.py --refresh  # write to stdout

Exit codes: 0 ok, 2 a required endpoint failed (the old snapshot is left untouched).
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "js", "data", "snapshot.json")

PRO = "https://pro-api.coingecko.com/api/v3"
PUBLIC = "https://api.coingecko.com/api/v3"

# The currencies the bill can be written in. Order is what the picker shows first.
FIATS = [
    "USD", "KRW", "EUR", "GBP", "JPY", "CNY", "AUD", "CAD", "CHF", "HKD",
    "SGD", "NZD", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "TRY", "INR",
    "IDR", "THB", "PHP", "VND", "MYR", "NGN", "BRL", "MXN", "ZAR", "AED",
    "SAR", "ILS", "TWD", "PKR", "BDT", "LKR", "UAH", "CLP", "ARS", "KES", "GHS",
]

# Tokens offered in the picker. Anything else can still be paid by pasting its mint.
CURATED = [
    ("usd-coin", "USDC", "USD Coin", False),
    ("solana", "SOL", "Solana", True),
    ("tether", "USDT", "Tether", False),
    ("jupiter-exchange-solana", "JUP", "Jupiter", False),
    ("bonk", "BONK", "Bonk", False),
    ("jito-staked-sol", "JitoSOL", "Jito Staked SOL", False),
    ("msol", "mSOL", "Marinade Staked SOL", False),
    ("pyth-network", "PYTH", "Pyth Network", False),
    ("raydium", "RAY", "Raydium", False),
    ("dogwifcoin", "WIF", "dogwifhat", False),
]

NATIVE_MINT = "So11111111111111111111111111111111111111112"


def endpoint() -> tuple[str, dict]:
    """Pick the host the key belongs to. Pro keys and demo keys share the CG- prefix,
    so the first host is probed with /ping instead of guessed from the string."""
    key = (os.environ.get("COINGECKO_API_KEY") or "").strip()
    if not key:
        return PUBLIC, {}
    override = (os.environ.get("COINGECKO_BASE_URL") or "").strip().rstrip("/")
    if override:
        header = {"x-cg-demo-api-key": key} if "pro-api" not in override else {"x-cg-pro-api-key": key}
        return override, header
    for base, header in ((PRO, {"x-cg-pro-api-key": key}), (PUBLIC, {"x-cg-demo-api-key": key})):
        try:
            req = urllib.request.Request(base + "/ping", headers={"accept": "application/json", **header})
            with urllib.request.urlopen(req, timeout=20) as r:
                if r.status == 200:
                    return base, header
        except Exception:  # noqa: BLE001 — any failure means "try the other host"
            continue
    raise SystemExit("the Coingecko key was accepted by neither pro-api nor api.coingecko.com")


BASE, HEADERS = endpoint()


def get_json(path: str, params: dict | None = None, attempts: int = 4):
    url = BASE + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    delay = 6.0
    for i in range(attempts):
        req = urllib.request.Request(url, headers={"accept": "application/json", **HEADERS})
        try:
            with urllib.request.urlopen(req, timeout=45) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", "replace")[:200]
            if exc.code == 429 and i + 1 < attempts:
                print(f"    429 — waiting {delay:.0f}s", file=sys.stderr)
                time.sleep(delay)
                delay *= 1.8
                continue
            raise SystemExit(f"HTTP {exc.code} {path}: {body}")
        except urllib.error.URLError as exc:
            if i + 1 < attempts:
                print(f"    network error ({exc.reason}) — retrying", file=sys.stderr)
                time.sleep(4)
                continue
            raise SystemExit(f"network error {path}: {exc.reason}")
    raise SystemExit(f"gave up on {path}")


def f_float(value, default=None):
    try:
        out = float(value)
    except (TypeError, ValueError):
        return default
    return out


def fiat_rates() -> dict:
    lowers = [c.lower() for c in FIATS]
    data = get_json("/simple/price", {"ids": "usd-coin", "vs_currencies": ",".join(lowers)})
    row = data.get("usd-coin") or {}
    usd_price = f_float(row.get("usd"), 1.0) or 1.0
    rates = {}
    for code in FIATS:
        if code == "USD":
            rates["USD"] = 1.0
            continue
        value = f_float(row.get(code.lower()))
        if value and value > 0:
            rates[code] = round(value / usd_price, 6)
    return rates


def markets(ids: list[str]) -> dict:
    data = get_json("/coins/markets", {
        "vs_currency": "usd",
        "ids": ",".join(ids),
        "order": "market_cap_desc",
        "sparkline": "true",
        "price_change_percentage": "1h,24h,7d",
        "locale": "en",
    })
    return {row["id"]: row for row in data}


def solana_mint(coin_id: str) -> str:
    data = get_json(f"/coins/{coin_id}", {
        "localization": "false", "tickers": "false", "market_data": "false",
        "community_data": "false", "developer_data": "false", "sparkline": "false",
    })
    platforms = data.get("platforms") or {}
    return (platforms.get("solana") or "").strip()


def onchain_pools(mint: str) -> dict:
    try:
        pool_rows = get_json(f"/onchain/networks/solana/tokens/{mint}/pools", {"page": 1})["data"]
    except SystemExit as exc:
        print(f"    pools unavailable: {exc}", file=sys.stderr)
        return {}
    pools = []
    for row in pool_rows[:3]:
        a = row.get("attributes") or {}
        pools.append({
            "name": a.get("name"),
            "address": a.get("address"),
            "reserveUsd": round(f_float(a.get("reserve_in_usd"), 0) or 0, 0),
            "volume24hUsd": round(f_float((a.get("volume_usd") or {}).get("h24"), 0) or 0, 0),
            "priceUsd": f_float(a.get("base_token_price_usd")),
        })
    liquidity = sum(p["reserveUsd"] for p in pools)
    return {
        "liquidityUsd": round(liquidity, 0),
        "volume24hUsd": pools[0]["volume24hUsd"] if pools else 0,
        "topPool": pools[0] if pools else None,
        "pools": pools,
    }


def onchain_info(mint: str) -> dict:
    try:
        a = get_json(f"/onchain/networks/solana/tokens/{mint}/info")["data"]["attributes"]
    except SystemExit as exc:
        print(f"    token info unavailable: {exc}", file=sys.stderr)
        return {}
    holders = a.get("holders") or {}
    dist = holders.get("distribution_percentage") or {}
    return {
        "decimals": a.get("decimals"),
        "holdersCount": holders.get("count"),
        "top10HolderPct": f_float(dist.get("top_10")),
        "gtScore": a.get("gt_score"),
        "verified": bool(a.get("gt_verified")),
        "imageUrl": a.get("image_url"),
    }


def mints_index(curated_mints: set[str], enrich: int = 0) -> dict:
    """address -> {id, symbol, name} for Solana tokens ranked by market cap."""
    index: dict[str, dict] = {}
    try:
        listing = get_json("/coins/list", {"include_platform": "true"})
    except SystemExit as exc:
        print(f"    coin list unavailable: {exc}", file=sys.stderr)
        return index
    with_solana = [
        row for row in listing
        if (row.get("platforms") or {}).get("solana")
    ]
    by_id = {row["id"]: row for row in with_solana}
    # Rank by market cap using solana-ecosystem category, then fill from the full list.
    ranked_ids: list[str] = []
    try:
        for page in (1, 2):
            rows = get_json("/coins/markets", {
                "vs_currency": "usd", "category": "solana-ecosystem", "per_page": 250,
                "page": page, "order": "market_cap_desc", "sparkline": "false",
            })
            ranked_ids.extend(r["id"] for r in rows if r["id"] in by_id)
    except SystemExit as exc:
        print(f"    category listing unavailable: {exc}", file=sys.stderr)
    for row in sorted(with_solana, key=lambda r: r.get("market_cap_rank") or 10**9):
        if row["id"] not in ranked_ids and (row.get("market_cap_rank") or 10**9) < 800:
            ranked_ids.append(row["id"])
    for coin_id in ranked_ids[:400]:
        row = by_id.get(coin_id)
        if not row:
            continue
        mint = (row.get("platforms") or {}).get("solana")
        if not mint:
            continue
        index[mint] = {"id": coin_id, "symbol": row.get("symbol", "").upper(), "name": row.get("name", "")}

    # The deepest pools for the best-known non-curated tokens, so "paste any address"
    # still gets a cash-out check for the tokens people actually send.
    done = 0
    examined = 0
    for mint in list(index):
        if done >= enrich or examined >= enrich * 3:
            break
        if mint in curated_mints:
            continue
        examined += 1
        pools = onchain_pools(mint)
        if not pools:
            continue
        # A pool under $50k is not a place a friend's share can be cashed out; such tokens
        # are still resolvable by address, just without pool facts. Spend the calls on
        # tokens where the answer is meaningful.
        if (pools.get("liquidityUsd") or 0) < 50_000:
            continue
        info = onchain_info(mint)
        index[mint].update({
            "liq": pools.get("liquidityUsd"),
            "vol": pools.get("volume24hUsd"),
            "top10": info.get("top10HolderPct"),
            "holders": info.get("holdersCount"),
            "img": info.get("imageUrl"),
        })
        done += 1
        print(f"    enriched {index[mint]['symbol']:8s} liq ${pools.get('liquidityUsd')}")
        time.sleep(1.0)
    return index


def main() -> int:
    dry = "--dry-run" in sys.argv
    if not HEADERS:
        print("warning: no COINGECKO_API_KEY set — using the throttled public endpoint", file=sys.stderr)

    print(f"Coingecko snapshot — {BASE} — {'key set' if HEADERS else 'no key (public, throttled)'}")

    print("  fiat rates")
    rates = fiat_rates()
    print(f"    {len(rates)} currencies: {' '.join(list(rates)[:6])} …")

    curated_mints: set[str] = {NATIVE_MINT}
    print("  curated tokens")
    ids = [c[0] for c in CURATED]
    market_rows = markets(ids)
    tokens = []
    for coin_id, symbol, name, native in CURATED:
        mint = NATIVE_MINT if native else solana_mint(coin_id)
        row = market_rows.get(coin_id) or {}
        if not mint:
            print(f"    {symbol}: no Solana mint — skipped", file=sys.stderr)
            continue
        pools = onchain_pools(mint)
        info = onchain_info(mint)
        spark = ((row.get("sparkline_in_7d") or {}).get("price") or [])
        tokens.append({
            "id": coin_id,
            "symbol": symbol,
            "name": name,
            "mint": mint,
            "native": bool(native),
            "decimals": info.get("decimals"),
            "priceUsd": f_float(row.get("current_price")),
            "change1h": f_float(row.get("price_change_percentage_1h_in_currency")),
            "change24h": f_float(row.get("price_change_percentage_24h_in_currency")),
            "change7d": f_float(row.get("price_change_percentage_7d_in_currency")),
            "marketCapUsd": f_float(row.get("market_cap")),
            "volume24hUsd": f_float(row.get("total_volume")),
            "imageUrl": row.get("image") or info.get("imageUrl"),
            "liquidityUsd": pools.get("liquidityUsd"),
            "poolVolume24hUsd": pools.get("volume24hUsd"),
            "topPool": pools.get("topPool"),
            "holdersCount": info.get("holdersCount"),
            "top10HolderPct": info.get("top10HolderPct"),
            "gtScore": info.get("gtScore"),
            "verified": info.get("verified"),
            "spark7d": [round(float(p), 8) for p in spark[::4] if p],  # hourly -> every 4h
        })
        print(f"    {symbol:7s} ${tokens[-1]['priceUsd']}  liq ${tokens[-1]['liquidityUsd']}")
        curated_mints.add(mint)
        time.sleep(1.2)

    print("  mints index")
    index = mints_index(curated_mints, 0 if "--no-onchain-index" in sys.argv else 24)
    print(f"    {len(index)} mints")

    payload = {
        "meta": {
            "source": "Coingecko API",
            "attribution": "Data provided by Coingecko",
            "attributionUrl": "https://www.coingecko.com/en/api",
            "onchainAttribution": "On-chain data provided by GeckoTerminal",
            "onchainAttributionUrl": "https://www.geckoterminal.com",
            "fetchedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "fiatCount": len(rates),
            "tokenCount": len(tokens),
            "indexCount": len(index),
        },
        "fiat": rates,
        "tokens": tokens,
        "mints": index,
    }

    text = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    print(f"  payload {len(text) / 1024:.1f} KB")
    if dry:
        print("dry run — nothing written")
        return 0
    if "--refresh" in sys.argv:
        print(text)
        return 0
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write(text)
    print(f"wrote {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
