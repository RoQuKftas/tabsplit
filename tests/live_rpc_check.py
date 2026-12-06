#!/usr/bin/env python3
"""Check the transfer reader against real mainnet transactions.

The unit tests use fixtures; this one takes live transactions from a public Solana RPC and
runs js/solana.js's readTransfer over them, so the parser is exercised on the shape the
network actually returns today.

    python3 tests/live_rpc_check.py                       # a busy public address
    python3 tests/live_rpc_check.py <address> --limit 5

Read-only: two RPC calls, no keys.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.request

import quickjs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENDPOINTS = ["https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"]
DEFAULT_ADDRESS = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"


def rpc(method, params):
    payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    last = None
    for endpoint in ENDPOINTS:
        req = urllib.request.Request(endpoint, data=payload,
                                     headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=25) as res:
                body = json.loads(res.read().decode())
            if "error" in body:
                last = body["error"]
                continue
            return body["result"]
        except Exception as exc:  # noqa: BLE001 — try the next endpoint
            last = exc
    raise SystemExit(f"no endpoint answered: {last}")


def main() -> int:
    address = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_ADDRESS
    limit = 5
    if "--limit" in sys.argv:
        limit = int(sys.argv[sys.argv.index("--limit") + 1])

    ctx = quickjs.Context()
    ctx.eval("globalThis.location = { origin: 'https://example.test' };")
    with open(os.path.join(ROOT, "js", "solana.js"), encoding="utf-8") as fh:
        ctx.eval(fh.read())

    signatures = rpc("getSignaturesForAddress", [address, {"limit": limit}])
    print(f"{len(signatures)} recent signatures for {address}")
    found = 0
    for sig in signatures:
        if sig.get("err"):
            continue
        tx = rpc("getTransaction", [sig["signature"], {
            "encoding": "jsonParsed", "maxSupportedTransactionVersion": 0, "commitment": "confirmed"
        }])
        if not tx:
            continue
        expr = "JSON.stringify(TabSplitSolana.readTransfer(%s, %s))" % (
            json.dumps(tx), json.dumps(address))
        result = json.loads(ctx.eval(expr))
        if result:
            found += 1
            print(f"  {sig['signature'][:12]}… -> {result['amount']:.9g} {result.get('symbol') or result['mint'][:8]}")
        else:
            print(f"  {sig['signature'][:12]}… -> nothing credited (outgoing or unrelated)")
    # The same transactions seen from the other side: whoever received the money must show
    # up as a credit. This is the positive case that a sender's history alone cannot show.
    print("\ncounterparty scan (who the same transactions paid):")
    credits = 0
    for sig in signatures:
        if sig.get("err"):
            continue
        tx = rpc("getTransaction", [sig["signature"], {
            "encoding": "jsonParsed", "maxSupportedTransactionVersion": 0, "commitment": "confirmed"
        }])
        if not tx:
            continue
        keys = [k if isinstance(k, str) else k.get("pubkey")
                for k in tx["transaction"]["message"]["accountKeys"]]
        for key in keys[:12]:
            if key == address:
                continue
            expr = "JSON.stringify(TabSplitSolana.readTransfer(%s, %s))" % (json.dumps(tx), json.dumps(key))
            result = json.loads(ctx.eval(expr))
            if result:
                credits += 1
                print(f"  {key[:8]}… received {result['amount']:.9g} "
                      f"{result.get('symbol') or result['mint'][:8]} in {sig['signature'][:10]}…")

    print(f"\nparsed {found} incoming transfer(s) for the address, {credits} credit(s) for its counterparties")
    return 0 if (found or credits) else 1


if __name__ == "__main__":
    sys.exit(main())
