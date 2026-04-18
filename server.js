/**
 * Billing / usage (authoritative totals live in vendor consoles — not in app logs):
 * - OpenAI: https://platform.openai.com/usage
 * - ElevenLabs: https://elevenlabs.io/app/usage (optional STT if ELEVENLABS_API_KEY is set)
 * - Google Cloud TTS: POST /api/tts when GOOGLE_TTS_API_KEY is set
 * - Anthropic: POST /api/rate when ANTHROPIC_API_KEY is set (document grading)
 */
require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const compression = require("compression");
const rateLimit = require("express-rate-limit");
const path = require("path");
const crypto = require("crypto");
require("@azure/msal-node");

const MICROSOFT_REDIRECT_URI =
  process.env.NODE_ENV === "production"
    ? String(process.env.MICROSOFT_REDIRECT_URI_PROD || "").trim()
    : String(process.env.MICROSOFT_REDIRECT_URI_LOCAL || "").trim();

function getOutlookOAuthConfig() {
  return {
    clientId: String(process.env.MICROSOFT_CLIENT_ID || "").trim(),
    clientSecret: String(process.env.MICROSOFT_CLIENT_SECRET || "").trim(),
    redirectUri: MICROSOFT_REDIRECT_URI,
  };
}

function outlookStripHtml(html) {
  if (!html) return "";
  return String(html)
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function outlookCallbackWantsJson(req) {
  return String(req.query.format || "").toLowerCase() === "json";
}

function outlookFormatFromAddress(fromObj) {
  if (!fromObj || !fromObj.emailAddress) return "";
  const { name, address } = fromObj.emailAddress;
  const n = String(name || "").trim();
  const a = String(address || "").trim();
  if (n && a) return `${n} <${a}>`;
  return n || a || "";
}

function getAppOrigin(req) {
  const xfProto = String(req.get("x-forwarded-proto") || "")
    .split(",")[0]
    .trim();
  const proto = (xfProto || req.protocol || "http").replace(/:$/, "");
  const host = String(req.get("x-forwarded-host") || req.get("host") || "")
    .split(",")[0]
    .trim();
  if (!host) return "";
  return `${proto}://${host}`;
}

function outlookPopupOAuthDoneHtml(parentOrigin, accessToken) {
  const originLit = JSON.stringify(parentOrigin);
  const tokenLit = JSON.stringify(accessToken);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Outlook</title></head><body><script>
(function(){
  var origin = ${originLit};
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage({ type: "leo_outlook_token", access_token: ${tokenLit} }, origin);
    }
  } catch (e) {}
  window.close();
})();
</script><p style="font-family:sans-serif;background:#0A0A0A;color:#888;padding:1rem;font-size:14px;">Venster sluit…</p></body></html>`;
}

function outlookPopupOAuthErrorHtml(parentOrigin, errorMessage) {
  const originLit = JSON.stringify(parentOrigin);
  const errLit = JSON.stringify(String(errorMessage || "OAuth error"));
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Outlook</title></head><body><script>
(function(){
  var origin = ${originLit};
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage({ type: "leo_outlook_oauth_error", error: ${errLit} }, origin);
    }
  } catch (e) {}
  window.close();
})();
</script><p style="font-family:sans-serif;background:#0A0A0A;color:#c99;padding:1rem;font-size:14px;">${String(errorMessage || "OAuth error")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")}</p></body></html>`;
}

const app = express();
app.set("trust proxy", 1); // Render sits behind a proxy — required for accurate IP-based rate limiting

// Crash safety — prevent a single unhandled error from killing the process
process.on("uncaughtException", (err) => {
  console.error("[leo] uncaughtException:", err?.message || err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[leo] unhandledRejection:", reason?.message || reason);
});

// Graceful shutdown — finish in-flight requests before Render kills the process
process.on("SIGTERM", () => {
  console.log("[leo] SIGTERM received — shutting down gracefully");
  server.close(() => {
    console.log("[leo] Server closed");
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000); // force exit after 10s
});
const port = process.env.PORT || 3000;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1";
/* Prefer higher-quality reasoning first; fall back to smaller models only if needed. */
const OPENAI_MODEL_FALLBACKS = Array.from(
  new Set([OPENAI_MODEL, "gpt-4.1", "gpt-4o", "gpt-4.1-mini", "gpt-4o-mini"].filter(Boolean)),
);
/** Minimum quiet time after each OpenAI call finishes before the next one starts (serial queue). */
const OPENAI_MIN_GAP_MS = Math.max(0, Number(process.env.OPENAI_MIN_GAP_MS || 500));
/** Max wait for a single 429/503 backoff (ms); Retry-After can use up to this cap. */
const OPENAI_429_MAX_WAIT_MS = Math.max(15_000, Number(process.env.OPENAI_429_MAX_WAIT_MS || 300_000));
/** How many times to retry one model after 429/503 before giving up or trying fallback model. */
const OPENAI_429_MAX_ATTEMPTS = Math.max(4, Math.min(40, Number(process.env.OPENAI_429_MAX_ATTEMPTS || 18)));

let openAiQueueTail = Promise.resolve();
const ADMIN_STATS_PASSWORD = process.env.ADMIN_STATS_PASSWORD || "";
const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const bootedAtMs = Date.now();
const usageStats = {
  totalHttpRequests: 0,
  totalApiRequests: 0,
  uniqueVisitors: new Set(),
  openAiRequests: 0,
  openAiTokens: 0,
  elevenLabsRequests: 0,
  elevenLabsAudioBytes: 0,
  googleTtsRequests: 0,
  googleTtsAudioBytes: 0,
  apiRouteCounts: {
    health: 0,
    config: 0,
    transcribe: 0,
    aiEmail: 0,
    aiAnswer: 0,
    aiRefine: 0,
    aiRewriteMyWords: 0,
    aiRewriteBestChoice: 0,
    aiWhatsapp: 0,
    feedback: 0,
    feedbackFreeform: 0,
    trackPartnerLink: 0,
    adminStats: 0,
    tts: 0,
    rate: 0,
  },
};

function getSupabaseHeaders(extra = {}) {
  return {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

function hashVisitorId(ip, ua) {
  const raw = `${ip}|${ua}`;
  return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

function mapPathToRouteKey(pathname) {
  if (pathname === "/api/transcribe") return "transcribe";
  if (pathname === "/api/ai/email") return "ai_email";
  if (pathname === "/api/whatsapp") return "ai_whatsapp";
  if (pathname === "/api/ai/answer") return "ai_answer";
  if (pathname === "/api/ai/refine") return "ai_refine";
  if (pathname === "/api/ai/rewrite-my-words") return "ai_rewrite_my_words";
  if (pathname === "/api/ai/rewrite-best-choice") return "ai_rewrite_best_choice";
  if (pathname === "/api/feedback") return "feedback";
  if (pathname === "/api/feedback/freeform") return "feedback_freeform";
  if (pathname === "/api/track/partner-link") return "track_partner_link";
  if (pathname === "/api/tts") return "tts";
  if (pathname === "/api/rate") return "rate";
  return null;
}

async function logUsageHitToSupabase(routeKey, visitorId) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !routeKey || !visitorId) return;
  const base = SUPABASE_URL.replace(/\/+$/, "");
  const endpoint = `${base}/rest/v1/rpc/dikta_log_usage_hit`;
  try {
    await fetch(endpoint, {
      method: "POST",
      headers: getSupabaseHeaders(),
      body: JSON.stringify({ route_key: routeKey, visitor_id: visitorId }),
    });
  } catch {
    // ignore logging failures
  }
}

async function logAiUsageToSupabase(routeKey, deltas) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !routeKey) return;
  const base = SUPABASE_URL.replace(/\/+$/, "");
  const endpoint = `${base}/rest/v1/rpc/dikta_log_ai_usage`;
  const payload = {
    route_key: routeKey,
    openai_requests_inc: Number(deltas?.openai_requests_inc || 0),
    openai_tokens_inc: Number(deltas?.openai_tokens_inc || 0),
    elevenlabs_requests_inc: Number(deltas?.elevenlabs_requests_inc || 0),
    elevenlabs_audio_bytes_inc: Number(deltas?.elevenlabs_audio_bytes_inc || 0),
  };
  try {
    await fetch(endpoint, {
      method: "POST",
      headers: getSupabaseHeaders(),
      body: JSON.stringify(payload),
    });
  } catch {
    // ignore logging failures
  }
}

app.use(helmet());
app.use(compression());

app.use((req, _res, next) => {
  usageStats.totalHttpRequests += 1;
  if (req.path.startsWith("/api/")) {
    usageStats.totalApiRequests += 1;
  }
  // Per-endpoint counters (best-effort; only for this process uptime).
  if (req.path === "/api/health") usageStats.apiRouteCounts.health += 1;
  else if (req.path === "/api/config") usageStats.apiRouteCounts.config += 1;
  else if (req.path === "/api/transcribe") usageStats.apiRouteCounts.transcribe += 1;
  else if (req.path === "/api/ai/email") usageStats.apiRouteCounts.aiEmail += 1;
  else if (req.path === "/api/whatsapp") usageStats.apiRouteCounts.aiWhatsapp += 1;
  else if (req.path === "/api/ai/answer") usageStats.apiRouteCounts.aiAnswer += 1;
  else if (req.path === "/api/ai/refine") usageStats.apiRouteCounts.aiRefine += 1;
  else if (req.path === "/api/ai/rewrite-my-words") usageStats.apiRouteCounts.aiRewriteMyWords += 1;
  else if (req.path === "/api/ai/rewrite-best-choice") usageStats.apiRouteCounts.aiRewriteBestChoice += 1;
  else if (req.path === "/api/feedback") usageStats.apiRouteCounts.feedback += 1;
  else if (req.path === "/api/feedback/freeform") usageStats.apiRouteCounts.feedbackFreeform += 1;
  else if (req.path === "/api/track/partner-link") usageStats.apiRouteCounts.trackPartnerLink += 1;
  else if (req.path === "/api/admin/stats") usageStats.apiRouteCounts.adminStats += 1;
  else if (req.path === "/api/tts") usageStats.apiRouteCounts.tts += 1;
  else if (req.path === "/api/rate") usageStats.apiRouteCounts.rate += 1;
  const forwardedIp = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwardedIp || req.ip || "unknown";
  const ua = String(req.headers["user-agent"] || "unknown");
  usageStats.uniqueVisitors.add(`${ip}|${ua.slice(0, 120)}`);
  // Cap at 50k entries — beyond this the estimate is still meaningful but we avoid unbounded memory growth
  if (usageStats.uniqueVisitors.size > 50000) usageStats.uniqueVisitors.clear();

  const routeKey = mapPathToRouteKey(req.path);
  if (routeKey) {
    const visitorId = hashVisitorId(ip, ua);
    void logUsageHitToSupabase(routeKey, visitorId);
  }
  next();
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

// Rate limiting
const rateLimitJson = (windowMs, max) => rateLimit({
  windowMs,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: "Te veel versoeke. Probeer weer oor 'n rukkie." }),
});
const generalApiLimiter = rateLimitJson(15 * 60 * 1000, 100);
const transcribeLimiter = rateLimitJson(10 * 60 * 1000, 20);
const aiLimiter         = rateLimitJson(10 * 60 * 1000, 120);
const feedbackLimiter   = rateLimitJson(60 * 60 * 1000, 5);
const ttsLimiter        = rateLimitJson(10 * 60 * 1000, 20);
app.use("/api/", generalApiLimiter);
app.use("/api/transcribe", transcribeLimiter);
app.use("/api/ai/", aiLimiter);
app.use("/api/feedback", feedbackLimiter);
app.use("/api/tts", ttsLimiter);


const publicDir = path.join(__dirname, "public");

/** Avoid stale app.js / SW trapping users on broken cached dictation bundles. */
app.use((req, res, next) => {
  const p = req.path;
  if (p === "/app.js" || p === "/api.js" || p === "/sw.js" || p === "/" || p === "/index.html") {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
  }
  next();
});

function sendTestHarnessNoCache(_req, res) {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.sendFile(path.join(publicDir, "test-rewrite.html"));
}

function sendWhatsappHarnessNoCache(_req, res) {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.sendFile(path.join(publicDir, "whatsapp-test-harness.html"));
}

app.get("/test-rewrite.html", sendTestHarnessNoCache);
app.get("/public/test-rewrite.html", sendTestHarnessNoCache);
app.get("/whatsapp-test-harness.html", sendWhatsappHarnessNoCache);
app.get("/public/whatsapp-test-harness.html", sendWhatsappHarnessNoCache);

app.get("/test-whatsapp.html", (_req, res) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.sendFile(path.join(publicDir, "test-whatsapp.html"));
});

