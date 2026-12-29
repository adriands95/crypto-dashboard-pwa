"use strict";
/* POST with Authorization: Bearer $CRON_SECRET -> sends a test notification
   to every stored subscription. For verifying setup end to end. */
const { webpush, vapidReady, configureWebPush, loadState, json, authorized } = require("./_push");

module.exports = async (req, res) => {
  if (!authorized(req)) return json(res, 401, { error: "Unauthorized" });
  if (!vapidReady()) return json(res, 500, { error: "VAPID env vars not set" });
  try {
    const state = await loadState();
    configureWebPush();
    let sent = 0;
    const errors = [];
    for (const sub of state.subscriptions) {
      try {
        await webpush.sendNotification(sub.subscription, JSON.stringify({
          title: "Peakfolio alerts are on",
          body: "Test notification — price alerts will land here.",
          url: "/",
          tag: "peakfolio-test",
        }), { TTL: 3600, urgency: "high" });
        sent++;
      } catch (e) {
        errors.push(e.statusCode || e.message || String(e));
      }
    }
    return json(res, 200, { ok: true, subscriptions: state.subscriptions.length, sent, errors });
  } catch (e) {
    return json(res, 500, { error: e.message || String(e) });
  }
};
