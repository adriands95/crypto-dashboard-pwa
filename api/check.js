"use strict";
/* Scheduled price-alert check (Vercel Schedule, every 15 min).
   Auth: Authorization: Bearer $CRON_SECRET (sent automatically by Vercel
   when CRON_SECRET is set in the project env).
   Thresholds: 1h ±5% any coin; 24h BTC/ETH/SOL ±7%, majors ±10%,
   memes/speculative ±15%; plus top mover callout at 24h ≥10%.
   Dedupe: same coin+direction+window suppressed (1h: 6h, 24h: 12h)
   unless the move grows by a further 5pp (1h) / 10pp (24h). */
const { webpush, vapidReady, configureWebPush, loadState, saveState, json, authorized } = require("./_push");

const MEMES = new Set(["PEPE", "PUMP", "SPX", "WIF", "USELESS", "APU", "NPC", "MOG", "DOGE", "SHIB"]);
const BLUE = new Set(["BTC", "ETH", "SOL"]);
const threshold24h = sym => BLUE.has(sym) ? 7 : MEMES.has(sym) ? 15 : 10;

const fmtPct = n => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
const fmtPrice = n => n == null ? "" :
  n >= 100 ? `$${Math.round(n).toLocaleString("en-US")}` :
  n >= 1 ? `$${n.toFixed(2)}` :
  n >= 0.01 ? `$${n.toFixed(4)}` : `$${n.toPrecision(2)}`;

function shouldAlert(sent, key, pct, windowMs, furtherPp, now) {
  const prev = sent[key];
  if (!prev) return true;
  if (now - prev.at > windowMs) return true;
  return Math.abs(pct) >= Math.abs(prev.pct) + furtherPp;
}

module.exports = async (req, res) => {
  if (!authorized(req)) return json(res, 401, { error: "Unauthorized" });
  if (!vapidReady()) return json(res, 500, { error: "VAPID env vars not set" });
  try {
    const state = await loadState();
    if (!state.subscriptions.length) return json(res, 200, { ok: true, subscriptions: 0, alerts: 0 });

    const ids = [...new Set(state.subscriptions.flatMap(s => s.coins.map(c => c.id)))];
    if (!ids.length) return json(res, 200, { ok: true, subscriptions: state.subscriptions.length, alerts: 0 });

    const url = "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd" +
      `&ids=${encodeURIComponent(ids.join(","))}&price_change_percentage=1h,24h`;
    const cg = await fetch(url, { headers: { accept: "application/json" } });
    if (!cg.ok) return json(res, 200, { ok: false, coingeckoStatus: cg.status, alerts: 0 });
    const rows = await cg.json();
    const byId = Object.fromEntries(rows.map(r => [r.id, r]));

    configureWebPush();
    const now = Date.now();
    let alertsSent = 0;
    const dead = new Set();

    for (const sub of state.subscriptions) {
      const lines = [];
      let topMover = null;
      for (const coin of sub.coins) {
        const row = byId[coin.id];
        if (!row) continue;
        const p1h = row.price_change_percentage_1h_in_currency;
        const p24 = row.price_change_percentage_24h_in_currency ?? row.price_change_percentage_24h;
        if (p24 != null && (!topMover || Math.abs(p24) > Math.abs(topMover.p24))) {
          topMover = { symbol: coin.symbol, p24, price: row.current_price };
        }
        if (p1h != null && Math.abs(p1h) >= 5) {
          const key = `${sub.key}:${coin.symbol}:1h:${p1h >= 0 ? "up" : "down"}`;
          if (shouldAlert(state.sent, key, p1h, 6 * 3600e3, 5, now)) {
            lines.push(`$${coin.symbol} is ${p1h >= 0 ? "up" : "down"} ${fmtPct(p1h).replace("+","").replace("-","")} in 1h · ${fmtPrice(row.current_price)}`);
            state.sent[key] = { at: now, pct: p1h };
          }
        }
        if (p24 != null && Math.abs(p24) >= threshold24h(coin.symbol)) {
          const key = `${sub.key}:${coin.symbol}:24h:${p24 >= 0 ? "up" : "down"}`;
          if (shouldAlert(state.sent, key, p24, 12 * 3600e3, 10, now)) {
            lines.push(`$${coin.symbol} is ${p24 >= 0 ? "up" : "down"} ${fmtPct(p24).replace("+","").replace("-","")} in 24h · ${fmtPrice(row.current_price)}`);
            state.sent[key] = { at: now, pct: p24 };
          }
        }
      }
      const top24Key = topMover &&
        `${sub.key}:${topMover.symbol}:24h:${topMover.p24 >= 0 ? "up" : "down"}`;
      if (topMover && Math.abs(topMover.p24) >= 10 &&
          !lines.some(l => l.startsWith(topMover.symbol + " ")) &&
          !(state.sent[top24Key] && now - state.sent[top24Key].at <= 12 * 3600e3)) {
        const key = `${sub.key}:${topMover.symbol}:top:${topMover.p24 >= 0 ? "up" : "down"}`;
        if (shouldAlert(state.sent, key, topMover.p24, 12 * 3600e3, 10, now)) {
          lines.push(`$${topMover.symbol} is ${topMover.p24 >= 0 ? "up" : "down"} ${fmtPct(topMover.p24).replace("+","").replace("-","")} in 24h · ${fmtPrice(topMover.price)}`);
          state.sent[key] = { at: now, pct: topMover.p24 };
        }
      }
      if (!lines.length) continue;
      const payload = JSON.stringify({
        title: lines[0],
        body: lines.slice(1, 4).join("\n"),
        url: "/",
        tag: "peakfolio-price-alert",
      });
      try {
        await webpush.sendNotification(sub.subscription, payload, { TTL: 3600, urgency: "high" });
        alertsSent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) dead.add(sub.key);
      }
    }

    if (dead.size) state.subscriptions = state.subscriptions.filter(s => !dead.has(s.key));
    // Prune dedupe entries older than 2 days.
    for (const [k, v] of Object.entries(state.sent)) if (now - v.at > 48 * 3600e3) delete state.sent[k];
    await saveState(state);
    return json(res, 200, { ok: true, subscriptions: state.subscriptions.length, alerts: alertsSent, checkedAt: new Date(now).toISOString() });
  } catch (e) {
    return json(res, 500, { error: e.message || String(e) });
  }
};