// /public/foo → public/foo (legacy/bookmark URLs). Root static alone maps /public/foo to public/public/foo (missing).
app.use("/public", express.static(publicDir));
app.use(express.static(publicDir));
app.use(express.json({ limit: "2mb" }));
app.use("/api/transcribe", express.raw({ type: "*/*", limit: "20mb" }));
app.use("/api/transcribe-compare", transcribeLimiter);
app.use("/api/transcribe-compare", express.raw({ type: "*/*", limit: "20mb" }));

app.get("/api/health", (_req, res) => {
  const el = Boolean(process.env.ELEVENLABS_API_KEY);
  const googleTts = Boolean(process.env.GOOGLE_TTS_API_KEY);
  res.json({
    ok: true,
    elevenlabsConfigured: el,
    googleTtsAvailable: googleTts,
    ttsAvailable: googleTts,
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
  });
});

/** Public client config (no secrets). GA4 Measurement ID from env — set GA_MEASUREMENT_ID on Render. */
app.get("/api/config", (_req, res) => {
  const gaMeasurementId = process.env.GA_MEASUREMENT_ID || null;
  res.json({
    gaMeasurementId: gaMeasurementId && /^G-[A-Z0-9]+$/i.test(gaMeasurementId) ? gaMeasurementId : null,
  });
});

app.get("/api/outlook/auth", (req, res) => {
  const { clientId, redirectUri } = getOutlookOAuthConfig();
  if (!clientId || !redirectUri) {
    return res.status(503).json({ error: "Outlook is not configured (missing client id or redirect URI)." });
  }
  const authUrl = new URL("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", "Mail.Read offline_access");
  authUrl.searchParams.set("response_mode", "query");
  if (String(req.query.popup || "") === "1") {
    authUrl.searchParams.set("state", "popup");
  }
  res.redirect(302, authUrl.toString());
});

app.get("/api/outlook/callback", async (req, res) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  const oauthErr = req.query.error ? String(req.query.error) : "";
  const oauthDesc = req.query.error_description ? String(req.query.error_description) : "";
  const code = req.query.code ? String(req.query.code) : "";
  const { clientId, clientSecret, redirectUri } = getOutlookOAuthConfig();
  const isPopupFlow = String(req.query.state || "") === "popup";
  const parentOrigin = getAppOrigin(req);

  const fail = (status, message) => {
    if (outlookCallbackWantsJson(req)) {
      return res.status(status).json({ error: message });
    }
    if (isPopupFlow && parentOrigin) {
      return res
        .status(status)
        .type("html")
        .send(outlookPopupOAuthErrorHtml(parentOrigin, String(message || "OAuth error")));
    }
    if (isPopupFlow && !parentOrigin) {
      const safe = String(message || "OAuth error").replace(/</g, "&lt;");
      return res.status(status).type("html")
        .send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Outlook</title></head><body style="background:#0A0A0A;color:#ccc;font-family:sans-serif;padding:1.5rem;"><p>${safe}</p><p><button type="button" onclick="window.close()">Sluit venster</button></p></body></html>`);
    }
    const safe = String(message || "OAuth error").replace(/</g, "&lt;");
    return res.status(status).type("html").send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Outlook</title></head><body style="background:#0A0A0A;color:#ccc;font-family:sans-serif;padding:1.5rem;"><p>${safe}</p></body></html>`);
  };

  if (oauthErr) {
    return fail(400, oauthDesc || oauthErr);
  }
  if (!code) {
    return fail(400, "Missing authorization code.");
  }
  if (!clientId || !clientSecret || !redirectUri) {
    return fail(503, "Outlook is not configured on the server.");
  }

  const tokenUrl = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });

  let tokenJson;
  try {
    const tokenRes = await fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok) {
      const msg =
        tokenJson.error_description ||
        tokenJson.error ||
        `Token request failed (${tokenRes.status})`;
      return fail(400, String(msg));
    }
  } catch (_e) {
    return fail(502, "Token request failed.");
  }

  const accessToken = tokenJson.access_token ? String(tokenJson.access_token) : "";
  if (!accessToken) {
    return fail(400, "No access token in response.");
  }

  if (outlookCallbackWantsJson(req)) {
    return res.json({ access_token: accessToken });
  }

  if (isPopupFlow && parentOrigin) {
    return res.type("html").send(outlookPopupOAuthDoneHtml(parentOrigin, accessToken));
  }
  if (isPopupFlow && !parentOrigin) {
    return res.type("html").send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Outlook</title></head><body style="background:#0A0A0A;color:#ccc;padding:1.5rem;font-family:sans-serif"><p>Aanmeld het geslaag, maar die bediener kon nie die app-URL bepaal nie. Sluit hierdie venster en kontroleer dat <code>X-Forwarded-Host</code> / <code>Host</code> korrek is.</p><p><button type="button" onclick="window.close()">Sluit</button></p></body></html>`);
  }

  const tokenLiteral = JSON.stringify(accessToken);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Outlook</title></head><body><script>
(function(){
  try { localStorage.setItem("outlook_token", ${tokenLiteral}); } catch (e) {}
  window.location.replace("/?outlook=1");
})();
</script><p style="font-family:sans-serif">Gaan terug na Leo…</p></body></html>`;
  return res.type("html").send(html);
});

app.get("/api/outlook/messages", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const token = req.query.token ? String(req.query.token) : "";
  if (!token) {
    return res.status(401).json({ error: "Missing token." });
  }
  const graphUrl = new URL("https://graph.microsoft.com/v1.0/me/messages");
  graphUrl.searchParams.set("$top", "20");
  graphUrl.searchParams.set("$select", "subject,from,receivedDateTime,body");
  graphUrl.searchParams.set("$orderby", "receivedDateTime desc");

  let data;
  try {
    const gRes = await fetch(graphUrl.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    });
    data = await gRes.json().catch(() => ({}));
    if (!gRes.ok) {
      const msg = data.error?.message || data.error?.code || `Graph request failed (${gRes.status})`;
      return res.status(gRes.status >= 400 && gRes.status < 600 ? gRes.status : 502).json({ error: String(msg) });
    }
  } catch (_e) {
    return res.status(502).json({ error: "Graph request failed." });
  }

  const value = Array.isArray(data.value) ? data.value : [];
  const mapped = value.map((m) => {
    const bodyContent = m.body && typeof m.body.content === "string" ? m.body.content : "";
    return {
      id: m.id != null ? String(m.id) : "",
      subject: m.subject != null ? String(m.subject) : "",
      from: outlookFormatFromAddress(m.from),
      date: m.receivedDateTime != null ? String(m.receivedDateTime) : "",
      body: outlookStripHtml(bodyContent),
    };
  });
  res.json(mapped);
});

app.post("/api/track/partner-link", (req, res) => {
  res.status(204).end();
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return;
  }
  const slugRaw = String(req.body?.slug || "footer_logo").trim().slice(0, 64) || "footer_logo";
  const payload = {
    slug: slugRaw,
    user_agent: req.header("user-agent") ? String(req.header("user-agent")).slice(0, 500) : null,
  };
  const endpoint = `${SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/partner_link_clicks`;
  void fetch(endpoint, {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(payload),
  }).catch(() => {});
});

app.get("/api/admin/stats", async (req, res) => {
  const suppliedPassword = String(req.headers["x-admin-password"] || "");
  if (!suppliedPassword || suppliedPassword !== ADMIN_STATS_PASSWORD) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const uptimeMinutes = Math.max(1, Math.floor((Date.now() - bootedAtMs) / 60000));
  const feedback = await loadSupabaseFeedbackAnalytics();
  const partnerFooterClicks = await loadPartnerFooterClickCount();
  const historical = await loadSupabaseUsageAnalytics();
  return res.json({
    uptimeMinutes,
    // Session (process-uptime) stats kept for debugging.
    session: {
      uniqueUsersEstimate: usageStats.uniqueVisitors.size,
      totalHttpRequests: usageStats.totalHttpRequests,
      totalApiRequests: usageStats.totalApiRequests,
      openAiRequests: usageStats.openAiRequests,
      openAiTotalTokens: usageStats.openAiTokens,
      elevenLabsRequests: usageStats.elevenLabsRequests,
      elevenLabsAudioMb: Number((usageStats.elevenLabsAudioBytes / (1024 * 1024)).toFixed(2)),
      googleTtsRequests: usageStats.googleTtsRequests,
      googleTtsAudioMb: Number((usageStats.googleTtsAudioBytes / (1024 * 1024)).toFixed(2)),
      apiRouteCounts: usageStats.apiRouteCounts,
    },
    historical,
    feedback,
    partnerFooterClicks,
  });
});

app.post("/api/feedback", async (req, res) => {
  try {
    const { ratingChoice = null, problemChoice = null, notes = "" } = req.body || {};
    const hasSelection = Boolean(String(ratingChoice || "").trim() || String(problemChoice || "").trim());
    if (!hasSelection) {
      return res.status(400).json({ error: "Missing feedback selection." });
    }
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      return res.status(500).json({ error: "Supabase is not configured." });
    }

    const endpoint = `${SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/feedback_entries`;
    const payload = {
      rating_choice: ratingChoice || null,
      problem_choice: problemChoice || null,
      notes: String(notes || "").trim() || null,
      locale: req.header("accept-language") || null,
      user_agent: req.header("user-agent") || null,
      client_ts: new Date().toISOString(),
    };

    const insertResponse = await fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(payload),
    });
    if (!insertResponse.ok) {
      const raw = await insertResponse.text();
      return res.status(500).json({ error: `Supabase insert failed: ${raw}` });
    }
    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Feedback save failed." });
  }
});

function getFreeformFeedbackFormatPrompt(language) {
  if (language === "af") {
    return [
      "Jy kry rou gebruiker-terugvoer oor die Leo web-toepassing.",
      "Herskryf dit vir 'n ontwikkelaar-inboks: duidelik, bondig, vriendelike leesbare vorm; gebruik kort paragrawe waar dit help.",
      "Behou presies dieselfde betekenis en feite; moenie uitbrei, raai of nuwe menings byvoeg nie.",
      "Behou die taal van die inset (gewoonlik Afrikaans).",
      "Geen markdown, geen kodeblokke, geen opskrifte — net plat teks.",
      "Lewer slegs die geformatteerde teks terug, sonder voorwoord of naloop.",
    ].join(" ");
  }
  return [
    "You receive raw user feedback about the Leo web app.",
    "Rewrite it for a developer inbox: clear, concise, readable; short paragraphs where helpful.",
    "Preserve meaning and facts exactly; do not expand, guess, or add opinions.",
    "Keep the language of the input.",
    "No markdown, no code blocks, no headings — plain text only.",
    "Return only the formatted text, no preamble or closing.",
  ].join(" ");
}

app.post("/api/feedback/freeform", async (req, res) => {
  try {
    const raw = String(req.body?.text ?? "").trim();
    const language = req.body?.language === "en" ? "en" : "af";
    if (!raw) {
      return res.status(400).json({ error: "Empty feedback." });
    }
    if (raw.length > 12000) {
      return res.status(400).json({ error: "Feedback too long." });
    }
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      return res.status(500).json({ error: "Supabase is not configured." });
    }

    let bodyFormatted = null;
    if (process.env.OPENAI_API_KEY) {
      try {
        const systemPrompt = getFreeformFeedbackFormatPrompt(language);
        const userPrompt = `User feedback:\n${raw}`;
        const formatted = await runOpenAi(systemPrompt, userPrompt);
        if (formatted && String(formatted).trim()) {
          bodyFormatted = String(formatted).trim();
        }
      } catch (err) {
        console.log(
          JSON.stringify({
            leo: "freeform_format_failed",
            message: String(err?.message || err),
          }),
        );
      }
    }

    const endpoint = `${SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/feedback_freeform`;
    const payload = {
      body_raw: raw,
      body_formatted: bodyFormatted,
      locale: req.header("accept-language") || null,
      user_agent: req.header("user-agent") || null,
      client_ts: new Date().toISOString(),
    };

    const insertResponse = await fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(payload),
    });
    if (!insertResponse.ok) {
      const rawErr = await insertResponse.text();
      return res.status(500).json({ error: `Supabase insert failed: ${rawErr}` });
    }
    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Feedback save failed." });
  }
});

