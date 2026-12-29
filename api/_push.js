"use strict";
/* Shared helpers for Peakfolio web-push API routes.
   State (push subscriptions + alert dedupe) lives in ONE private Vercel Blob:
   peakfolio/push-state.json. Only coin symbols/ids are stored — never amounts. */
const { get, put } = require("@vercel/blob");
const webpush = require("web-push");

const STATE_PATH = "peakfolio/push-state.json";

function vapidReady() {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}
function configureWebPush() {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:alerts@adrian-crypto.vercel.app",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
}

async function loadState() {
  try {
    const result = await get(STATE_PATH, { access: "private", useCache: false });
    if (!result || !result.stream) return { subscriptions: [], sent: {} };
    const text = await new Response(result.stream).text();
    const parsed = JSON.parse(text);
    return {
      subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [],
      sent: parsed.sent && typeof parsed.sent === "object" ? parsed.sent : {},
    };
  } catch (e) {
    // BlobNotFoundError on first run -> empty state. Anything else is a real
    // storage problem (e.g. no Blob store connected): surface it.
    if (e && (e.name === "BlobNotFoundError" || /not found/i.test(e.message || ""))) {
      return { subscriptions: [], sent: {} };
    }
    throw e;
  }
}

async function saveState(state) {
  await put(STATE_PATH, JSON.stringify(state), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
    cacheControlMaxAge: 60,
  });
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = req.headers.authorization || "";
  return header === `Bearer ${secret}`;
}

module.exports = { webpush, vapidReady, configureWebPush, loadState, saveState, json, readBody, authorized };
