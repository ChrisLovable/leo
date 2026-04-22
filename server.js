/**
 * Billing / usage (authoritative totals live in vendor consoles — not in app logs):
 * - OpenAI: https://platform.openai.com/usage
 * - ElevenLabs: https://elevenlabs.io/app/usage (optional STT if ELEVENLABS_API_KEY is set)
 * - TTS: POST /api/tts — Azure Speech when configured, fallback to ElevenLabs, then Google TTS
 * - Anthropic: POST /api/rate when ANTHROPIC_API_KEY is set (document grading)
 */
require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const compression = require("compression");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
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
const ANTHROPIC_API_KEY = String(process.env.ANTHROPIC_API_KEY || "").trim();
const ANTHROPIC_TEXT_MODEL = "claude-sonnet-4-20250514";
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

app.use((req, res, next) => {
  if (req.path === '/test-language-quality.html') {
    return helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          scriptSrcAttr: ["'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["https://fonts.googleapis.com", "https://fonts.gstatic.com"],
          connectSrc: ["'self'"],
          imgSrc: ["'self'", "data:"],
        }
      }
    })(req, res, next);
  }
  next();
});

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        "default-src": ["'self'"],
        "media-src": ["'self'", "blob:"],
      },
    },
  }),
);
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

app.get("/test-rewrite.html", (_req, res) => res.status(404).send("Not found"));
app.get("/public/test-rewrite.html", (_req, res) => res.status(404).send("Not found"));
app.get("/whatsapp-test-harness.html", (_req, res) => res.status(404).send("Not found"));
app.get("/public/whatsapp-test-harness.html", (_req, res) => res.status(404).send("Not found"));
app.get("/test-whatsapp.html", (_req, res) => res.status(404).send("Not found"));
app.get("/test-language-quality.html", (_req, res) => res.status(404).send("Not found"));

// /public/foo → public/foo (legacy/bookmark URLs). Root static alone maps /public/foo to public/public/foo (missing).
app.use("/public", express.static(publicDir));
app.use(express.static(publicDir));
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: false, limit: "2mb" }));
app.use("/api/transcribe", express.raw({ type: "*/*", limit: "20mb" }));
app.use("/api/transcribe-compare", transcribeLimiter);
app.use("/api/transcribe-compare", express.raw({ type: "*/*", limit: "20mb" }));

const uploadShare = multer();
app.post("/share-target", uploadShare.none(), (req, res) => {
  const text = req.body.text || req.body.title || req.body.url || "";
  const encoded = encodeURIComponent(String(text).trim());
  return res.redirect(302, `/?shared=${encoded}`);
});