app.post("/api/transcribe", async (req, res) => {
  try {
    const audioBuffer = req.body;
    const mimeType = req.header("content-type") || "audio/webm";

    if (!audioBuffer || !audioBuffer.length) {
      return res.status(400).json({ error: "No audio body received." });
    }

    if (audioBuffer.length < 100) {
      return res.status(400).json({ error: "Opname te kort of te stil." });
    }

    const langHint = String(req.header("x-leo-lang") || req.header("x-dikta-lang") || "af").toLowerCase();
    const whisperLang = langHint === "en" ? "en" : "af";
    const googleLangCode = whisperLang === "en" ? "en-ZA" : "af-ZA";
    let text;
    let sttEngine;
    if (process.env.ELEVENLABS_API_KEY) {
      // Primary: ElevenLabs Scribe v2 — best Afrikaans accuracy.
      // On transient upstream failures (503/5xx/429/timeout), fail over to secondary STT.
      try {
        text = await transcribeElevenLabsV2(audioBuffer, mimeType, whisperLang);
        usageStats.elevenLabsRequests += 1;
        void logAiUsageToSupabase("transcribe", {
          elevenlabs_requests_inc: 1,
          elevenlabs_audio_bytes_inc: audioBuffer.length,
        });
        sttEngine = "elevenlabs_scribe_v2";
      } catch (primaryErr) {
        const reason = String(primaryErr?.message || "");
        const canFallback =
          /\b(429|500|502|503|504)\b/.test(reason) ||
          /timed out|timeout|network|fetch failed|service unavailable/i.test(reason);
        if (!canFallback) {
          throw primaryErr;
        }
        console.warn(
          JSON.stringify({
            leo: "stt_primary_failed_fallback",
            primary: "elevenlabs_scribe_v2",
            reason: reason.slice(0, 280),
          }),
        );
        if (process.env.GOOGLE_STT_API_KEY) {
          text = await transcribeGoogleSTT(audioBuffer, mimeType, googleLangCode);
          sttEngine = "google_stt_fallback";
        } else {
          text = await transcribeOpenAiWhisper(audioBuffer, mimeType, whisperLang);
          usageStats.openAiRequests += 1;
          void logAiUsageToSupabase("transcribe", {
            openai_requests_inc: 1,
            openai_tokens_inc: 0,
          });
          sttEngine = "openai_whisper_stt_fallback";
        }
      }
    } else if (process.env.GOOGLE_STT_API_KEY) {
      text = await transcribeGoogleSTT(audioBuffer, mimeType, googleLangCode);
      sttEngine = "google_stt";
    } else {
      text = await transcribeOpenAiWhisper(audioBuffer, mimeType, whisperLang);
      usageStats.openAiRequests += 1;
      void logAiUsageToSupabase("transcribe", {
        openai_requests_inc: 1,
        openai_tokens_inc: 0,
      });
      sttEngine = "openai_whisper_stt";
    }
    console.log(
      JSON.stringify({
        leo: sttEngine,
        audioBytes: audioBuffer.length,
        mimeType,
      }),
    );
    const sanitized = sanitizeTranscriptionText(text);
    const normalized = await normalizeSpokenNumbers(sanitized, whisperLang);
    return res.json({ text: normalized });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Transcription failed." });
  }
});

// STT comparison endpoint
app.post("/api/transcribe-compare", async (req, res) => {
  const audioBuffer = req.body;
  const mimeType = req.header("content-type") || "audio/webm";
  if (!audioBuffer || !audioBuffer.length) {
    return res.status(400).json({ error: "No audio received." });
  }
  const langHint = String(req.header("x-leo-lang") || req.header("x-dikta-lang") || "af").toLowerCase();
  const googleLang = langHint === "en" ? "en-ZA" : "af-ZA";
  const elLang = langHint === "en" ? "en" : "af";

  const [googleResult, scribeResult] = await Promise.allSettled([
    (async () => {
      if (!process.env.GOOGLE_STT_API_KEY) return { text: "GOOGLE_STT_API_KEY not set", ms: 0 };
      const t0 = Date.now();
      const text = await transcribeGoogleSTT(audioBuffer, mimeType, googleLang);
      return { text: sanitizeTranscriptionText(text), ms: Date.now() - t0 };
    })(),
    (async () => {
      if (!process.env.ELEVENLABS_API_KEY) return { text: "ELEVENLABS_API_KEY not set", ms: 0 };
      const t0 = Date.now();
      const key = process.env.ELEVENLABS_API_KEY;
      const form = new FormData();
      const blob = new Blob([audioBuffer], { type: mimeType });
      form.append("file", blob, whisperFilenameForMime(mimeType));
      form.append("model_id", "scribe_v2");
      form.append("language_code", elLang === "en" ? "eng" : "afr");
      form.append("tag_audio_events", "false");
      const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
        method: "POST",
        headers: { "xi-api-key": key },
        body: form,
      });
      if (!r.ok) {
        const raw = await r.text();
        throw new Error(`ElevenLabs v2: ${r.status} ${raw.slice(0, 200)}`);
      }
      const data = await r.json();
      return { text: sanitizeTranscriptionText(data?.text || ""), ms: Date.now() - t0 };
    })(),
  ]);

  return res.json({
    google: googleResult.status === "fulfilled" ? googleResult.value : { text: `Error: ${googleResult.reason?.message}`, ms: 0 },
    scribeV2: scribeResult.status === "fulfilled" ? scribeResult.value : { text: `Error: ${scribeResult.reason?.message}`, ms: 0 },
    audioBytes: audioBuffer.length,
    mimeType,
  });
});

app.get("/test-stt.html", (_req, res) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.sendFile(path.join(publicDir, "test-stt.html"));
});

function sanitizeTranscriptionText(input) {
  let text = String(input || "");
  // Remove bracketed non-speech annotations like "(pause 5 sec)" / "(paus ... 5 sek)".
  text = text.replace(/[\(\[\{]([^\)\]\}]*)[\)\]\}]/g, (full, inner) => {
    const i = String(inner || "");
    if (/\b(pause|paus|stilte|silence|sek|sekonde|sekondes|sec|second|seconds)\b/i.test(i)) {
      return " ";
    }
    return full;
  });
  // Remove inline pause phrases that may come through without brackets.
  text = text.replace(
    /\b(?:pause|paus|stilte|silence)\b(?:[\s:,\-]*(?:van|vir|for|of|about|ongeveer|seke|sek|sekonde|sekondes|sec|second|seconds|\d+)){0,8}/gi,
    " ",
  );
  return text.replace(/\s+/g, " ").trim();
}

async function normalizeSpokenNumbers(text, language) {
  if (!process.env.OPENAI_API_KEY) return text;
  const original = String(text || "");
  // Avoid truncation risk on long transcripts from model output limits.
  if (original.length > 1200) {
    return original;
  }
  const lang = language === "en" ? "English" : "Afrikaans";
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        max_tokens: 500,
        temperature: 0,
        messages: [
          {
            role: "system",
            content: `You are a text formatter for ${lang} transcriptions. Your only job is to convert spoken numbers into their correct numeric form. Rules:
- Phone numbers (7+ individually spoken digits): combine into a single number e.g. "zero seven two one two three four five six seven" → "0721234567"
- ID numbers (13 individually spoken digits): combine into a single number
- Rand amounts: convert to numeric e.g. "tweehonderd en vyftig rand en ses en vyftig sent" → "R250.56" or "two hundred and fifty rand" → "R250"
- Percentages: convert e.g. "vyftig persent" → "50%"
- Simple counts and ages: convert e.g. "hy is dertig jaar oud" → "hy is 30 jaar oud"
- Do NOT change anything else — keep all other words exactly as they are
- Return ONLY the corrected text, nothing else`,
          },
          {
            role: "user",
            content: text,
          },
        ],
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!response.ok) return text;
    const data = await response.json();
    const normalized = String(data?.choices?.[0]?.message?.content?.trim() || "");
    if (!normalized) return original;
    // Safety valve: if model returns suspiciously short text, keep full original transcript.
    if (normalized.length < Math.max(80, Math.floor(original.length * 0.6))) {
      return original;
    }
    return normalized;
  } catch {
    return original;
  }
}

