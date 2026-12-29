"use strict";
/* POST   { subscription, coins: [{symbol, id}] }  -> upsert subscription
   DELETE { endpoint }                              -> remove subscription
   Coin amounts are never sent or stored — symbols/ids only. */
const crypto = require("crypto");
const { loadState, saveState, json, readBody } = require("./_push");

function cleanCoins(coins) {
  if (!Array.isArray(coins)) return [];
  const seen = new Set();
  const out = [];
  for (const c of coins.slice(0, 100)) {
    const symbol = String((c && c.symbol) || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
    const id = String((c && c.id) || "").toLowerCase();
    if (!symbol || !/^[a-z0-9][a-z0-9-]{0,60}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ symbol, id });
  }
  return out;
}

module.exports = async (req, res) => {
  try {
    const body = await readBody(req);
    const state = await loadState();

    if (req.method === "DELETE") {
      const endpoint = String(body.endpoint || "");
      state.subscriptions = state.subscriptions.filter(s => s.subscription.endpoint !== endpoint);
      await saveState(state);
      return json(res, 200, { ok: true, subscriptions: state.subscriptions.length });
    }
    if (req.method !== "POST") return json(res, 405, { error: "POST or DELETE only" });

    const sub = body.subscription;
    if (!sub || typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("https://") ||
        !sub.keys || typeof sub.keys.p256dh !== "string" || typeof sub.keys.auth !== "string") {
      return json(res, 400, { error: "Invalid push subscription" });
    }
    const coins = cleanCoins(body.coins);
    const key = crypto.createHash("sha256").update(sub.endpoint).digest("hex").slice(0, 16);
    const record = { key, subscription: sub, coins, updatedAt: new Date().toISOString() };
    const i = state.subscriptions.findIndex(s => s.key === key);
    if (i >= 0) state.subscriptions[i] = record; else state.subscriptions.push(record);
    await saveState(state);
    return json(res, 200, { ok: true, coins: coins.length, subscriptions: state.subscriptions.length });
  } catch (e) {
    return json(res, 500, { error: "Subscription storage unavailable: " + (e.message || e) });
  }
};