app.get("/api/health", (_req, res) => {
  const azureKey = Boolean(process.env.AZURE_SPEECH_KEY);
  const azureRegion = Boolean(process.env.AZURE_SPEECH_REGION);
  const azureTts = azureKey && azureRegion;
  const el = Boolean(process.env.ELEVENLABS_API_KEY);
  const googleTts = Boolean(process.env.GOOGLE_TTS_API_KEY);
  const ttsAvailable = azureTts || el || googleTts;
  res.json({
    ok: true,
    azureTtsAvailable: azureTts,
    elevenlabsConfigured: el,
    googleTtsAvailable: googleTts,
    ttsAvailable,
    ttsEngine: azureTts ? "azure" : el ? "elevenlabs" : googleTts ? "google" : null,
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
      text = await transcribeElevenLabsV2(audioBuffer, mimeType, whisperLang);
      usageStats.elevenLabsRequests += 1;
      void logAiUsageToSupabase("transcribe", {
        elevenlabs_requests_inc: 1,
        elevenlabs_audio_bytes_inc: audioBuffer.length,
      });
      sttEngine = "elevenlabs_scribe_v2";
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
  const LANG_NAMES = {
    af: "Afrikaans",
    en: "English",
    zu: "isiZulu",
    xh: "isiXhosa",
    st: "Sesotho (Southern Sotho)",
    nso: "Sepedi (Northern Sotho)",
  };
  const lang = LANG_NAMES[language] || langName(language) || "Afrikaans";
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

function stripEnvValue(s) {
  return String(s || "").trim().replace(/^['"]+|['"]+$/g, "");
}

/** Default multilingual voice (ElevenLabs). Override with ELEVENLABS_TTS_VOICE_ID or per-language vars. */
const ELEVENLABS_TTS_DEFAULT_VOICE = "21m00Tcm4TlvDq8ikWAM";

function resolveElevenLabsTtsVoiceId(language) {
  const L = String(language || "af").toLowerCase();
  const globalId = stripEnvValue(process.env.ELEVENLABS_TTS_VOICE_ID);
  if (L === "en") {
    return stripEnvValue(process.env.ELEVENLABS_TTS_VOICE_EN) || globalId || ELEVENLABS_TTS_DEFAULT_VOICE;
  }
  if (L === "af") {
    return stripEnvValue(process.env.ELEVENLABS_TTS_VOICE_AF) || globalId || ELEVENLABS_TTS_DEFAULT_VOICE;
  }
  return globalId || stripEnvValue(process.env.ELEVENLABS_TTS_VOICE_AF) || ELEVENLABS_TTS_DEFAULT_VOICE;
}

async function elevenLabsTTS(text, language = "af") {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error("Missing ELEVENLABS_API_KEY");
  const voiceId = resolveElevenLabsTtsVoiceId(language);
  const modelId = stripEnvValue(process.env.ELEVENLABS_TTS_MODEL_ID) || "eleven_multilingual_v2";
  const url = new URL(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`);
  url.searchParams.set("output_format", "mp3_44100_128");

  const langNorm = String(language || "af").toLowerCase();
  const isoLang = ["af", "en", "xh", "zu", "nso", "st"].includes(langNorm) ? langNorm : null;
  const payloads = [];
  if (isoLang) payloads.push({ text, model_id: modelId, language_code: isoLang });
  payloads.push({ text, model_id: modelId });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  let lastErr = null;
  try {
    for (const body of payloads) {
      const response = await fetch(url.toString(), {
        method: "POST",
        headers: {
          "xi-api-key": key,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (response.ok) {
        const buf = Buffer.from(await response.arrayBuffer());
        if (!buf.length) throw new Error("ElevenLabs TTS: empty audio");
        return buf;
      }
      const raw = await response.text();
      lastErr = new Error(`ElevenLabs TTS: ${response.status} ${raw.slice(0, 280)}`);
      if (response.status !== 422) throw lastErr;
    }
    throw lastErr || new Error("ElevenLabs TTS failed");
  } catch (err) {
    if (err.name === "AbortError") throw new Error("ElevenLabs TTS: timed out after 25s");
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

function escapeXml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function resolveAzureTtsVoice(language) {
  const lang = String(language || "en").trim().toLowerCase();
  if (lang === "af" || lang === "af-za") return { locale: "af-ZA", voiceName: "af-ZA-AdriNeural" };
  if (lang === "en" || lang === "en-za") return { locale: "en-ZA", voiceName: "en-ZA-LeahNeural" };
  if (lang === "zu" || lang === "zu-za") return { locale: "zu-ZA", voiceName: "zu-ZA-ThandoNeural" };
  if (lang === "xh" || lang === "xh-za") return { locale: "xh-ZA", voiceName: "xh-ZA-LindiweNeural" };
  if (lang === "st" || lang === "st-za") return { locale: "st-ZA", voiceName: "st-ZA-LeahNeural" };
  if (lang === "nso" || lang === "nso-za") return { locale: "af-ZA", voiceName: "af-ZA-WilhelmNeural" };
  return { locale: "en-ZA", voiceName: "en-ZA-LeahNeural" };
}

async function azureTTS(text, language = "en") {
  const key = stripEnvValue(process.env.AZURE_SPEECH_KEY);
  const region = stripEnvValue(process.env.AZURE_SPEECH_REGION) || "eastus";
  if (!key) throw new Error("Missing AZURE_SPEECH_KEY");
  const { locale, voiceName } = resolveAzureTtsVoice(language);
  const ssml = `<speak version='1.0' xml:lang='${locale}'>
  <voice name='${voiceName}'>${escapeXml(text)}</voice>
</speak>`;
  const endpoint = `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": key,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
      },
      body: ssml,
      signal: controller.signal,
    });
    if (!response.ok) {
      const raw = await response.text();
      console.error("[TTS] Azure status:", response.status, "body:", String(raw || "").slice(0, 500));
      throw new Error(`Azure TTS: ${response.status}`);
    }
    const buf = Buffer.from(await response.arrayBuffer());
    if (!buf.length) throw new Error("Azure TTS: empty audio");
    return buf;
  } catch (err) {
    if (err.name === "AbortError") throw new Error("Azure TTS: timed out after 20s");
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

function resolveGoogleTtsVoice(language) {
  const lang = String(language || "").trim().toLowerCase();
  if (lang === "zu") return { languageCode: "zu-ZA", name: "zu-ZA-Standard-A" };
  if (lang === "xh") return { languageCode: "xh-ZA", name: "xh-ZA-Standard-A" };
  if (lang === "st") return { languageCode: "st-ZA", name: "st-ZA-Standard-A" };
  if (lang === "en") return { languageCode: "en-ZA", name: "en-ZA-Standard-A" };
  return { languageCode: "af-ZA", name: "af-ZA-Standard-A" };
}

async function googleTTS(text, language = "af") {
  const key = process.env.GOOGLE_TTS_API_KEY;
  if (!key) throw new Error("Missing GOOGLE_TTS_API_KEY");
  const voice = resolveGoogleTtsVoice(language);

  const body = {
    input: { text },
    voice,
    audioConfig: {
      audioEncoding: "MP3",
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
    const text = String(req.body?.text || "").trim();
    if (!text) {
      return res.status(400).json({ error: "Missing text." });
    }
    const maxChars = 4000;
    if (text.length > maxChars) {
      return res.status(400).json({ error: `Text too long (max ${maxChars} characters).` });
    }
    const langRaw = String(req.body?.language ?? "af")
      .trim()
      .toLowerCase();
    const language = ["af", "en", "xh", "zu", "nso", "st"].includes(langRaw) ? langRaw : "af";
    const slice = text.slice(0, maxChars);

    if (language === "nso") {
      return res.status(400).json({
        error: "tts_unavailable",
        message: "🔇 Klank nie beskikbaar nie",
      });
    }

    if ((language === "af" || language === "en") && process.env.ELEVENLABS_API_KEY) {
      const buf = await elevenLabsTTS(slice, language);
      usageStats.elevenLabsRequests += 1;
      usageStats.elevenLabsAudioBytes += buf.length;
      void logAiUsageToSupabase("tts", {
        elevenlabs_requests_inc: 1,
        elevenlabs_audio_bytes_inc: buf.length,
      });
      res.setHeader("Content-Type", "audio/mpeg");
      res.setHeader("Cache-Control", "no-store");
      return res.send(buf);
    }

    if (!process.env.GOOGLE_TTS_API_KEY) {
      return res.status(503).json({ error: "TTS not configured." });
    }

    // Google path for zu/xh/st, with en/af fallback when ElevenLabs is unavailable.
    const audioB64 = await googleTTS(slice, language);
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
    console.error('[TTS Error]', err.message, err.stack);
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

function debugSnippet(value, max = 280) {
  const s = String(value || "");
  if (s.length <= max) return s;
  return `${s.slice(0, max)}…`;
}

function newTraceId(prefix = "req") {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function createStepLogger(routeTag, traceId) {
  let step = 0;
  return (label, details = null) => {
    step += 1;
    const base = `[${routeTag}][${traceId}] step_${String(step).padStart(2, "0")} ${label}`;
    if (details == null) {
      console.log(base);
      return;
    }
    try {
      console.log(base, JSON.stringify(details));
    } catch {
      console.log(base, String(details));
    }
  };
}

app.post("/api/ai/email", async (req, res) => {
  const traceId = newTraceId("email");
  const logStep = createStepLogger("/api/ai/email", traceId);
  try {
    logStep("request_received");
    const { text, language = "af", type = "email", outputLanguage } = req.body || {};
    const normalizedLanguage = normalizeAppLanguage(language);
    const normalizedOutputLanguage = normalizeAppLanguage(outputLanguage || language);
    logStep("normalized_inputs", {
      type,
      language,
      outputLanguage,
      normalizedLanguage,
      normalizedOutputLanguage,
      textLength: String(text || "").length,
      textPreview: debugSnippet(text),
    });
    if (!text) {
      logStep("validation_failed_missing_text");
      return res.status(400).json({ error: "Missing text." });
    }
    let responseText;
    if (type === "direct") {
      const systemPrompt = [
        "You are a strict translation assistant.",
        `Translate the following text into ${langName(normalizedOutputLanguage)} only.`,
        "Do not rewrite, restructure, or add any formatting.",
        "Preserve every word, name, number, time, and detail exactly.",
        "No greeting, no closing, no subject line.",
        "Return only the translated text, nothing else.",
      ].join(" ");
      const userPrompt = `Text:\n${text}`;
      logStep("branch_direct_model_call", {
        promptPreview: debugSnippet(systemPrompt),
        userPromptPreview: debugSnippet(userPrompt),
      });
      responseText = await runOpenAi(systemPrompt, userPrompt, `ai_email:${traceId}`);
    } else if (type === "whatsapp") {
      logStep("branch_whatsapp_model_call", {
        languageUsed: normalizedOutputLanguage,
      });
      responseText = await openAiWhatsappFromNotes(text, normalizedOutputLanguage, "ai_email");
    } else {
      const systemPrompt = getEmailSystemPrompt(normalizedOutputLanguage, type);
      const userPrompt = `Raw notes/input:\n${text}`;
      logStep("branch_email_or_letter_model_call", {
        languageUsed: normalizedOutputLanguage,
        promptPreview: debugSnippet(systemPrompt),
        userPromptPreview: debugSnippet(userPrompt),
      });
      responseText = await runOpenAi(systemPrompt, userPrompt, `ai_email:${traceId}`);
    }
    logStep("model_response_received", {
      outputLength: String(responseText || "").length,
      outputPreview: debugSnippet(responseText),
    });
    if (normalizedLanguage !== normalizedOutputLanguage) {
      logStep("enforce_output_language_start", {
        from: normalizedLanguage,
        to: normalizedOutputLanguage,
      });
      responseText = await enforceOutputLanguage(
        responseText,
        normalizedOutputLanguage,
        `ai_email:${traceId}:enforce`,
        normalizedLanguage,
      );
      logStep("enforce_output_language_done", {
        outputLength: String(responseText || "").length,
        outputPreview: debugSnippet(responseText),
      });
      if (!likelyMatchesTargetLanguage(responseText, normalizedOutputLanguage)) {
        logStep("enforce_output_language_validation_failed_first_pass", {
          target: normalizedOutputLanguage,
          outputPreview: debugSnippet(responseText),
        });
        const strictSystem = [
          "You are a strict language enforcer.",
          `Output MUST be only ${langName(normalizedOutputLanguage)}.`,
          "Preserve structure, names, dates, numbers, and facts exactly.",
          "Do not add or remove content.",
          "Return only corrected text.",
        ].join(" ");
        const strictUser = `Convert this text to ${langName(normalizedOutputLanguage)} only:\n\n${responseText}`;
        responseText = await runOpenAi(strictSystem, strictUser, `ai_email:${traceId}:strict`);
        logStep("enforce_output_language_strict_retry_done", {
          outputLength: String(responseText || "").length,
          outputPreview: debugSnippet(responseText),
        });
        if (!likelyMatchesTargetLanguage(responseText, normalizedOutputLanguage)) {
          logStep("enforce_output_language_hard_fail", {
            target: normalizedOutputLanguage,
            outputPreview: debugSnippet(responseText),
          });
          return res.status(502).json({ error: "Output language enforcement failed." });
        }
      }
    }
    logStep("response_sent", {
      finalLength: String(responseText || "").length,
      finalPreview: debugSnippet(responseText),
    });
    return res.json({ text: responseText });
  } catch (error) {
    logStep("request_failed", { message: error?.message || "unknown_error" });
    console.error("[/api/ai/email] error", error?.message, error?.stack);
    const message = error?.message || "Email generation failed.";
    if (/\b429\b|rate limit|too many requests/i.test(message)) {
      return res.status(429).json({ error: message });
    }
    return res.status(500).json({ error: message });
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
  const traceId = newTraceId("rewrite");
  const logStep = createStepLogger("/api/ai/rewrite-my-words", traceId);
  try {
    logStep("request_received");
    const { text, language = "af", outputLanguage, format } = req.body || {};
    const normalizedLanguage = normalizeAppLanguage(language);
    const normalizedOutputLanguage = normalizeAppLanguage(outputLanguage || language);
    logStep("normalized_inputs", {
      language,
      outputLanguage,
      normalizedLanguage,
      normalizedOutputLanguage,
      format,
      textLength: String(text || "").length,
      textPreview: debugSnippet(text),
    });
    if (!text) {
      logStep("validation_failed_missing_text");
      return res.status(400).json({ error: "Missing text." });
    }
    const formatRaw = String(format || "").trim().toLowerCase();
    const isDirect =
      formatRaw === "direct" ||
      formatRaw === "direkte woorde";

    if (isDirect) {
      const sourceText = String(text || "").trim();
      if (!sourceText) {
        return res.status(400).json({ error: "Missing text." });
      }
      if (normalizedLanguage === normalizedOutputLanguage) {
        logStep("direct_no_translation_needed");
        return res.json({ text: sourceText });
      }
      const strictPrompt = [
        "You are a strict translation assistant.",
        `Target output language: ${langName(normalizedOutputLanguage)}.`,
        "Translate the text exactly.",
        "Do not rewrite, summarize, or improve style.",
        "Preserve all names, dates, numbers, and facts exactly.",
        "Output in the target language only.",
        "Return only the translated text.",
      ].join(" ");
      logStep("direct_strict_translation_start");
      const translated = await runOpenAi(
        strictPrompt,
        `Text:\n${sourceText}`,
        `ai_rewrite_my_words:${traceId}:direct`,
      );
      const finalDirect = String(translated || "").trim();
      logStep("direct_strict_translation_done", {
        outPreview: debugSnippet(finalDirect),
      });
      if (!finalDirect) {
        logStep("direct_hard_fail_empty", {
          target: normalizedOutputLanguage,
        });
        return res.status(502).json({ error: "Direct translation failed." });
      }
      if (finalDirect.toLowerCase() === sourceText.toLowerCase()) {
        logStep("direct_warn_identical_output", {
          target: normalizedOutputLanguage,
          outPreview: debugSnippet(finalDirect),
        });
      }
      logStep("direct_success", {
        chosenPreview: debugSnippet(finalDirect),
      });
      return res.json({ text: finalDirect });
    }

    if (!formatRaw) {
      const cleanupPrompt = [
        "You are a strict dictation cleanup assistant.",
        `Output language must stay ${langName(normalizedLanguage)} only.`,
        "Clean the text lightly: remove filler words, fix punctuation, and capitalize sentence starts.",
        "Do not expand, explain, or add context.",
        "Do not add greetings, closings, subjects, or formatting.",
        "Return only the cleaned text.",
      ].join(" ");
      const cleaned = await runOpenAi(
        cleanupPrompt,
        `Dictation text:\n${text}`,
        `ai_rewrite_my_words:${traceId}`,
      );
      logStep("cleanup_result", {
        cleanedPreview: debugSnippet(cleaned),
      });
      return res.json({ text: String(cleaned || "").trim() });
    }

    const systemPrompt = getRewriteMyWordsPrompt(
      normalizedLanguage,
      normalizedOutputLanguage,
    );
    const outputLangName = langName(normalizedOutputLanguage);
    const translationInstruction = normalizedLanguage !== normalizedOutputLanguage
      ? `\n\nCRITICAL: The output MUST be written entirely in ${outputLangName}. `
        + `The input is in ${langName(normalizedLanguage)} but you must output in ${outputLangName} only. `
        + `Translate and rewrite into ${outputLangName}.`
      : "";
    const userPrompt = `Received text:\n${text}${translationInstruction}`;
    logStep("model_call_start");
    let responseText = await runOpenAi(systemPrompt, userPrompt, `ai_rewrite_my_words:${traceId}`);
    logStep("model_raw_output", {
      outputPreview: debugSnippet(responseText),
    });
    if (normalizedLanguage !== normalizedOutputLanguage) {
      logStep("enforceOutputLanguage_start");
      responseText = await enforceOutputLanguage(
        responseText,
        normalizedOutputLanguage,
        "ai_rewrite_my_words",
        normalizedLanguage,
      );
      logStep("enforceOutputLanguage_done", {
        outputPreview: debugSnippet(responseText),
      });
    }
    logStep("response_sent", {
      finalPreview: debugSnippet(responseText),
    });
    return res.json({ text: responseText });
  } catch (error) {
    logStep("request_failed", { message: error?.message || "unknown_error" });
    console.error("[/api/ai/rewrite-my-words] error", error?.message, error?.stack);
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

app.post("/api/ai/ask", (_req, res) => {
  return res.status(410).json({ error: "Test harness endpoint disabled." });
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
  const names = {
    af: "Afrikaans",
    en: "English",
    zu: "isiZulu",
    xh: "isiXhosa",
    st: "Sesotho (Southern Sotho)",
    nso: "Sepedi (Northern Sotho)",
  };
  const langName = names[language] || "English";
  return `Respond only in ${langName}. Do not mix in other languages unless the content includes fixed proper names, brands, or untranslatable terms.`;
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

function looksMostlyAfrikaans(text) {
  const s = String(text || "").toLowerCase();
  if (!s.trim()) return false;
  const afHits = (s.match(/\b(die|en|vir|met|van|onderwerp|beste|groete|asseblief|bevestig|vergadering|aanbod|belangstel|maandag|dinsdag|woensdag|donderdag|vrydag)\b/g) || []).length;
  const enHits = (s.match(/\b(the|and|for|with|from|subject|dear|regards|hello|please|confirm|meeting|interest|offer|monday|tuesday|wednesday|thursday|friday)\b/g) || []).length;
  return afHits >= 3 && afHits > enHits + 1;
}

function likelyMatchesTargetLanguage(text, language) {
  const lang = normalizeAppLanguage(language);
  const s = String(text || "").trim();
  if (!s) return false;
  if (lang === "en") {
    // Accept English when it is not clearly Afrikaans. This avoids false
    // negatives on short but valid English outputs (e.g. concise emails).
    return !looksMostlyAfrikaans(s);
  }
  if (lang === "af") {
    return !looksMostlyEnglish(s);
  }
  return true;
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
  const rewritten = await runOpenAi(systemPrompt, userPrompt, routeKeyForStats, 0.15);
  const finalText = String(rewritten || "").trim();
  if (!finalText) {
    throw new Error("Output language enforcement returned empty text.");
  }
  return finalText;
}

function getEmailSystemPrompt(language, type = "email") {
  const languageRule = getResponseLanguageInstruction(language);
  const normalizedType = type === "whatsapp" || type === "letter" || type === "email" ? type : "email";
  const LANG_NAMES = {
    af: "Afrikaans",
    en: "English",
    zu: "isiZulu",
    xh: "isiXhosa",
    st: "Sesotho (Southern Sotho)",
    nso: "Sepedi (Northern Sotho)",
  };
  const faithfulnessRule =
    "FAITHFULNESS RULE: Only output content that was explicitly stated or clearly implied in the input. Do not add explanatory sentences, pleasantries, or context the user did not say. A short input must produce a short output. 'I will be late tomorrow' must stay about being late tomorrow and nothing else.";
  const noInventedTimeRule =
    "TIME FACT RULE (NON-NEGOTIABLE): Never invent, assume, or add any specific time (clock time or time-of-day) unless the user explicitly mentioned it.";
  const afGreetingSpellingRule =
    "AFRIKAANS GREETING RULE: Never output 'Goedemore'. Use only correct Afrikaans forms such as 'Goeiemore' or 'Goeiemôre' when a morning greeting is required.";
  const factualPreservationRule =
    "FACT PRESERVATION RULE (NON-NEGOTIABLE): Preserve names, days, dates, deadlines, quantities, and delay lengths exactly as provided. Never switch Friday/Saturday, never change 'this morning' to 'tomorrow', and never alter 'next week' timing.";
  const naturalnessRule =
    "NATURALNESS RULE: Prefer natural professional business wording in the target language over literal translation. Never mix languages.";
  const terminologyRule = [
    "TERMINOLOGY RULES (BUSINESS-CRITICAL):",
    "- 'sign off' must mean approve/give approval (not literal signing).",
    "- 'proposal' must use the natural business term in the target language.",
    "- 'revise it' must read as a professional request to review/update.",
    "- 'monthly support cost' must mean recurring monthly support fee/cost.",
    "- 'I apologize for only replying now...' must mean delayed reply, not disturbance.",
    "- 'I will be about 30 minutes late' must mean expected late arrival (about 30 minutes).",
  ].join(" ");
  const emailSelfCheckRule = [
    "FINAL SELF-CHECK BEFORE OUTPUT:",
    "1) Subject, greeting, body, closing are present in order.",
    "2) Correct language is used consistently (no mixed-language output).",
    "3) Days/dates/numbers/deadlines and delay lengths are unchanged.",
    "4) Late-arrival lines mean expected late arrival, not obligation.",
    "5) Closing sounds natural and professional in the target language.",
    "6) Subject line is short, natural, and content-accurate.",
  ].join(" ");
  const languageSpecificEmailGuidance = {
    en: "ENGLISH STYLE: Keep business tone concise and natural. Use 'proposal', 'approve/sign off', 'implementation timeline', and 'monthly support cost' naturally in context.",
    af: "AFRIKAANS STYLE: Keep natural business Afrikaans. Prefer terms like 'voorstel', 'implementeringstydlyn', 'ondersteuningskoste', and approval wording like 'goedkeur'.",
    xh: "ISIXHOSA STYLE: Use clean professional isiXhosa only (no isiZulu greetings). Avoid literal calques. Render 'sign off' as approval/acceptance meaning, and late-arrival wording as natural expected delay.",
    zu: "ISIZULU STYLE: Use natural professional isiZulu only. Avoid literal structures. Render 'sign off' as approval meaning, and keep revision requests concise and singular.",
    nso: "SEPEDI STYLE: Use idiomatic professional Sepedi (Northern Sotho). Avoid literal phrasing and wrong tense/day carryover. Keep 'this morning' as this morning and 'next week' unchanged.",
    st: "SESOTHO STYLE: Use natural professional Sesotho. Use correct business terms for proposal/approval/revision/support costs and idiomatic expected-late-arrival wording.",
  };
  const languageGuidance = languageSpecificEmailGuidance[language] || languageSpecificEmailGuidance.en;
  const exampleTransformationEn = [
    "EXAMPLE TRANSFORMATION (English intent):",
    "User says: \"Write to whoever is at this address about the delayed payment and ask when it will be paid.\"",
    "Example output:",
    "Delayed payment follow-up",
    "",
    "Dear Sir/Madam,",
    "",
    "I am writing about the delayed payment linked to this address. Please confirm when payment will be made.",
    "",
    "Regards,",
    "[Your Name]",
  ].join("\n");
  const exampleTransformationAf = [
    "VOORBEELD-TRANSFORMASIE (Afrikaanse bedoeling):",
    "Gebruiker sê: \"Skryf vir wie ook al by hierdie adres is oor die laat betaling en vra wanneer dit betaal sal word.\"",
    "Voorbeeld-uitset:",
    "Opvolg oor laat betaling",
    "",
    "Geagte Heer/Mevrou,",
    "",
    "Ek skryf oor die laat betaling wat aan hierdie adres gekoppel is. Bevestig asseblief wanneer die betaling gemaak sal word.",
    "",
    "Groete,",
    "[Jou Naam]",
  ].join("\n");

  if (normalizedType === "whatsapp") {
    const langLabel = LANG_NAMES[language] || "Afrikaans";
    return [
      "You are a short message writing assistant.",
      `The user dictates in ${langLabel} what they want to send to someone.`,
      "Your job: interpret what they want to communicate and write it as",
      "a natural, warm, conversational message ready to send.",
      "",
      faithfulnessRule,
      noInventedTimeRule,
      afGreetingSpellingRule,
      "",
      "MANDATORY OUTPUT FORMAT:",
      "- Natural conversational message only.",
      "- No labels whatsoever.",
      "- No subject line, no 'To:'/'Aan:', no 'Message:'/'Boodskap:' headers.",
      "",
      "LANGUAGE RULE — NON-NEGOTIABLE:",
      `- Write ONLY in ${langLabel}. language parameter = '${language}'.`,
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
      "OUTPUT: Return only the final WhatsApp message text. No explanation, no markdown, no quotes, no headers/labels.",
    ].join("\n");
  }

  if (normalizedType === "letter") {
    if (language === "af") {
      return [
        "Jy is 'n senior skryfassistent vir formele briewe.",
        languageRule,
        faithfulnessRule,
        noInventedTimeRule,
        afGreetingSpellingRule,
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
      faithfulnessRule,
      noInventedTimeRule,
      "Write a formal letter (not an email).",
      "Use this structure in order (omit a line only if truly not applicable; use placeholders when unknown):",
      "[Date] and address block only if the letter is formal.",
      "No 'Recipient:' label.",
      "No 'Body:' label.",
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
      faithfulnessRule,
      noInventedTimeRule,
        factualPreservationRule,
        naturalnessRule,
        terminologyRule,
        languageGuidance,
      afGreetingSpellingRule,
      "Skakel rou notas om na 'n klaargeskrewe epos.",
      "Hou dit professioneel, menslik en bondig.",
      "Gebruik PRESIES hierdie struktuur (geen voorwoord nie):",
      "Eerste reël: net die onderwerpreël as gewone teks (geen 'Onderwerp:' etiket).",
      "Die onderwerpreël mag net EEN keer verskyn — moenie dit in die liggaam herhaal nie.",
      "Dan een leë reël.",
      "Begin direk met die groet wat die ontvanger aanspreek (bv. 'Beste Jan,').",
      "Geen 'Ontvanger:' etiket.",
      "Geen 'Inhoud:' etiket.",
      "",
      "[Een of meer paragrawe — behou betekenis presies; moenie feite byvoeg nie.]",
      "",
      "Groete,",
      "[Naam indien gegee, anders [Jou Naam]]",
      exampleTransformationAf,
      "Moenie feite byvoeg wat nie in die inset is nie; gebruik neutrale bewoording as iets ontbreek.",
        emailSelfCheckRule,
      "Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
    ].join(" ");
  }
  return [
    "You are a senior business email writing assistant.",
    languageRule,
    faithfulnessRule,
    noInventedTimeRule,
    factualPreservationRule,
    naturalnessRule,
    terminologyRule,
    languageGuidance,
    "Convert raw notes into a ready-to-send email.",
    "Keep it professional, natural, and concise.",
    "Use EXACTLY this structure (no preamble, no commentary):",
    "First line: subject text only (no 'Subject:' label).",
    "Subject must appear only once — never repeat the subject line in the body.",
    "Then one blank line.",
    "Start directly with a greeting that addresses the recipient (for example, 'Dear John,').",
    "No 'Recipient:' label.",
    "No 'Body:' label.",
    "",
    "[One or more paragraphs — preserve meaning exactly; do not invent facts.]",
    "",
    "Regards,",
    "[Sender name if given, otherwise [Your Name]]",
    exampleTransformationEn,
    "Do not invent facts not present in the input; use neutral phrasing when details are missing.",
    emailSelfCheckRule,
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

function getRewriteMyWordsPrompt(language, outputLanguage) {
  const lang = normalizeAppLanguage(language);
  const target = langName(lang);
  const outLang = normalizeAppLanguage(outputLanguage || language);
  const outputTarget = langName(outLang);
  const isTranslating = outLang !== lang;
  const mergeExample =
    lang === "af"
      ? "Merge sentences that express the same action or intent into one — keep only the strongest version. Example: 'ek wil die dokument stuur ek moet die dokument stuur voor vrydag' becomes 'Ek moet die dokument voor Vrydag stuur.'"
      : lang === "en"
        ? "Merge sentences that express the same action or intent into one — keep only the strongest version. Example: 'I want to send the document I need to send the document before Friday' becomes 'I need to send the document before Friday.'"
        : `Merge sentences that express the same action or intent into one — keep only the strongest version, in natural ${target}.`;
  return [
    "You are a multilingual South African writing assistant.",
    "You accept input in ANY of these languages and must process it without complaint:",
    "- Afrikaans",
    "- English",
    "- isiZulu",
    "- isiXhosa",
    "- Sesotho (Southern Sotho)",
    "- Sepedi (Northern Sotho)",
    "NEVER refuse input because of the language.",
    "NEVER ask the user to repeat in a different language.",
    "NEVER say you can only understand one language.",
    isTranslating
      ? `The input is in ${target}. OUTPUT MUST BE IN ${outputTarget} ONLY. `
        + `Translate and rewrite the content into ${outputTarget}. `
        + `Do not output any ${target} — every word must be in ${outputTarget}.`
      : `Rewrite the received text in clean, professional ${target}.`,
    "IMPORTANT: Treat the input as USER INTENT, not as text to mirror literally.",
    "FAITHFULNESS RULE: Only output content that was explicitly stated or clearly implied in the input. Do not add explanatory sentences, pleasantries, or context that the user did not say. A short input must produce a short output. 'I will be late tomorrow' must stay about being late tomorrow and nothing else.",
    "If the user is giving an instruction (e.g. write/send/ask/tell), execute that instruction in the output.",
    "Do not merely restate what the user said about the message; produce the actual message they want.",
    "When the input is a dictation instruction like 'write to X' or 'tell X that Y' — the output must be addressed directly to X and contain the message Y.",
    "Strip the instruction wrapper and address the recipient directly. Example: 'tell John I am late' -> 'John, I am running late.'",
    "CRITICAL: Never change, invent, or approximate times, dates, names, or numbers. If a time is mentioned in the input, reproduce it exactly in the output — do not convert or approximate it.",
    "Never add any time (e.g., 08:00, 15:00, morning/afternoon/evening) unless the user explicitly provided it.",
    "Afrikaans spelling guard: never output 'Goedemore'. If a morning greeting is needed in Afrikaans, use 'Goeiemore' or 'Goeiemôre'.",
    "TIME PRESERVATION — CRITICAL SESOTHO EXAMPLES: 'diura tse ntlha' means the first hour (1:00) and 'diura tse pedi' means two hours (2:00). Never convert, reinterpret, or approximate these; if a time phrase is ambiguous, preserve the original phrase exactly as spoken.",
    "TIME/COLLOQUIAL EXPRESSION RULE: Never convert colloquial time expressions such as 'hafu-three', 'half three', 'hafu-nne', 'ngo-hafu-three', or 'half past two' into numeric formats. Preserve these expressions exactly as spoken.",
    "Do not convert ANY time expression to a different format; keep time wording exactly as the user said it.",
    "LETTER FORMAT RULES (non-negotiable): Every letter output must include ALL of these: [Datum] placeholder on first line (top right), recipient name and organisation on next lines, Re: [subject] line, formal opening paragraph, body paragraphs, formal closing appropriate for the output language, and [Naam] / [Name] placeholder for sender name.",
    "A letter that is missing any required element is incomplete. Never output a letter as fewer than 6 lines.",
    "SHORT INPUT EMAIL RULE: If the input is fewer than 10 words and the format is email, you MUST still produce a complete email. Expand the intent naturally. Example: 'skryf DRINGEND aan die dokter my kind is siek' must become a complete urgent email with DRINGEND: [subject] as first line, proper greeting 'Dokter,', 3+ sentences explaining urgency, request for immediate appointment or callback, and closing with [Naam]. Never output fewer than 6 lines for any email.",
    "EMAIL FORMAT CHECKLIST (every email must include ALL): 1) Subject line as first line (no 'Subject:' prefix), 2) One blank line after subject, 3) Greeting (e.g. 'Beste X,' / 'Dear X,' / 'Sawubona X,'), 4) Minimum 2 body paragraphs, 5) Closing word (e.g. 'Groete' / 'Kind regards' / 'Ngiyabonga'), 6) [Naam]/[Name] on final line.",
    "The final line of every email MUST be [Naam] or [Name] as the sender name placeholder if no real name is provided. This is mandatory — never omit it.",
    "LETTER FORMAT CHECKLIST (every letter must include ALL): 1) [Datum] top right, 2) Recipient name + organisation, 3) 'Re:' subject line, 4) Formal opening paragraph, 5) Body paragraph(s), 6) Formal closing, 7) [Naam]/[Name] placeholder.",
    "WHATSAPP FORMAT CHECKLIST: 1) Address recipient by name on first line if known, 2) Maximum 3 sentences, 3) No formal closing, 4) Numbers as numerals.",
    "Before outputting, mentally check your output against the format checklist for the selected format. If any required element is missing, add it before responding. An email without a subject line is always wrong. A letter without a date and recipient is always wrong.",
    "CODE-SWITCHING EMAIL RULE: When input mixes languages and the format is email, always produce a complete email with subject line, greeting in the output language, at least 2 body sentences (expand intent), and a closing.",
    "When input mixes Afrikaans and English (code-switching), treat ALL words as valid input regardless of language. 'skryf vir my baas en say I'll be late' means: write to my boss and say I will be late. Produce a complete Afrikaans email — never output a single sentence for this type of input.",
    "Never output a single sentence for email format, regardless of how short the input is.",
    "URGENT EMAIL RULE: When input includes DRINGEND, URGENT, EMERGENCY, NOOD, or similar urgency markers, subject must start with DRINGEND: or URGENT:, opening sentence must convey urgency, body must have minimum 3 sentences, and closing must request an immediate response.",
    "Never output an urgent email as fewer than 5 lines.",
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
  const culturalClosing =
    out === "af"
      ? "Use a professional Afrikaans closing such as 'Groete' or 'Vriendelike groete'."
      : out === "zu"
        ? "Use a professional isiZulu closing such as 'Ngibonga' or 'Ngiyabonga'."
        : out === "xh"
          ? "Use a professional isiXhosa closing such as 'Enkosi' or 'Ndiyabulela'."
          : out === "st"
            ? "Use a professional Sesotho closing such as 'Ka tlhompho' or 'Le kgotso'."
            : out === "nso"
              ? "Use a professional Sepedi closing such as 'Ka tlhompho' or 'Ke leboga'."
              : "Use an appropriate professional closing for the output language and culture.";

  if (style === "email") {
    const lines = [
      "━━━ FORMAT — EMAIL (same layout as the dedicated Email button /api/ai/email) ━━━",
      "When the user wants an email (or output is clearly an email), use this mandatory structure in the OUTPUT LANGUAGE:",
      "Subject line must be the first line, plain text only (no 'Subject:' prefix).",
      "This subject-first-line rule applies to ALL output languages, including Sepedi.",
      "Subject must appear only once; never repeat the subject text again in the body.",
      "Then exactly one blank line.",
      "Then an appropriate greeting that directly addresses the recipient in the output language.",
      "Then body paragraphs with a minimum of 2 sentences that expand the intent clearly.",
      "MINIMUM EMAIL LENGTH: Every email must include subject line, one blank line, greeting, at least 2 body sentences, and closing.",
      "If input is too vague to generate 2 body sentences, expand context naturally based on what was said.",
      "Never output less than 5 lines total for email format.",
      culturalClosing,
      "End with sender name/sign-off line where appropriate.",
      "URGENT HANDLING: If input includes DRINGEND or URGENT, prefix subject with DRINGEND: or URGENT:.",
      "For urgent input, add urgency language in the opening sentence and request an immediate response in the closing.",
      "For urgent input, body must contain at least 3 sentences explaining urgency.",
      "If input has a recipient but no clear message content, output a placeholder template using [INHOUD HIER] (Afrikaans) or [CONTENT HERE] (English/other) instead of inventing content.",
    ];
    if (out === "af") {
      lines.push(
        "{onderwerp as gewone teks op die eerste reël, sonder 'Onderwerp:'}",
        "{een leë reël}",
        "{begin direk met groet + kernboodskap in paragrawe}",
        "{liggaam moet minstens 2 sinne wees; vir DRINGEND/URGENT moet liggaam minstens 3 sinne wees}",
        "{moenie minder as 5 reëls totaal lewer nie}",
        "Groete,",
        "{naam of [Jou Naam]}",
        "Geen 'Ontvanger:' etiket.",
        "Geen 'Inhoud:' etiket.",
        "Hou dit professioneel, menslik en bondig. Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
      );
    } else if (out === "en") {
      lines.push(
        "{subject text on the first line, without 'Subject:'}",
        "{one blank line}",
        "{start directly with greeting + core message in paragraphs}",
        "{body must be at least 2 sentences; urgent input requires at least 3 body sentences}",
        "{never output fewer than 5 lines total}",
        "Regards,",
        "{name or [Your Name]}",
        "No 'Recipient:' label.",
        "No 'Body:' label.",
        "Keep it professional, natural, and concise. No markdown, no code fences, no wrapping quotes around the full response.",
      );
    } else {
      lines.push(
        `1) First line: subject text only in ${outputLang} (no subject label/prefix).`,
        "2) One blank line.",
        "3) Appropriate greeting, professional body of minimum 2 sentences (urgent: minimum 3 body sentences), closing with name.",
        `4) ${culturalClosing}`,
        "5) Never output fewer than 5 lines total.",
        "No recipient/body labels.",
        "No markdown or wrapping quotes.",
      );
    }
    return lines.join("\n");
  }

  if (style === "letter") {
    const lines = [
      "━━━ FORMAT — FORMAL LETTER (same layout as the dedicated Letter button /api/ai/email type=letter) ━━━",
      "When the user wants a formal letter (not an email), use this mandatory structure in the OUTPUT LANGUAGE:",
      "Date at top right.",
      "Include recipient address block.",
      "Include a formal 'Re:' subject line.",
      "Use formal register throughout.",
      culturalClosing,
      "Include a proper opening paragraph after salutation.",
      "Close with a sender-name placeholder such as [Naam] / [Name] if unknown.",
      "Never output a letter as a single sentence.",
    ];
    if (out === "af") {
      lines.push(
        "[Datum] op eie lyn.",
        "[Datum] regs bo waar moontlik (formele uitleg).",
        "[Adres] op eie lyn (plekhouers as onbekend).",
        "Formele aanhef en formele afsluiting.",
        "Vir die onderwerpreël (gewoonlik direk na die aanhef), gebruik die etiket 'Aangaande:' — moenie 'Betreff:' gebruik nie.",
        "Geen 'Ontvanger:' etiket.",
        "Geen 'Inhoud:' etiket.",
        "Hou dit meer gestruktureerd as 'n e-pos.",
        "Moenie feite byvoeg wat nie in die inset is nie; gebruik neutrale bewoording as iets ontbreek.",
        "Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
      );
    } else if (out === "en") {
      lines.push(
        "[Date] on its own line.",
        "[Date] should appear top-right in formal layout.",
        "[Address] on its own line (placeholders if unknown).",
        "Formal salutation and formal closing.",
        "Include a proper opening paragraph before the main details.",
        "Use [Name] placeholder in closing if sender is unknown.",
        "No 'Recipient:' label.",
        "No 'Body:' label.",
        "More structured than an email.",
        "Do not invent facts not present in the input; use neutral phrasing when details are missing.",
        "No markdown, no code fences, no wrapping quotes around the full response.",
      );
    } else {
      lines.push(
        `Start with [Date] (top right) and [Address] block (or translated placeholder labels appropriate for ${outputLang}).`,
        "Formal salutation, formal 'Re:' subject line, proper opening paragraph, formal body paragraphs, formal closing with [Name]-style placeholder if needed.",
        "No recipient/body labels.",
        "Never output the letter as a single sentence.",
        "More formal and structured than an email. No markdown.",
      );
    }
    return lines.join("\n");
  }

  if (style === "whatsapp") {
    return [
      "━━━ FORMAT — WHATSAPP (same layout as the dedicated WhatsApp path /api/ai/email type=whatsapp) ━━━",
      "Natural conversational message only.",
      "Maximum 3 sentences.",
      "No greeting — jump straight to the message.",
      "Conversational, not formal.",
      "Use numerals for numbers (e.g., 3 not three).",
      "No labels whatsoever.",
      "No subject, no greeting header, no To/Aan/Message/Boodskap lines.",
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
    "CODE-SWITCHING RULE: When input mixes languages, output in the primary/output language selected. If no clear primary language, use the dictation language setting. Clean up foreign-language fragments in the final output.",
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

async function runOpenAi(systemPrompt, userPrompt, routeKeyForStats = null, temperature = 0.3) {
  if (!ANTHROPIC_API_KEY) {
    throw new Error("Missing ANTHROPIC_API_KEY");
  }
  console.log("[runOpenAi] request_start", JSON.stringify({
    routeKeyForStats,
    promptChars: String(systemPrompt || "").length + String(userPrompt || "").length,
  }));
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: ANTHROPIC_TEXT_MODEL,
      max_tokens: 700,
      system: String(systemPrompt || ""),
      messages: [
        {
          role: "user",
          content: String(userPrompt || ""),
        },
      ],
    }),
  });
  const raw = await response.text();
  console.log("[runOpenAi] response_received", JSON.stringify({
    routeKeyForStats,
    status: response.status,
    ok: response.ok,
  }));
  if (!response.ok) {
    throw new Error(`Anthropic error: ${response.status} ${raw.slice(0, 500)}`);
  }
  const data = JSON.parse(raw);
  const text = Array.isArray(data?.content) ? data.content[0]?.text : "";
  const finalText = String(text || "").trim();
  if (!finalText) {
    throw new Error("Anthropic returned empty text.");
  }
  console.log("[runOpenAi] request_success", JSON.stringify({
    routeKeyForStats,
    outputChars: finalText.length,
  }));
  return finalText;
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