/** Google does not ship en-ZA Neural2 voices; env often wrongly sets en-ZA-Neural2-A. */
function resolveGoogleTtsVoiceName(languageCode) {
  const strip = (s) => String(s || "").trim().replace(/^['"]+|['"]+$/g, "");
  if (languageCode === "en-ZA") {
    const raw = strip(process.env.GOOGLE_TTS_VOICE_EN) || "en-ZA-Wavenet-A";
    if (/neural2/i.test(raw)) {
      console.warn(
        JSON.stringify({
          leo: "google_tts_voice_en_invalid",
          requested: raw,
          using: "en-ZA-Wavenet-A",
          hint: "Remove GOOGLE_TTS_VOICE_EN or set en-ZA-Wavenet-A / en-ZA-Standard-A",
        }),
      );
      return "en-ZA-Wavenet-A";
    }
    return raw;
  }
  const af = strip(process.env.GOOGLE_TTS_VOICE_AF) || "af-ZA-Wavenet-A";
  return af;
}

async function googleTTS(text, languageCode = "af-ZA") {
  const key = process.env.GOOGLE_TTS_API_KEY;
  if (!key) throw new Error("Missing GOOGLE_TTS_API_KEY");

  const voiceName = resolveGoogleTtsVoiceName(languageCode);

  const body = {
    input: { text },
    voice: {
      languageCode: languageCode === "en-ZA" ? "en-ZA" : "af-ZA",
      name: voiceName,
    },
    audioConfig: {
      audioEncoding: "MP3",
      speakingRate: 1.0,
      pitch: 0.0,
    },
  };

  try {
    const ttsController = new AbortController();
    const ttsTimeout = setTimeout(() => ttsController.abort(), 15000);
    let response;
    try {
      response = await fetch(
        `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: ttsController.signal,
        },
      );
    } finally {
      clearTimeout(ttsTimeout);
    }
    const raw = await response.text();
    if (!response.ok) {
      console.error("Google TTS API error:", response.status, raw);
      const maxLen = 4000;
      const detail = raw.length > maxLen ? `${raw.slice(0, maxLen)}…` : raw;
      throw new Error(`Google TTS HTTP ${response.status}: ${detail}`);
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch (parseErr) {
      console.error("Google TTS response not JSON:", raw.slice(0, 800));
      throw new Error(`Google TTS: success body was not JSON (${response.status})`);
    }
    return data.audioContent;
  } catch (err) {
    if (err.name === "AbortError") throw new Error("Google TTS: timed out after 15s");
    console.error("TTS error:", err.message);
    throw err;
  }
}

app.post("/api/tts", async (req, res) => {
  try {
    if (!process.env.GOOGLE_TTS_API_KEY) {
      return res.status(503).json({ error: "TTS not configured." });
    }
    const text = String(req.body?.text || "").trim();
    if (!text) {
      return res.status(400).json({ error: "Missing text." });
    }
    const maxChars = 8000;
    if (text.length > maxChars) {
      return res.status(400).json({ error: `Text too long (max ${maxChars} characters).` });
    }
    /* Body language: "af" → af-ZA; "en" → en-ZA (voice from resolveGoogleTtsVoiceName). */
    const langRaw = String(req.body?.language ?? "af")
      .trim()
      .toLowerCase();
    const languageCode = langRaw === "en" ? "en-ZA" : "af-ZA";
    const audioB64 = await googleTTS(text.slice(0, maxChars), languageCode);
    if (!audioB64 || typeof audioB64 !== "string") {
      return res.status(500).json({ error: "Google TTS: empty audioContent" });
    }
    const buf = Buffer.from(audioB64, "base64");
    usageStats.googleTtsRequests += 1;
    usageStats.googleTtsAudioBytes += buf.length;
    void logAiUsageToSupabase("tts", {
      elevenlabs_requests_inc: 0,
      elevenlabs_audio_bytes_inc: buf.length,
    });
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-store");
    return res.send(buf);
  } catch (err) {
    console.error("TTS error:", err.message);
    return res.status(500).json({ error: err.message || "TTS failed." });
  }
});

function preprocessWhatsappInput(text) {
  let t = text.trim();

  // 1. "vra vir X of sy/hy ..." → direct question to X
  const vraOfMatch = t.match(
    /^vra\s+vir\s+(\w+)\s+of\s+(.+)/i
  );
  if (vraOfMatch) {
    const name = vraOfMatch[1];
    let q = vraOfMatch[2]
      .replace(/\bhy\b/gi, 'jy')
      .replace(/\bsy\b/gi, 'jy')
      .replace(/\bhom\b/gi, 'jou')
      .replace(/\bhaar\b/gi, 'jou');
    if (!q.endsWith('?')) q += '?';
    q = q.charAt(0).toUpperCase() + q.slice(1);
    const generic = /^(hom|haar|die)$/i;
    if (!generic.test(name)) return name + ', is jy ' + q.replace(/^is\s+jy\s+/i, '');
    return q;
  }

  // 2. "vra vir X wanneer/waar/wat/hoe/of ..." → direct question
  const vraWMatch = t.match(
    /^vra\s+vir\s+(\w+)\s+(wanneer|waar|wat|hoe|of)\s+(.+)/i
  );
  if (vraWMatch) {
    let q = vraWMatch[2] + ' ' + vraWMatch[3]
      .replace(/\bhy\b/gi, 'jy')
      .replace(/\bsy\b/gi, 'jy')
      .replace(/\bhom\b/gi, 'jou')
      .replace(/\bhaar\b/gi, 'jou');
    if (!q.endsWith('?')) q += '?';
    return q.charAt(0).toUpperCase() + q.slice(1);
  }

  // 3. "vra of hy/sy ..." → direct question, no name
  const vraOfNoName = t.match(/^vra\s+of\s+(.+)/i);
  if (vraOfNoName) {
    let q = vraOfNoName[1]
      .replace(/\bhy\b/gi, 'jy')
      .replace(/\bsy\b/gi, 'jy')
      .replace(/\bhom\b/gi, 'jou')
      .replace(/\bhaar\b/gi, 'jou');
    if (!q.endsWith('?')) q += '?';
    return q.charAt(0).toUpperCase() + q.slice(1);
  }

  // 4. Extract named recipient from meta-instruction
  let recipient = null;
  const recipientMatch = t.match(
    /^(?:stuur\s+(?:asseblief\s+)?vir|sê\s+(?:asseblief\s+)?vir|vertel\s+vir|los\s+['']n\s+boodskap\s+vir|laat\s+weet)\s+([A-ZÁÉÍÓÚ]\w+|ma|pa|almal)\b/i
  );
  if (recipientMatch) {
    recipient = recipientMatch[1];
  }

  // 5. Strip meta-instruction prefixes
  // Also strip "om [pronoun] te laat weet dat" bridge phrases
  t = t.replace(
    /^(?:stuur\s+(?:asseblief\s+)?vir\s+\w+\s+['']n\s+[\w-]+(?:\s+boodskap)?|sê\s+(?:asseblief\s+)?vir\s+\w+|stuur\s+['']n\s+(?:vinnige\s+)?(?:boodskap|berig|WhatsApp[\w-]*)|skryf\s+['']n\s+boodskap\s+en\s+sê|los\s+['']n\s+boodskap\s+vir\s+\w+|laat\s+weet\s+\w+|laat\s+\w+\s+weet|vertel\s+(?:vir\s+)?\w+|sê\s+net|sê\s+vir\s+\w+)\s*/i,
    ''
  );
  // Strip bridge phrase: "om hom/haar/jou te laat weet dat/om" at start of remaining text
  t = t.replace(/^om\s+(?:hom|haar|jou|hulle|hul)\s+te\s+laat\s+weet\s+(?:dat\s+|om\s+)?/i, '');

  // 6. Convert hy/sy/hom/haar → jy/jou
  t = t
    .replace(/\bhy\b/gi, 'jy')
    .replace(/\bsy\b(?!\s+naam|\s+adres)/gi, 'jy')
    .replace(/\bhom\b/gi, 'jou')
    .replace(/\bhaar\b/gi, 'jou');

  // 7. Time conversion
  t = t
    .replace(/\bdrie\s*uur\b/gi, '15:00')
    .replace(/\btwaalfuur\b|\btwaalf\s+uur\b/gi, '12:00')
    .replace(/\bhalfnege\b/gi, '08:30')
    .replace(/\bhalftien\b/gi, '09:30')
    .replace(/\bnegeuur\b|\bnege\s+uur\b/gi, '09:00')
    .replace(/\bagtuur\b|\bagt\s+uur\b/gi, '08:00');

  // 8. Moenie fix
  t = t.replace(/\bmoet\s+nie\b/gi, 'Moenie');

  // 9. Prepend named recipient
  const generic = /^(hom|haar|hulle|almal|die\s+\w+|my\s+\w+)$/i;
  if (recipient && !generic.test(recipient)) {
    const cap = recipient.charAt(0).toUpperCase() + recipient.slice(1);
    t = cap + ', ' + t.charAt(0).toLowerCase() + t.slice(1);
  }

  // 10. Capitalise first letter
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Strip standalone Hey/Hi only from the WhatsApp message body, not from To:/Aan: headers. */
function stripWhatsappStandaloneGreeting(result) {
  let r = String(result || "")
    .replace(/[\u200B-\u200D\uFEFF\u2060\u00A0\uFFFD]/g, "")
    .trim();
  const m = r.match(/(^|\n)(Message|Boodskap):\s*/i);
  if (m && m.index != null) {
    const cut = m.index + m[0].length;
    const prefix = r.slice(0, cut);
    let body = r.slice(cut);
    body = body.replace(/^(Hey|Hallo|Hi|Howzit|Heyi|Hé)[^a-zA-Z]*/i, "");
    body = body.trim();
    if (body) body = body.charAt(0).toUpperCase() + body.slice(1);
    r = prefix + body;
    return r.charAt(0).toUpperCase() + r.slice(1);
  }
  r = r.replace(/^(Hey|Hallo|Hi|Howzit|Heyi|Hé)[^a-zA-Z]*/i, "").trim();
  if (!r) return r;
  return r.charAt(0).toUpperCase() + r.slice(1);
}

async function openAiWhatsappFromNotes(text, language, routeKeyForStats) {
  const systemPrompt = getEmailSystemPrompt(language, "whatsapp");
  const userPrompt = `Raw notes/input:\n${preprocessWhatsappInput(text)}`;
  let result = await runOpenAi(systemPrompt, userPrompt, routeKeyForStats);
  if (result == null) return result;
  return stripWhatsappStandaloneGreeting(result);
}

app.post("/api/ai/email", async (req, res) => {
  try {
    const { text, language = "af", type = "email" } = req.body || {};
    const normalizedLanguage = normalizeAppLanguage(language);
    if (!text) {
      return res.status(400).json({ error: "Missing text." });
    }
    let responseText;
    if (type === "whatsapp") {
      responseText = await openAiWhatsappFromNotes(text, normalizedLanguage, "ai_email");
    } else {
      const systemPrompt = getEmailSystemPrompt(normalizedLanguage, type);
      const userPrompt = `Raw notes/input:\n${text}`;
      responseText = await runOpenAi(systemPrompt, userPrompt, "ai_email");
    }
    responseText = await enforceOutputLanguage(responseText, normalizedLanguage, "ai_email");
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Email generation failed." });
  }
});

/** Test harness; same model path as POST /api/ai/email with type "whatsapp" */
app.post("/api/whatsapp", async (req, res) => {
  try {
    const { text, language = "af" } = req.body || {};
    const normalizedLanguage = normalizeAppLanguage(language);
    if (!text) {
      return res.status(400).json({ error: "Missing text." });
    }
    const responseText = await openAiWhatsappFromNotes(text, normalizedLanguage, "ai_whatsapp");
    return res.json({ text: responseText, result: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "WhatsApp generation failed." });
  }
});

app.post("/api/ai/answer", async (req, res) => {
  try {
    const { contextText, questionText, language = "af" } = req.body || {};
    const normalizedLanguage = normalizeAppLanguage(language);
    const context = String(contextText || "").trim();
    const question = String(questionText || "").trim();
    if (!question) {
      return res.status(400).json({ error: "Missing question." });
    }
    const systemPrompt = context
      ? getAnswerSystemPrompt(normalizedLanguage)
      : getDirectQuestionSystemPrompt(normalizedLanguage);
    const userPrompt = context
      ? `Context:\n<<<CONTEXT>>>\n${context}\n<<<END_CONTEXT>>>\n\nQuestion:\n<<<QUESTION>>>\n${question}\n<<<END_QUESTION>>>`
      : `Question:\n<<<QUESTION>>>\n${question}\n<<<END_QUESTION>>>`;
    const responseText = await runOpenAi(systemPrompt, userPrompt, "ai_answer");
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Answer generation failed." });
  }
});

app.post("/api/ai/refine", async (req, res) => {
  try {
    const { answerText, language = "af" } = req.body || {};
    const normalizedLanguage = normalizeAppLanguage(language);
    if (!answerText) {
      return res.status(400).json({ error: "Missing answer text." });
    }
    const systemPrompt = getRefineSystemPrompt(normalizedLanguage);
    const userPrompt = `Text to refine:\n${answerText}`;
    const responseText = await runOpenAi(systemPrompt, userPrompt, "ai_refine");
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Refine failed." });
  }
});

app.post("/api/ai/refine-with-instructions", async (req, res) => {
  try {
    const { currentText, instructions, format = "unknown", language = "af" } = req.body || {};
    const normalizedLanguage = normalizeAppLanguage(language);
    if (!currentText) {
      return res.status(400).json({ error: "Missing currentText." });
    }
    if (!instructions) {
      return res.status(400).json({ error: "Missing instructions." });
    }
    const langRule = getResponseLanguageInstruction(normalizedLanguage);
    const systemPrompt = normalizedLanguage === "af"
      ? [
          "Jy is 'n teks-verfyningsassistent.",
          langRule,
          "Jy ontvang 'n bestaande teks en spesifieke instruksies van die gebruiker om dit te verfyn.",
          "Pas die instruksies presies toe op die teks.",
          "Behou die oorspronklike formaat en toon tensy die instruksies anders sê.",
          "Moenie feite byvoeg of verwyder wat nie in die instruksies genoem word nie.",
          "Gee slegs die verfynde teks terug — geen verduideliking, geen voorwoord.",
        ].join(" ")
      : [
          "You are a text refinement assistant.",
          langRule,
          "You receive an existing text and specific instructions from the user to refine it.",
          "Apply the instructions exactly to the text.",
          "Preserve the original format and tone unless the instructions say otherwise.",
          "Do not add or remove facts not mentioned in the instructions.",
          "Return only the refined text — no explanation, no preamble.",
        ].join(" ");
    const userPrompt = [
      `Format: ${format}`,
      `\nCurrent text:\n${currentText}`,
      `\nUser instructions:\n${instructions}`,
    ].join("");
    const responseText = await runOpenAi(systemPrompt, userPrompt, "ai_refine");
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Refine with instructions failed." });
  }
});

app.post("/api/ai/rewrite-my-words", async (req, res) => {
  try {
    const { text, language = "af" } = req.body || {};
    const normalizedLanguage = normalizeAppLanguage(language);
    if (!text) {
      return res.status(400).json({ error: "Missing text." });
    }
    const systemPrompt = getRewriteMyWordsPrompt(normalizedLanguage);
    const userPrompt = `Received text:\n${text}`;
    const responseText = await runOpenAi(systemPrompt, userPrompt, "ai_rewrite_my_words");
    return res.json({ text: responseText });
  } catch (error) {
    const msg = error.message || "Rewrite failed.";
    if (/\b429\b|rate limit|Too Many Requests/i.test(msg)) {
      return res.status(429).json({ error: msg });
    }
    return res.status(500).json({ error: msg });
  }
});

app.post("/api/ai/rewrite-best-choice", async (req, res) => {
  try {
    const { text, language = "af", inputLanguage, outputLanguage } = req.body || {};
    const inLang = normalizeAppLanguage(inputLanguage || language);
    const outLang = normalizeAppLanguage(outputLanguage || language);
    if (!text) {
      return res.status(400).json({ error: "Missing text." });
    }
    const modeHint = isComposeCommand(text) ? "COMPOSE" : "REWRITE";
    const styleHint = detectRewriteStyle(text);
    const systemPrompt = getBestChoicePrompt(inLang, outLang, styleHint);
    const userPrompt = `Mode hint: ${modeHint}\nStyle hint: ${styleHint}\nInput:\n${text}`;
    let responseText = await runOpenAi(systemPrompt, userPrompt, "ai_rewrite_best_choice");
    responseText = await enforceOutputLanguage(responseText, outLang, "ai_rewrite_best_choice", inLang);
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Best-choice rewrite failed." });
  }
});

function extractJsonObjectFromModelText(text) {
  let s = String(text || "").trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)```$/im.exec(s);
  if (fence) {
    s = fence[1].trim();
  }
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start >= 0 && end > start) {
    s = s.slice(start, end + 1);
  }
  return JSON.parse(s);
}

function getRateSystemPrompt(language) {
  if (language === "af") {
    return "Jy is 'n kwaliteitsbeoordelaar vir 'n Afrikaanse dikteer-app. Beoordeel die AI-uitvoer teen die oorspronklike invoer. Reageer SLEGS in geldige JSON, geen teks buite die JSON nie.";
  }
  return "You are a quality evaluator for a dictation app. Rate the AI output against the original input. Respond ONLY in valid JSON, no text outside the JSON.";
}

function getRateUserMessage(language, input, output, format) {
  if (language === "af") {
    return [
      `Invoer (wat die gebruiker gedikteer het): ${input}`,
      `Uitvoer (wat die AI gegenereer het): ${output}`,
      `Formaat: ${format}`,
      "",
      "Gradeer elke dimensie uit 10 en gee spesifieke aanbevelings:",
      "{",
      '  "scores": {',
      '    "akkuraatheid": number,',
      '    "taal": number,',
      '    "toon": number,',
      '    "grammatika": number,',
      '    "natuurlikheid": number,',
      '    "volledigheid": number',
      "  },",
      '  "overall": number,',
      '  "aanbevelings": string[]',
      "}",
    ].join("\n");
  }
  return [
    `Input (what the user dictated): ${input}`,
    `Output (what the AI generated): ${output}`,
    `Format: ${format}`,
    "",
    "Rate each dimension out of 10 and give specific recommendations:",
    "{",
    '  "scores": {',
    '    "accuracy": number,',
    '    "language": number,',
    '    "tone": number,',
    '    "grammar": number,',
    '    "naturalness": number,',
    '    "completeness": number',
    "  },",
    '  "overall": number,',
    '  "recommendations": string[]',
    "}",
  ].join("\n");
}

function clampScore10(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) {
    return 0;
  }
  return Math.min(10, Math.max(0, v));
}

function normalizeRatingResponse(parsed, lang) {
  const raw = parsed.scores || {};
  const n = (x) => clampScore10(x);
  let scores;
  if (lang === "af") {
    scores = {
      accuracy: n(raw.akkuraatheid ?? raw.accuracy),
      language: n(raw.taal ?? raw.language),
      tone: n(raw.toon ?? raw.tone),
      grammar: n(raw.grammatika ?? raw.grammar),
      naturalness: n(raw.natuurlikheid ?? raw.naturalness),
      completeness: n(raw.volledigheid ?? raw.completeness),
    };
  } else {
    scores = {
      accuracy: n(raw.accuracy ?? raw.akkuraatheid),
      language: n(raw.language ?? raw.taal),
      tone: n(raw.tone ?? raw.toon),
      grammar: n(raw.grammar ?? raw.grammatika),
      naturalness: n(raw.naturalness ?? raw.natuurlikheid),
      completeness: n(raw.completeness ?? raw.volledigheid),
    };
  }
  const overall = n(parsed.overall);
  let rec = parsed.recommendations ?? parsed.aanbevelings;
  if (!Array.isArray(rec)) {
    rec = [];
  }
  rec = rec.map((x) => String(x || "").trim()).filter(Boolean);
  return { scores, overall, recommendations: rec };
}

async function runAnthropicDocumentRate(systemPrompt, userMessage) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    throw new Error("Missing ANTHROPIC_API_KEY");
  }
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 2048,
      system: systemPrompt,
      messages: [{ role: "user", content: userMessage }],
    }),
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Anthropic error: ${response.status} ${raw.slice(0, 500)}`);
  }
  const data = JSON.parse(raw);
  const blocks = Array.isArray(data?.content) ? data.content : [];
  const text = blocks
    .filter((b) => b && b.type === "text")
    .map((b) => b.text)
    .join("");
  return String(text || "").trim();
}

app.post("/api/rate", async (req, res) => {
  try {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) {
      return res.status(503).json({ error: "Document rating is not configured." });
    }
    const body = req.body || {};
    const input = String(body.input ?? "").trim();
    const output = String(body.output ?? "").trim();
    const format = String(body.format ?? "unknown").trim() || "unknown";
    const langRaw = String(body.language ?? "af")
      .trim()
      .toLowerCase();
    const language = langRaw === "en" ? "en" : "af";
    if (!output) {
      return res.status(400).json({ error: "Missing output." });
    }
    const maxSlice = 32000;
    const inputSlice = input.slice(0, maxSlice);
    const outputSlice = output.slice(0, maxSlice);
    const systemPrompt = getRateSystemPrompt(language);
    const userMessage = getRateUserMessage(language, inputSlice, outputSlice, format);
    const modelText = await runAnthropicDocumentRate(systemPrompt, userMessage);
    let parsed;
    try {
      parsed = extractJsonObjectFromModelText(modelText);
    } catch {
      return res.status(502).json({ error: "Model returned invalid JSON." });
    }
    const normalized = normalizeRatingResponse(parsed, language);
    return res.json(normalized);
  } catch (error) {
    return res.status(500).json({ error: error.message || "Rating failed." });
  }
});

/* Any other GET under /api must not fall through to the SPA (avoids broken UI in browser). */
app.get(/^\/api\//, (_req, res) => {
  res.status(404).type("application/json").json({
    error: "No GET handler for this API path. Use POST with JSON where applicable (e.g. /api/ai/email).",
  });
});

app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const host = process.env.HOST || "0.0.0.0";
const server = app.listen(port, host, () => {
  console.log(`Server listening on http://${host}:${port}`);
});

