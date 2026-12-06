# Demo video — shot list (3 minutes)

The submission allows up to 3 minutes. This is the cut that shows the whole product without
a single unexplained click. Record the deployed site, not a local build.

**Before recording**

1. Open https://roqukftas.github.io/tabsplit/ in a fresh browser profile so the page starts
   at its defaults (a warm cream receipt, `KRW`, `₩120,000`, USDC, 4 people).
2. Have Phantom installed in that profile, signed in, with a small SOL balance.
3. Set the window to 1440 × 900, hide the bookmarks bar.
4. Record at 30 fps with the cursor visible. English narration or captions.

| Time | On screen | Say (or caption) |
|---|---|---|
| 0:00–0:12 | The hero and the receipt card | "Somebody puts the whole dinner on their card. Everyone else owes a share — and nobody wants to work out what that is in crypto. This is TabSplit." |
| 0:12–0:30 | Type `120,000`; set 4 people; type the names | "Type the bill once. Four people, ₩30,000 each. The receipt on the right is already the answer, and it shows every person's line." |
| 0:30–0:45 | Change the currency to USD, then back to KRW | "Forty-one currencies. It is the same bill — the app is converting with Coingecko fiat rates, not a hard-coded table." |
| 0:45–1:05 | Click **Set each share**, give Jiwon 40,000, watch the last share balance | "One person had the expensive main. Set their share and the rest adjust — the shares always add up to the bill to the last minor unit." |
| 1:05–1:30 | Back to **Split evenly**; click **SOL** | "Now the part people get wrong: what does that actually cost to send? SOL at today's rate is 0.3852 per person." |
| 1:30–1:55 | Scroll to the liquidity verdict; click **BONK** | "Here is the check no newcomer can do: how deep is this token's market? USDC sits in a sixteen-billion-dollar pool. BONK does not — the app says so, in plain words, before you ask a friend to send it." |
| 1:55–2:10 | Paste `jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL` into the mint field, press **Use token** | "Any Solana token, by address. This one is looked up live on GeckoTerminal — price and pool depth, no API key in the page." |
| 2:10–2:25 | Click **Connect wallet**, approve in Phantom; or paste an address | "Your address is where friends pay. Connecting a wallet is read-only — TabSplit never asks for a signature here." |
| 2:25–2:40 | **Create payment request**; the sheet with four names; click one **QR** | "Each person gets their own link and QR code, with the amount already filled in. Copy the whole message for the group chat." |
| 2:40–2:55 | Open one link (second tab); the pay page: "Hi Jiwon", amount in won and in USDC, tokens to switch, QR, fees | "This is what your friend sees. Their share in their money, the token amount, and what the network costs. They can pay in something else if that is what they hold." |
| 2:55–3:00 | Back to the receipt, footer attribution | "Coingecko prices, GeckoTerminal pools, Solana Pay for the payment. No account, no key in the browser, no fee." |

## Notes for the recording

- Talk about the **cash-out check** with a real number (the impact percentage), not adjectives.
- Do not skip the "did everyone pay?" card — one sentence is enough: "it reads what actually
  arrived at your address and never guesses who sent it."
- If the sample address dialog appears, clear it first: a real address makes a better video.
- Keep the browser console closed; if you open it, show the Network tab filtering `coingecko`
  to prove where the numbers come from.

## Submitting on Superteam Earn

1. Push any last change; confirm the Tests workflow is green.
2. Upload the video (YouTube unlisted is fine) and put the link in the README.
3. Submit: app URL, repo URL, video URL, and the short description in the track form.
   Tracks do not need credits.
