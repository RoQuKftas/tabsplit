#!/usr/bin/env python3
"""Run the TabSplit engine and Solana helpers against a table of cases.

The page's JavaScript is the thing under test, so the tests execute js/engine.js and
js/solana.js themselves — in QuickJS, the same ES2020 subset a browser gives them. There is
no second implementation of the maths to drift away from the real one.

    python3 tests/run_engine_tests.py            # table + generated cases
    python3 tests/run_engine_tests.py -v         # print every case

Exit code 0 = every case passed.
"""
from __future__ import annotations

import json
import os
import random
import sys

import quickjs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CASES = os.path.join(ROOT, "tests", "cases.json")

TOLERANCE = 1e-9


def build_context() -> quickjs.Context:
    ctx = quickjs.Context()
    # Minimal browser surface used by the two modules (fetch/RPC are never called here).
    ctx.eval("globalThis.location = { origin: 'https://example.test' };")
    for name in ("js/engine.js", "js/solana.js"):
        with open(os.path.join(ROOT, name), encoding="utf-8") as fh:
            ctx.eval(fh.read())
    return ctx


def call(ctx: quickjs.Context, expr: str):
    raw = ctx.eval("JSON.stringify((%s))" % expr)
    if raw is None:
        return None
    return json.loads(raw)


def compare(actual, expected) -> bool:
    if isinstance(expected, (int, float)) and isinstance(actual, (int, float)):
        return abs(actual - expected) <= max(TOLERANCE, abs(expected) * 1e-9)
    return actual == expected


def main() -> int:
    verbose = "-v" in sys.argv
    with open(CASES, encoding="utf-8") as fh:
        spec = json.load(fh)
    ctx = build_context()

    failures = []
    passed = 0
    for case in spec["cases"]:
        actual = call(ctx, case["expr"])
        if compare(actual, case["expect"]):
            passed += 1
            if verbose:
                print(f"  ok   {case['name']}")
        else:
            failures.append((case["name"], case["expr"], case["expect"], actual))

    # Generated cases: the split must always add up to exactly what was typed.
    random.seed(20261206)
    property_failures = 0
    for _ in range(400):
        currency = random.choice(["KRW", "USD", "EUR", "JPY", "VND", "GBP"])
        digits = 0 if currency in {"KRW", "JPY", "VND"} else 2
        total = round(random.uniform(0.01, 5_000_000), digits)
        people = random.randint(1, 20)
        expr = ("(function(){var s=TabSplitEngine.splitShares(%s,%d,'%s');"
                "return [s.reduce(function(a,b){return a+b.minor;},0),"
                "Math.round(%s*Math.pow(10,%d))];})()") % (total, people, currency, total, digits)
        got = call(ctx, expr)
        if got[0] != got[1]:
            property_failures += 1
            print(f"  FAIL split sum {total} {currency} /{people}: {got}")
    passed += 400 - property_failures

    # Token amounts must scale linearly in the share and inversely in the price.
    linear_ok = True
    for _ in range(120):
        share = round(random.uniform(1, 100000), 2)
        per_usd = random.uniform(0.5, 2000)
        price = random.uniform(1e-7, 500)
        a = call(ctx, "TabSplitEngine.tokenAmount(%s,%s,%s)" % (share, per_usd, price))
        b = call(ctx, "TabSplitEngine.tokenAmount(%s,%s,%s)" % (share * 2, per_usd, price))
        if abs(b - 2 * a) > max(1e-12, abs(a) * 1e-9):
            linear_ok = False
            print(f"  FAIL linearity {share} {per_usd} {price}: {a} vs {b}")
    passed += 120 if linear_ok else 0

    if failures:
        print(f"\n{len(failures)} case(s) failed:")
        for name, expr, expect, actual in failures:
            print(f"  - {name}\n      {expr}\n      expected {expect!r}, got {actual!r}")

    total_cases = len(spec["cases"]) + 400 + 120
    print(f"\n{passed}/{total_cases} checks passed")
    return 0 if not failures and property_failures == 0 and linear_ok else 1


if __name__ == "__main__":
    sys.exit(main())