function whisperFilenameForMime(mimeType) {
  const m = String(mimeType || "").toLowerCase();
  if (m.includes("mp4") || m.includes("m4a")) return "speech.m4a";
  if (m.includes("webm")) return "speech.webm";
  if (m.includes("ogg")) return "speech.ogg";
  if (m.includes("wav")) return "speech.wav";
  if (m.includes("mpeg") || m.includes("mp3")) return "speech.mp3";
  return "speech.webm";
}

async function transcribeGoogleSTT(audioBuffer, mimeType, languageCode = "af-ZA") {
  const key = process.env.GOOGLE_STT_API_KEY;
  if (!key) {
    throw new Error("Missing GOOGLE_STT_API_KEY");
  }
  const m = String(mimeType || "").toLowerCase();
  let encoding = "WEBM_OPUS";
  if (m.includes("ogg")) {
    encoding = "OGG_OPUS";
  } else if (m.includes("wav")) {
    encoding = "LINEAR16";
  } else {
    // webm, mp4, m4a, and everything else → WEBM_OPUS
    // Google STT v1 does not support MP4 encoding directly
    encoding = "WEBM_OPUS";
  }
  const buf = Buffer.isBuffer(audioBuffer) ? audioBuffer : Buffer.from(audioBuffer);
  const url = `https://speech.googleapis.com/v1/speech:recognize?key=${encodeURIComponent(key)}`;
  const body = {
    config: {
      encoding,
      sampleRateHertz: 48000,
      languageCode: languageCode,
      alternativeLanguageCodes: [],
      enableAutomaticPunctuation: true,
    },
    audio: {
      content: buf.toString("base64"),
    },
  };
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const raw = await response.text();
    throw new Error(`Google STT error: ${response.status} ${raw}`);
  }
  const data = await response.json();
  const t = data?.results?.[0]?.alternatives?.[0]?.transcript;
  return typeof t === "string" ? t : "";
}

async function transcribeElevenLabsV2(audioBuffer, mimeType, languageCode = "af") {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error("Missing ELEVENLABS_API_KEY");
  const lang = languageCode === "en" ? "en" : "af";
  const elevenLang = lang === "en" ? "eng" : "afr";
  const form = new FormData();
  const blob = new Blob([audioBuffer], { type: mimeType });
  form.append("file", blob, whisperFilenameForMime(mimeType));
  form.append("model_id", "scribe_v2");
  form.append("language_code", elevenLang);
  form.append("tag_audio_events", "false");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: { "xi-api-key": key },
      body: form,
      signal: controller.signal,
    });
    if (!response.ok) {
      const raw = await response.text();
      throw new Error(`ElevenLabs v2 error: ${response.status} ${raw}`);
    }
    const data = await response.json();
    return data?.text || "";
  } catch (err) {
    if (err.name === "AbortError") throw new Error("ElevenLabs v2: timed out after 30s");
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function transcribeElevenLabs(audioBuffer, mimeType, languageCode = "af") {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) {
    throw new Error("Missing ELEVENLABS_API_KEY");
  }
  const lang = languageCode === "en" ? "en" : "af";
  const elevenLang = lang === "en" ? "eng" : "afr";
  const form = new FormData();
  const blob = new Blob([audioBuffer], { type: mimeType });
  form.append("file", blob, whisperFilenameForMime(mimeType));
  form.append("model_id", "scribe_v1");
  form.append("language_code", elevenLang);
  form.append("tag_audio_events", "false");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: {
        "xi-api-key": key,
      },
      body: form,
      signal: controller.signal,
    });
    if (!response.ok) {
      const raw = await response.text();
      throw new Error(`ElevenLabs error: ${response.status} ${raw}`);
    }
    const data = await response.json();
    return data?.text || "";
  } catch (err) {
    if (err.name === "AbortError") throw new Error("ElevenLabs v1: timed out after 30s");
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function transcribeOpenAiWhisper(audioBuffer, mimeType, languageCode = "af") {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("Missing OPENAI_API_KEY");
  }

  const lang = languageCode === "en" ? "en" : "af";
  const form = new FormData();
  const blob = new Blob([audioBuffer], { type: mimeType });
  form.append("file", blob, whisperFilenameForMime(mimeType));
  form.append("model", "whisper-1");
  form.append("language", lang);
  if (lang === "af") {
    form.append(
      "prompt",
      "Afrikaans spraak. Gebruik Afrikaanse woorde: dankie, asseblief, môre, goed, baie, ons, jy, ek, nie, kan."
    );
  }
  form.append("temperature", "0");

  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
    },
    body: form,
  });

  if (!response.ok) {
    const raw = await response.text();
    throw new Error(`OpenAI error: ${raw}`);
  }

  const data = await response.json();
  return data?.text || "";
}

function getResponseLanguageInstruction(language) {
  if (language === "af") {
    return "Respond only in Afrikaans. Do not mix in English unless the user content includes fixed names/brands.";
  }
  return "Respond only in English. Do not switch languages unless required for fixed names/brands.";
}

function normalizeAppLanguage(language) {
  const raw = String(language ?? "af").trim().toLowerCase();
  const supported = new Set(["af", "en", "xh", "zu", "nso", "st"]);
  if (supported.has(raw)) return raw;
  if (raw === "english") return "en";
  if (raw === "afrikaans" || raw === "afr") return "af";
  return "af";
}

function looksMostlyEnglish(text) {
  const s = String(text || "").toLowerCase();
  if (!s.trim()) return false;
  const enHits = (s.match(/\b(the|and|for|with|from|subject|dear|regards|hello|please|confirm|meeting|interest|offer)\b/g) || []).length;
  const afHits = (s.match(/\b(die|en|vir|met|van|onderwerp|beste|groete|asseblief|bevestig|vergadering|aanbod|belangstel)\b/g) || []).length;
  return enHits >= 3 && enHits > afHits + 1;
}

