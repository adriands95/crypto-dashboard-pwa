# Crypto Dashboard PWA

An installable Progressive Web App for tracking a crypto portfolio: live prices, portfolio value at each coin's all-time high, an allocation treemap, and a "Moonshot Radar" ranking the top 125 coins by upside to their ATH.

**Live demo:** [adrian-crypto.vercel.app](https://adrian-crypto.vercel.app) — starts empty; add your own coins or import a holdings JSON (stored only on your device).

Built with vanilla HTML, CSS, and JavaScript — no framework, no build step. Market data comes from the public [CoinGecko API](https://www.coingecko.com/en/api).

## Screenshots

I took these with a small demo portfolio so the layout is easy to see without showing anyone's real holdings.

| Holdings | At ATH |
|---|---|
| ![Holdings tab](screenshots/holdings.png) | ![At ATH tab](screenshots/at-ath.png) |
| **Allocation** | **Moonshot Radar** |
| ![Allocation tab](screenshots/allocation.png) | ![Moonshot Radar tab](screenshots/moonshot-radar.png) |

## Features

- **Holdings tab** — live portfolio total with 24h change, per-coin price, 24h/7d change, 7-day sparkline, and holding value. Tap any coin (Holdings, At ATH, Allocation, or Moonshot Radar) for a detail page: price, 24H/7D/30D chart, market cap, rank, volume, circulating/total/max supply, FDV, ATH/ATL with dates, and — for coins you hold — Add/Sell with a live preview of the new position, or remove the coin. Add new coins by symbol. Pull down from the top to refresh prices.
- **At ATH tab** — what the portfolio would be worth if every coin returned to its all-time high, with per-coin hide/show toggles so speculative coins can be excluded from the total.
- **Allocation tab** — portfolio breakdown as a treemap (top 10 coins plus "Other", brand-colored blocks with name and percent inside), with per-coin value, amount, and percentage rows below.
- **Moonshot Radar** — top 125 coins by market cap, sortable by X-to-ATH, volume, 24h/7d/30d change, and % below ATH, with filters for minimum market cap, hiding owned coins, and hiding stablecoins/wrapped tokens. Search and filters live behind compact icon buttons so coins are visible immediately.
- **Installable PWA** — web app manifest + service worker; installs to the iOS/Android home screen, opens full-screen, and caches the app shell plus last-known prices for instant/offline opening.
- **Price-alert push notifications** — optional web push (home-screen app on iOS 16.4+): a Vercel Schedule checks prices every 10 minutes and notifies on big moves (1h ±5%; 24h ±7% BTC/ETH/SOL, ±10% majors, ±15% memes, plus top-mover callouts), with dedupe so the same move doesn't repeat. Only coin symbols are sent to the server for alerts — never amounts.
- **Privacy by design** — holdings amounts are stored only in the browser's `localStorage` on the user's device. Nothing is hardcoded or shared. Import/export holdings as JSON for backup or moving devices.

## How it works

- Prices auto-refresh every 15 seconds while the app is open — one batched CoinGecko `/coins/markets` call per cycle for the active tab, staying under the free keyless rate limit — with a 60-second backoff and cached-data fallback on rate limits.
- Holdings persist in `localStorage`; first load starts empty and prompts to add coins or import a JSON list like `[{"symbol":"BTC","amount":1}]`.
- Service worker caches only the app shell; API responses are cached separately by the app so stale prices are always labeled.

## Run it

Any static host works (Netlify, Cloudflare Pages, GitHub Pages):

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

To install on iPhone: open the hosted URL in Safari → Share → **Add to Home Screen**.

## Skills demonstrated

Progressive Web Apps (manifest, service worker, offline caching) • REST API integration • Responsive mobile-first UI • Client-side state management with localStorage • Data visualization (sparklines, sortable market tables)

## Push alerts setup (Vercel)

The static app runs anywhere; push alerts need the serverless routes in `api/` on Vercel:

1. Create a **private Blob store** (project → Storage → Create → Blob → Private) and connect it to the project. This provisions the store env vars the SDK uses.
2. Set env vars: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (generate with `npx web-push generate-vapid-keys`; the public key must match the one in `app.js`), and `CRON_SECRET` (any long random string).
3. Deploy. `vercel.json` registers a Schedule hitting `/api/check` every 10 minutes.
4. Open the installed home-screen app and tap **Enable price alerts**.