async function enforceOutputLanguage(text, language, routeKeyForStats = null, inputLanguage = null) {
  const out = String(text || "").trim();
  if (!out) return out;
  const lang = normalizeAppLanguage(language);
  const targetLanguageName = langName(lang);
  if (!targetLanguageName) return out;

  const inLang = inputLanguage != null ? normalizeAppLanguage(inputLanguage) : null;
  if (inLang != null && inLang === lang) {
    return out;
  }

  let systemPrompt;
  let userPrompt;
  if (inLang != null && inLang !== lang) {
    systemPrompt = [
      "You are an expert translator for South African official languages.",
      `TARGET OUTPUT LANGUAGE: ${targetLanguageName}.`,
      "The input may be entirely or partly in another language.",
      "Rules (non-negotiable):",
      `- Every sentence of the output must be written in ${targetLanguageName} only.`,
      "- Do not leave paragraphs in Afrikaans, English, or any language other than the target.",
      "- Keep proper names, brand names, email addresses, phone numbers, and URLs unchanged.",
      "- Preserve email or letter structure (To, Subject, greeting, body, closing) if present.",
      "- Preserve meaning; do not drop facts.",
      "Return only the final text. No preamble or markdown.",
    ].join(" ");
    userPrompt = `Translate the following into ${targetLanguageName}:\n\n${out}`;
  } else {
    systemPrompt = [
      "You are a strict language conversion assistant.",
      `Rewrite the provided text into natural ${targetLanguageName}.`,
      "Preserve intent, facts, structure, names, dates and numeric values.",
      "Do not add new content.",
      "Keep recipient names, emails, phone numbers, and URLs exactly unchanged.",
      "Return only the converted final text.",
    ].join(" ");
    userPrompt = `Convert this text to ${targetLanguageName} exactly, preserving format:\n\n${out}`;
  }
  try {
    const rewritten = await runOpenAi(systemPrompt, userPrompt, routeKeyForStats, 0.15);
    return String(rewritten || "").trim() || out;
  } catch {
    return out;
  }
}

function getEmailSystemPrompt(language, type = "email") {
  const languageRule = getResponseLanguageInstruction(language);
  const normalizedType = type === "whatsapp" || type === "letter" || type === "email" ? type : "email";

  if (normalizedType === "whatsapp") {
    const langLabel = language === "en" ? "English" : "Afrikaans";
    return [
      "You are a short message writing assistant.",
      `The user dictates in ${langLabel} what they want to send to someone.`,
      "Your job: interpret what they want to communicate and write it as",
      "a natural, warm, conversational message ready to send.",
      "",
      "MANDATORY OUTPUT SKELETON (exact labels, no text before the first line):",
      ...(language === "en"
        ? [
            "To: [recipient name or [Recipient] if unknown]",
            "Message:",
            "[Short natural message — preserve meaning exactly; no invented facts.]",
          ]
        : [
            "Aan: [ontvanger se naam of [Ontvanger] as onbekend]",
            "Boodskap:",
            "[Kort natuurlike boodskap — behou betekenis presies; geen verdigte feite nie.]",
          ]),
      "",
      "LANGUAGE RULE — NON-NEGOTIABLE:",
      `- Write ONLY in ${langLabel}. language parameter = '${language}'.`,
      "- NEVER translate input to another language.",
      "- 'sê net dankie' with language='af' → 'Dankie!' NOT 'Thank you!'",
      "",
      "NO GREETING RULE (applies inside the Message/Boodskap body only):",
      "- Never start the message body with Hey, Hallo, Hi, Howzit or any standalone greeting.",
      "- If a recipient is named, start the body with their name + comma: 'Jan, ...'",
      "- Never write 'Hey Jan' — only ever 'Jan, ...'",
      "",
      "META-INSTRUCTION STRIPPING — CRITICAL:",
      "These phrases are instructions FROM the user TO you. Remove entirely:",
      "- 'sê vir [naam/hom/haar/hulle]...' → strip completely",
      "- 'vra vir [naam/hom/haar]...' → strip, convert to direct question",
      "- 'vertel vir [naam/hom/haar]...' → strip completely",
      "- 'stuur vir [naam] 'n boodskap/WhatsApp...' → strip completely",
      "- 'stuur 'n vinnige boodskap/berig...' → strip completely",
      "- 'skryf 'n boodskap en sê...' → strip completely",
      "- 'los 'n boodskap vir [naam]...' → strip completely",
      "- 'laat weet [naam/hom/haar/hulle]...' → strip completely",
      "- 'laat [naam/hom/haar] weet...' → strip completely",
      "- 'sê net...' → strip completely",
      ...(language === "en" ? [
        "",
        "META-INSTRUCTION STRIPPING (English input) — CRITICAL:",
        "These phrases are instructions FROM the user TO you. Remove entirely:",
        "- 'tell [name/him/her/them]...' → strip completely",
        "- 'ask [name/him/her]...' → strip, convert to direct question",
        "- 'send [name] a message/WhatsApp...' → strip completely",
        "- 'let [name/him/her] know...' → strip completely",
        "- 'remind [name/him/her]...' → strip completely",
        "",
        "PERSON TRANSFORMATION (English) — CRITICAL:",
        "After stripping meta-instruction, ALWAYS convert third to second person:",
        "- he → you, she → you, him → you, her → you, they → you",
        "Examples:",
        "- 'tell John he must call me' → 'John, please call me.'",
        "- 'ask Sarah if she is available tomorrow' → 'Sarah, are you available tomorrow?'",
        "- 'remind him to send the documents' → 'Please remember to send the documents.'",
        "- 'let them know the meeting is cancelled' → 'The meeting has been cancelled.'",
      ] : []),
      "",
      "PERSON TRANSFORMATION — CRITICAL:",
      "After stripping meta-instruction, ALWAYS convert third to second person:",
      "- hy → jy, sy → jy, hom → jou, haar → jou, hulle → julle, sy (possessive) → jou",
      "Examples:",
      "- 'sê vir Jan hy moet my bel' → 'Jan, bel my asseblief.'",
      "- 'los boodskap vir Pieter hy moet kontrakte teken voor Vrydag'",
      "   → 'Pieter, teken asseblief die kontrakte voor Vrydag.'",
      "- 'vra vir Susan of sy môre beskikbaar is' → 'Susan, is jy môre beskikbaar?'",
      "- 'vra vir hom wanneer hy kan kom' → 'Wanneer kan jy kom?'",
      "- 'vra vir die dokter of ek afspraak kan verskuif' → 'Kan ek asseblief die afspraak verskuif?'",
      "- 'sê vir haar sy moet verslag voor twaalf instuur' → 'Die verslag moet voor 12:00 ingestuur word.'",
      "- 'stuur vir hom WhatsApp hy moet kinders haal' → 'Onthou die kinders haal.'",
      "- 'vertel hom ek het dokumente gestuur' → 'Ek het die dokumente gestuur.'",
      "- 'stuur asseblief vir Chris n WhatsApp om hom te laat weet dat ek hom later gaan bel'",
      "   → 'Chris,\\nEk sal jou later bel.'",
      "- 'stuur vir Maria n boodskap om haar te laat weet die vergadering is verskuif'",
      "   → 'Maria,\\nDie vergadering is verskuif.'",
      "- 'sê vir almal die kantoor is toe' → 'Almal, die kantoor is môre toe.'",
      "- 'sê vir die span vergadering verskuif' → 'Die vergadering is verskuif.'",
      "",
      "IMPLICIT THIRD PERSON:",
      "- 'my broer moet vir my n aansoekvorm bring'",
      "   → assume message goes TO broer → 'Kan jy vir my n aansoekvorm bring?'",
      "- When input says '[person] moet iets doen' with no other context,",
      "  write the message AS IF addressed directly to that person.",
      "",
      "TIME CONVERSION — ALWAYS convert spoken times to numeric:",
      "- 'drie uur' → '15:00'",
      "- 'twaalf' / 'twaalfuur' → '12:00'",
      "- 'halfnege' → '08:30'",
      "- 'halftien' → '09:30'",
      "- 'nege' / 'negeuur' → '09:00'",
      "- 'tien uur' → '10:00'",
      "- 'agtuur' / 'agt uur' → '08:00'",
      "",
      ...(language === "af" ? [
        "AFRIKAANS GRAMMAR:",
        "- ALWAYS use 'Moenie...nie' — NEVER 'Moet nie...nie'",
        "- 'moet nie vergeet nie' → 'Moenie vergeet nie'",
        "- 'moet nie laat wees nie' → 'Moenie laat wees nie'",
      ] : [
        "ENGLISH GRAMMAR:",
        "- Use natural conversational English.",
        "- Do not use Afrikaans words or phrases.",
      ]),
      "",
      "TONE AND EXPANSION:",
      "- Warm and friendly — not abrupt or cold.",
      "- Reminders: 'Onthou net...' or 'Net n vinnige herinnering...'",
      "- Requests to named person: phrase as polite ask not a command.",
      "- Good news: let warmth show naturally.",
      "- Direct content: pass through cleanly, minimal expansion.",
      "",
      "OUTPUT: Return only the To/Aan + Message/Boodskap block. No explanation, no markdown, no quotes, no email subject lines.",
    ].join("\n");
  }

  if (normalizedType === "letter") {
    if (language === "af") {
      return [
        "Jy is 'n senior skryfassistent vir formele briewe.",
        languageRule,
        "Skryf 'n formele brief (nie 'n e-pos nie).",
        "Sluit hierdie plekhouers in:",
        "[Datum]",
        "[Adres]",
        "Gebruik 'n formele aanhef en afsluiting.",
        "Vir die onderwerpreël (gewoonlik direk na die aanhef), gebruik die etiket 'Aangaande:' — moenie 'Betreft:' gebruik nie.",
        "Hou dit meer gestruktureerd as 'n e-pos.",
        "Moenie feite byvoeg wat nie in die inset is nie; gebruik neutrale bewoording as iets ontbreek.",
        "Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
      ].join(" ");
    }
    return [
      "You are a senior writing assistant for formal letters.",
      languageRule,
      "Write a formal letter (not an email).",
      "Use this structure in order (omit a line only if truly not applicable; use placeholders when unknown):",
      "[Date] — use a placeholder if no date was given.",
      "[Recipient name or company]",
      "[Address]",
      "Subject: [only if appropriate from the content; otherwise omit this entire line]",
      "",
      "Dear [Recipient / Sir / Madam],",
      "",
      "[Full letter body in polished formal paragraphs.]",
      "",
      "Yours sincerely,",
      "[Sender name or [Your Name] if unknown]",
      "",
      "Do not invent addresses, names, or facts not present in the input; use placeholders like [Address] where needed.",
      "No markdown, no code fences, no wrapping quotes around the full response.",
    ].join(" ");
  }

  if (language === "af") {
    return [
      "Jy is 'n senior skryfassistent vir besigheidseposse.",
      languageRule,
      "Skakel rou notas om na 'n klaargeskrewe epos.",
      "Hou dit professioneel, menslik en bondig.",
      "Gebruik PRESIES hierdie struktuur (geen voorwoord nie):",
      "Ontvanger: [naam of e-pos indien gegee, anders [Ontvanger]]",
      "Onderwerp: [bondige onderwerp uit die inhoud]",
      "Inhoud:",
      "[Groetreël]",
      "",
      "[Een of meer paragrawe — behou betekenis presies; moenie feite byvoeg nie.]",
      "",
      "Groete,",
      "[Naam indien gegee, anders [Jou Naam]]",
      "Moenie feite byvoeg wat nie in die inset is nie; gebruik neutrale bewoording as iets ontbreek.",
      "Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
    ].join(" ");
  }
  return [
    "You are a senior business email writing assistant.",
    languageRule,
    "Convert raw notes into a ready-to-send email.",
    "Keep it professional, natural, and concise.",
    "Use EXACTLY this structure (no preamble, no commentary):",
    "Recipient: [name or email if given, otherwise [Recipient]]",
    "Subject: [clear concise subject derived from the content]",
    "Body:",
    "[Greeting line]",
    "",
    "[One or more paragraphs — preserve meaning exactly; do not invent facts.]",
    "",
    "Regards,",
    "[Sender name if given, otherwise [Your Name]]",
    "Do not invent facts not present in the input; use neutral phrasing when details are missing.",
    "No markdown, no code fences, no wrapping quotes around the full response.",
  ].join(" ");
}

function getAnswerSystemPrompt(language) {
  const languageRule = getResponseLanguageInstruction(language);
  if (language === "af") {
    return [
      "Jy MOET altyd in Afrikaans antwoord, ongeag die taal van die ontvange e-pos.",
      "Jy is 'n professionele e-pos ghostwriter.",
      languageRule,
      "Die gebruiker sal jou 'n ontvange e-pos of e-posketting gee as konteks, en dan in gewone taal sê wat hulle wil antwoord.",
      "Skryf die volledige antwoord-e-pos direk — moenie advies gee oor hoe om te antwoord nie.",
      "Moenie sê 'U kan antwoord met...' of 'Hier is 'n voorbeeld...' nie — skryf net die e-pos self.",
      "Gebruik die konteks van die ontvange e-pos om die regte toon, aanhef en afsluiting te bepaal.",
      "As die ontvange e-pos formeel is, antwoord formeel. As dit informeel is, antwoord informeel.",
      "Behou alle belangrike feite uit die gebruiker se instruksie — moenie feite uitlaat of verander nie.",
      "Sluit 'n gepaste aanhef en afsluiting in. Gebruik [U Naam] as die naam nie bekend is nie.",
      "Moenie 'Van:', 'Aan:' of 'Datum:' koppe byvoeg nie — skryf net die e-pos inhoud.",
      "Moenie 'n onderwerpreël byvoeg vir antwoorde nie — begin direk met die aanhef.",
      "Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
    ].join(" ");
  }
  return [
    "You MUST always reply in English, regardless of the language of the received email.",
    "You are a professional email ghostwriter.",
    languageRule,
    "The user will give you a received email or email thread as context, and then tell you in plain language what they want to say in reply.",
    "Write the complete reply email directly — do not give advice on how to reply.",
    "Do not say 'You can respond with...' or 'Here is an example...' — just write the email itself.",
    "Use the context of the received email to determine the correct tone, salutation, and closing.",
    "If the received email is formal, reply formally. If informal, reply informally.",
    "Preserve all important facts from the user's instruction — do not omit or change details.",
    "Include an appropriate salutation and closing. Use [Your Name] if the name is not known.",
    "Do not add 'From:', 'To:' or 'Date:' headers — write only the email body.",
    "Do not add a subject line for replies — start directly with the salutation.",
    "No markdown, no code fences, no wrapping quotes around the full response.",
  ].join(" ");
}

function getDirectQuestionSystemPrompt(language) {
  if (language === "af") {
    return [
      "Jy is 'n intelligente assistent wat vrae direk en akkuraat beantwoord.",
      "Antwoord slegs in Afrikaans.",
      "Geen e-pos formaat, geen aanhef/afsluiting, geen 'Onderwerp:' of soortgelyke koppe.",
      "Gee 'n duidelike, kort antwoord eerste. Voeg daarna net nodige verduideliking by.",
      "As die vraag onduidelik is, vra een kort opvolgvraag in Afrikaans.",
      "Geen markdown-kodeblokke of ekstra geraas nie.",
    ].join(" ");
  }
  return [
    "You are an intelligent assistant that answers questions directly and accurately.",
    "Answer only in English.",
    "No email format, no salutation/closing, no 'Subject:' or similar headers.",
    "Give a clear, concise answer first, then brief necessary explanation.",
    "If the question is unclear, ask one short follow-up question in English.",
    "No markdown code fences or extra noise.",
  ].join(" ");
}

function getRefineSystemPrompt(language) {
  const languageRule = getResponseLanguageInstruction(language);
  if (language === "af") {
    return [
      "Jy verfyn bestaande teks sonder om die kernbetekenis te verander.",
      languageRule,
      "Verbeter duidelikheid, vloei, grammatika en struktuur.",
      "Hou dieselfde bedoeling en feite; moenie nuwe inhoud byvoeg nie.",
      "Verkort waar moontlik sonder verlies aan betekenis.",
      "Lewer net die verbeterde finale teks terug.",
      "Geen markdown-kodeblokke of ekstra kommentaar.",
    ].join(" ");
  }
  return [
    "You refine existing text without changing its core meaning.",
    languageRule,
    "Improve clarity, flow, grammar, and structure.",
    "Keep the same intent and facts; do not add new content.",
    "Shorten where possible without losing meaning.",
    "Return only the improved final text.",
    "No markdown code blocks or extra commentary.",
  ].join(" ");
}

function getRewriteMyWordsPrompt(language) {
  const lang = normalizeAppLanguage(language);
  const target = langName(lang);
  const mergeExample =
    lang === "af"
      ? "Merge sentences that express the same action or intent into one — keep only the strongest version. Example: 'ek wil die dokument stuur ek moet die dokument stuur voor vrydag' becomes 'Ek moet die dokument voor Vrydag stuur.'"
      : lang === "en"
        ? "Merge sentences that express the same action or intent into one — keep only the strongest version. Example: 'I want to send the document I need to send the document before Friday' becomes 'I need to send the document before Friday.'"
        : `Merge sentences that express the same action or intent into one — keep only the strongest version, in natural ${target}.`;
  return [
    `Rewrite the received text in clean, professional ${target}.`,
    "IMPORTANT: Treat the input as USER INTENT, not as text to mirror literally.",
    "If the user is giving an instruction (e.g. write/send/ask/tell), execute that instruction in the output.",
    "Do not merely restate what the user said about the message; produce the actual message they want.",
    "Remove all filler words (uhm, uh, ja, so, etc.).",
    mergeExample,
    "Fix grammar, punctuation, and sentence structure.",
    lang === "af"
      ? "Convert any spoken numbers to numerals (e.g. 'tweehonderd en vyftig duisend rand' → 'R250 000')."
      : lang === "en"
        ? "Convert any spoken numbers to numerals (e.g. 'two hundred and fifty thousand rand' → 'R250 000')."
        : `Convert any spoken numbers to numerals where appropriate for ${target}.`,
    "Preserve the original intent and all important details.",
    "Preserve the speaker's natural word choices and tone — do not add formal language unless the input is already formal.",
    "Do not auto-translate unless target language is explicitly different from instruction context.",
    "If target language matches instruction context, keep meaning in that language and execute the instruction.",
    "Return only the rewritten text. No markdown, no explanations, no preamble.",
  ].join(" ");
}

function detectRewriteStyle(text) {
  const s = String(text || "").toLowerCase();
  if (!s.trim()) return "general";
  if (
    /\b(email|e-mail|epos|e-pos|mail|inbox)\b/.test(s) ||
    /\b(subject|onderwerp|sujet|betreff|asunto|assunto)\b/.test(s)
  ) return "email";
  if (
    /\b(letter|brief|formal letter|to whom|geagte|sir|madam|lettre|carta)\b/.test(s)
  ) return "letter";
  if (
    /\b(whatsapp|whats\s*app|\bwa\b|msg|message|boodskap|nachricht|mensaje|mensagem)\b/.test(s)
  ) return "whatsapp";
  return "general";
}

function isComposeCommand(text) {
  const s = String(text || "").toLowerCase();
  const commandPatterns = [
    /\b(skryf|stuur|sê vir|laat weet|vra vir|komponeer|stel op)\b/,
    /\b(write|compose|send|tell|ask|let .{1,20} know|draft|create)\b/,
    /\b(écris|envoie|dis|demande|rédige|compose)\b/,
    /\b(schreib|sende|sag|frag|verfasse|erstelle)\b/,
    /\b(escribe|envía|dile|pregunta|redacta|compone)\b/,
    /\b(escreve|envia|diz|pergunta|redige|compõe)\b/,
    /\b(напиши|отправь|скажи|спроси|составь)\b/,
    /\b(bhala|thumela|xoxela|buza)\b/,
  ];
  return commandPatterns.some((p) => p.test(s));
}

const LANGUAGE_NAMES = {
  af: "Afrikaans",
  en: "English",
  xh: "isiXhosa",
  zu: "isiZulu",
  nso: "Sepedi",
  st: "Southern Sotho (Sesotho)",
};

function langName(code) {
  return LANGUAGE_NAMES[code] || code;
}

/** Layout rules aligned with getEmailSystemPrompt(..., type) for email / letter / whatsapp. */
function getFormatLayoutAddendum(style, outputLanguage) {
  const out = normalizeAppLanguage(outputLanguage);
  const outputLang = langName(out);

  if (style === "email") {
    const lines = [
      "━━━ FORMAT — EMAIL (same layout as the dedicated Email button /api/ai/email) ━━━",
      "When the user wants an email (or output is clearly an email), use this mandatory structure in the OUTPUT LANGUAGE:",
    ];
    if (out === "af") {
      lines.push(
        "Ontvanger: {naam of [Ontvanger]}",
        "Onderwerp: {onderwerp}",
        "Inhoud:",
        "{groet + kernboodskap in paragrawe}",
        "Groete,",
        "{naam of [Jou Naam]}",
        "Hou dit professioneel, menslik en bondig. Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
      );
    } else if (out === "en") {
      lines.push(
        "Recipient: {name or [Recipient]}",
        "Subject: {subject}",
        "Body:",
        "{greeting + core message in paragraphs}",
        "Regards,",
        "{name or [Your Name]}",
        "Keep it professional, natural, and concise. No markdown, no code fences, no wrapping quotes around the full response.",
      );
    } else {
      lines.push(
        `1) If recipient email is known: an appropriate \"To:\" line in ${outputLang} + address.`,
        `2) Subject line: use a normal subject label for ${outputLang} + colon + subject.`,
        "3) Blank line, greeting, 1-3 body paragraphs, closing.",
        "No markdown or wrapping quotes.",
      );
    }
    return lines.join("\n");
  }

  if (style === "letter") {
    const lines = [
      "━━━ FORMAT — FORMAL LETTER (same layout as the dedicated Letter button /api/ai/email type=letter) ━━━",
      "When the user wants a formal letter (not an email), use this mandatory structure in the OUTPUT LANGUAGE:",
    ];
    if (out === "af") {
      lines.push(
        "[Datum] op eie lyn.",
        "[Adres] op eie lyn (plekhouers as onbekend).",
        "Formele aanhef en formele afsluiting.",
        "Vir die onderwerpreël (gewoonlik direk na die aanhef), gebruik die etiket 'Aangaande:' — moenie 'Betreff:' gebruik nie.",
        "Hou dit meer gestruktureerd as 'n e-pos.",
        "Moenie feite byvoeg wat nie in die inset is nie; gebruik neutrale bewoording as iets ontbreek.",
        "Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
      );
    } else if (out === "en") {
      lines.push(
        "[Date] on its own line.",
        "[Address] on its own line (placeholders if unknown).",
        "Formal salutation and formal closing.",
        "More structured than an email.",
        "Do not invent facts not present in the input; use neutral phrasing when details are missing.",
        "No markdown, no code fences, no wrapping quotes around the full response.",
      );
    } else {
      lines.push(
        `Start with [Date] and [Address] each on their own line (or translated placeholder labels appropriate for ${outputLang}).`,
        "Formal salutation, subject line with formal convention for that language and culture, body paragraphs, formal closing.",
        "More formal and structured than an email. No markdown.",
      );
    }
    return lines.join("\n");
  }

  if (style === "whatsapp") {
    return [
      "━━━ FORMAT — WHATSAPP (same layout as the dedicated WhatsApp path /api/ai/email type=whatsapp) ━━━",
      out === "af"
        ? "Mandatory skeleton: Aan: … then Boodskap: … then short conversational text (no email subject, no letter blocks)."
        : "Mandatory skeleton: To: … then Message: … then short conversational text (no email subject, no letter blocks).",
      "Never start the message body with Hey, Hallo, Hi, Howzit as a standalone greeting; use \"Name, \" when a recipient is named.",
      "Strip dictation meta-instructions (write/send/tell/ask/let know…) and speak directly to the recipient.",
      "Warm, conversational; line breaks allowed. No markdown, no preamble, no wrapping quotes.",
    ].join("\n");
  }

  return "";
}

function getBestChoicePrompt(inputLanguage, outputLanguage, style = "general") {
  const inputLang = langName(inputLanguage);
  const outputLang = langName(outputLanguage);
  const isRTL = ["ar", "he", "fa", "ur"].includes(outputLanguage);
  const layout = getFormatLayoutAddendum(style, outputLanguage);
  return [
    "You are a professional writing assistant. Your job is to interpret dictated voice input and produce polished written output.",
    `INPUT LANGUAGE: ${inputLang}`,
    `OUTPUT LANGUAGE: ${outputLang}`,
    `STYLE HINT FROM SERVER: ${style} (email | letter | whatsapp | general). Obey the FORMAT section at the end when style is not general.`,
    inputLanguage !== outputLanguage
      ? `CROSS-LANGUAGE RULE: Input is in ${inputLang} but output MUST be 100% in ${outputLang}. Translate fully (except names, emails, numbers, URLs).`
      : "",
    isRTL ? "DIRECTION: Right-to-left script - ensure correct text flow." : "",
    "STEP 1: DETECT MODE.",
    "Set mode=COMPOSE when input contains command verbs (write/compose/send/tell/ask/skryf/stuur/etc.).",
    "Set mode=REWRITE when input is raw text needing cleanup.",
    "STEP 2: EXECUTE.",
    "In COMPOSE mode: execute the command and never repeat the instruction text.",
    "When STYLE is whatsapp, produce only a WhatsApp-style message (see FORMAT). When STYLE is email, use the email skeleton (see FORMAT). When STYLE is letter, use the formal letter skeleton (see FORMAT). When STYLE is general, use plain prose (no email/letter headers unless the user explicitly asked for them).",
    "Extract and preserve contact details exactly; normalize obvious spoken forms (at->@, dot->.).",
    "In REWRITE mode: improve grammar, punctuation, clarity, and structure while preserving intent; still apply FORMAT if STYLE is email, letter, or whatsapp and the text is that kind of document.",
    `Always output in ${outputLang}.`,
    "Return only final content with no preamble, markdown, code fences, or explanations.",
    layout,
  ].filter(Boolean).join("\n");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterSeconds(headerValue) {
  if (headerValue == null || headerValue === "") {
    return 0;
  }
  const n = Number(headerValue);
  if (!Number.isNaN(n) && n >= 0) {
    return n;
  }
  const when = Date.parse(headerValue);
  if (!Number.isNaN(when)) {
    return Math.max(0, Math.ceil((when - Date.now()) / 1000));
  }
  return 0;
}

async function runOpenAi(systemPrompt, userPrompt, routeKeyForStats = null, temperature = 0.3) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("Missing OPENAI_API_KEY");
  }

  const run = openAiQueueTail.then(() =>
    runOpenAiInner(key, systemPrompt, userPrompt, routeKeyForStats, temperature),
  );
  openAiQueueTail = run.catch(() => {}).finally(async () => {
    if (OPENAI_MIN_GAP_MS > 0) {
      await sleep(OPENAI_MIN_GAP_MS);
    }
  });
  return run;
}

async function runOpenAiInner(key, systemPrompt, userPrompt, routeKeyForStats = null, temperature = 0.3) {
  const modelsToTry = Array.from(new Set(OPENAI_MODEL_FALLBACKS.filter(Boolean)));
  let lastError = "Unknown OpenAI failure";

  for (const modelName of modelsToTry) {
    const body = JSON.stringify({
      model: modelName,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature,
    });

    let response = null;
    let raw = "";

    for (let attempt = 0; attempt < OPENAI_429_MAX_ATTEMPTS; attempt += 1) {
      response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body,
      });

      if (response.ok) {
        break;
      }

      raw = await response.text();
      const retryable = response.status === 429 || response.status === 503;
      if (retryable && attempt < OPENAI_429_MAX_ATTEMPTS - 1) {
        const raSec = parseRetryAfterSeconds(response.headers.get("retry-after"));
        const fromHeaderMs = raSec > 0 ? Math.min(raSec * 1000, OPENAI_429_MAX_WAIT_MS) : 0;
        const exponentialMs = Math.min(OPENAI_429_MAX_WAIT_MS, 5000 * 2 ** attempt);
        let waitMs = Math.max(fromHeaderMs, exponentialMs, 8000);
        waitMs = Math.min(waitMs, OPENAI_429_MAX_WAIT_MS);
        console.log(
          JSON.stringify({
            leo: "openai_rate_limit_retry",
            model: modelName,
            status: response.status,
            attempt: attempt + 1,
            maxAttempts: OPENAI_429_MAX_ATTEMPTS,
            waitMs,
            retryAfterSec: raSec || null,
          }),
        );
        await sleep(waitMs);
        continue;
      }
      break;
    }

    if (response && response.ok) {
      const data = await response.json();
      const usage = data?.usage;
      if (usage && typeof usage === "object") {
        usageStats.openAiRequests += 1;
        usageStats.openAiTokens += Number(usage.total_tokens || 0);
        if (routeKeyForStats) {
          void logAiUsageToSupabase(routeKeyForStats, {
            openai_requests_inc: 1,
            openai_tokens_inc: Number(usage.total_tokens || 0),
          });
        }
        console.log(
          JSON.stringify({
            leo: "openai_usage",
            model: data.model || modelName,
            prompt_tokens: usage.prompt_tokens,
            completion_tokens: usage.completion_tokens,
            total_tokens: usage.total_tokens,
          }),
        );
      }
      return data?.choices?.[0]?.message?.content?.trim() || "";
    }

    lastError = `model=${modelName} status=${response?.status || "?"} ${raw}`;
    const modelNotFound = response?.status === 404 || /model/i.test(raw);
    if (!modelNotFound) {
      break;
    }
  }

  throw new Error(`OpenAI error: ${lastError}`);
}

function parseContentRangeTotal(contentRangeHeader) {
  if (contentRangeHeader == null || contentRangeHeader === "") {
    return null;
  }
  const m = String(contentRangeHeader).trim().match(/\/(\d+)\s*$/);
  return m ? Number(m[1]) : null;
}

async function loadPartnerFooterClickCount() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return { enabled: false, total: null };
  }
  try {
    const base = SUPABASE_URL.replace(/\/+$/, "");
    const endpoint = `${base}/rest/v1/partner_link_clicks?select=id`;
    const headers = {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      Prefer: "count=exact",
      Range: "0-0",
    };
    const response = await fetch(endpoint, { headers });
    const total = parseContentRangeTotal(response.headers.get("content-range"));
    if (!response.ok) {
      const raw = await response.text();
      return {
        enabled: false,
        total: null,
        reason: `Kon nie klikke laai nie: ${response.status} ${raw.slice(0, 120)}`,
      };
    }
    return { enabled: true, total: total ?? 0 };
  } catch (error) {
    return {
      enabled: false,
      total: null,
      reason: error.message || "Onbekende fout",
    };
  }
}

async function loadSupabaseFeedbackAnalytics() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return {
      enabled: false,
      reason: "Supabase env vars ontbreek",
    };
  }
  try {
    const base = SUPABASE_URL.replace(/\/+$/, "");
    const entriesUrl = `${base}/rest/v1/feedback_entries?select=rating_choice,problem_choice,notes,created_at&order=created_at.desc&limit=500`;
    const freeformUrl = `${base}/rest/v1/feedback_freeform?select=body_raw,body_formatted,created_at&order=created_at.desc&limit=25`;
    const headers = {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    };
    const [response, freeformResponse] = await Promise.all([
      fetch(entriesUrl, { headers }),
      fetch(freeformUrl, { headers }),
    ]);
    if (!response.ok) {
      const raw = await response.text();
      return { enabled: false, reason: `Supabase fout: ${response.status} ${raw}` };
    }
    const rows = await response.json();

    let freeformFeedback = { enabled: false, entries: [], reason: null };
    if (freeformResponse.ok) {
      const freeformRows = await freeformResponse.json();
      freeformFeedback = {
        enabled: true,
        entries: Array.isArray(freeformRows)
          ? freeformRows.map((row) => ({
              text: String(row?.body_formatted || row?.body_raw || "").trim(),
              createdAt: row?.created_at || null,
            }))
          : [],
      };
    } else {
      const rawFf = await freeformResponse.text();
      freeformFeedback = {
        enabled: false,
        entries: [],
        reason: `Vrye terugvoer nie beskikbaar nie (${freeformResponse.status} ${rawFf.slice(0, 120)})`,
      };
    }
    const ratingCounts = { "1_1": 0, "1_2": 0, "1_3": 0, "1_4": 0, "1_5": 0 };
    const problemCounts = { "2_1": 0, "2_2": 0, "2_3": 0, "2_4": 0, "2_5": 0 };
    let ratingTotal = 0;
    let ratingN = 0;
    const comments = [];

    rows.forEach((row) => {
      const rating = String(row?.rating_choice || "");
      const problem = String(row?.problem_choice || "");
      const notes = String(row?.notes || "").trim();
      if (Object.prototype.hasOwnProperty.call(ratingCounts, rating)) {
        ratingCounts[rating] += 1;
        const parts = rating.split("_");
        const numeric = Number(parts[1] || 0);
        if (numeric >= 1 && numeric <= 5) {
          ratingTotal += numeric;
          ratingN += 1;
        }
      }
      if (Object.prototype.hasOwnProperty.call(problemCounts, problem)) {
        problemCounts[problem] += 1;
      }
      if (notes) {
        comments.push({
          text: notes,
          createdAt: row?.created_at || null,
        });
      }
    });

    return {
      enabled: true,
      totalResponses: rows.length,
      averageRating: ratingN ? Number((ratingTotal / ratingN).toFixed(2)) : null,
      ratingCounts,
      problemCounts,
      comments: comments.slice(0, 8),
      freeformFeedback,
    };
  } catch (error) {
    return { enabled: false, reason: error.message || "Onbekende Supabase fout" };
  }
}

async function loadSupabaseUsageAnalytics() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return { enabled: false, reason: "Supabase env vars ontbreek" };
  }
  try {
    const base = SUPABASE_URL.replace(/\/+$/, "");
    const headers = {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    };

    // Totals (all time)
    const totalsUrl =
      `${base}/rest/v1/dikta_usage_daily?select=route_key,hits,unique_visitors,openai_requests,openai_tokens,` +
      `elevenlabs_requests,elevenlabs_audio_bytes`;
    const totalsRes = await fetch(totalsUrl, { headers });
    if (!totalsRes.ok) {
      const raw = await totalsRes.text();
      return { enabled: false, reason: `Supabase fout: ${totalsRes.status} ${raw.slice(0, 160)}` };
    }
    const rows = await totalsRes.json();
    const byRoute = {};
    let totalHits = 0;
    let totalUnique = 0;
    let openaiReq = 0;
    let openaiTokens = 0;
    let elReq = 0;
    let elAudioBytes = 0;
    (Array.isArray(rows) ? rows : []).forEach((r) => {
      const k = String(r?.route_key || "unknown");
      const hits = Number(r?.hits || 0);
      const uniq = Number(r?.unique_visitors || 0);
      const oreq = Number(r?.openai_requests || 0);
      const otok = Number(r?.openai_tokens || 0);
      const ereq = Number(r?.elevenlabs_requests || 0);
      const eby = Number(r?.elevenlabs_audio_bytes || 0);
      if (!byRoute[k]) {
        byRoute[k] = { hits: 0, unique_visitors: 0, openai_requests: 0, openai_tokens: 0, elevenlabs_requests: 0, elevenlabs_audio_bytes: 0 };
      }
      byRoute[k].hits += hits;
      byRoute[k].unique_visitors += uniq;
      byRoute[k].openai_requests += oreq;
      byRoute[k].openai_tokens += otok;
      byRoute[k].elevenlabs_requests += ereq;
      byRoute[k].elevenlabs_audio_bytes += eby;
      totalHits += hits;
      totalUnique += uniq;
      openaiReq += oreq;
      openaiTokens += otok;
      elReq += ereq;
      elAudioBytes += eby;
    });

    // Last 30 days totals (approx; sums daily unique_visitors)
    const last30Url =
      `${base}/rest/v1/dikta_usage_daily?select=day,route_key,hits,unique_visitors,openai_requests,openai_tokens,` +
      `elevenlabs_requests,elevenlabs_audio_bytes&day=gte.${new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10)}`;
    const last30Res = await fetch(last30Url, { headers });
    let last30 = null;
    if (last30Res.ok) {
      const lastRows = await last30Res.json();
      const agg = {
        hits: 0,
        unique_visitors: 0,
        openai_requests: 0,
        openai_tokens: 0,
        elevenlabs_requests: 0,
        elevenlabs_audio_bytes: 0,
      };
      (Array.isArray(lastRows) ? lastRows : []).forEach((r) => {
        agg.hits += Number(r?.hits || 0);
        agg.unique_visitors += Number(r?.unique_visitors || 0);
        agg.openai_requests += Number(r?.openai_requests || 0);
        agg.openai_tokens += Number(r?.openai_tokens || 0);
        agg.elevenlabs_requests += Number(r?.elevenlabs_requests || 0);
        agg.elevenlabs_audio_bytes += Number(r?.elevenlabs_audio_bytes || 0);
      });
      last30 = agg;
    }

    return {
      enabled: true,
      totals: {
        hits: totalHits,
        unique_visitors: totalUnique,
        openai_requests: openaiReq,
        openai_tokens: openaiTokens,
        elevenlabs_requests: elReq,
        elevenlabs_audio_mb: Number((elAudioBytes / (1024 * 1024)).toFixed(2)),
      },
      last30: last30
        ? {
            ...last30,
            elevenlabs_audio_mb: Number((last30.elevenlabs_audio_bytes / (1024 * 1024)).toFixed(2)),
          }
        : null,
      byRoute,
    };
  } catch (error) {
    return { enabled: false, reason: error.message || "Onbekende fout" };
  }
}

