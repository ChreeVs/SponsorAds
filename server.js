const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { AsyncLocalStorage } = require("async_hooks");

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 4173);
const ENV_FILE = path.join(ROOT, ".env");
const env = { ...loadEnv(ENV_FILE), ...process.env };
const API_VERSION = env.META_API_VERSION || "v21.0";
const GRAPH_BASE = `https://graph.facebook.com/${API_VERSION}`;
const LOG_DIR = path.join(ROOT, "logs");
const SESSION_COOKIE = "sponsorads_sid";
const DEFAULT_LOGIN_SCOPES = [
  "ads_management",
  "ads_read",
  "business_management",
  "pages_show_list",
  "pages_read_engagement",
  "instagram_basic"
].join(",");
const pendingAuthStates = new Map();
const authSessions = new Map();
const authContext = new AsyncLocalStorage();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8"
};

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};

  return fs.readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .reduce((acc, line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return acc;
      const separator = trimmed.indexOf("=");
      if (separator === -1) return acc;
      const key = trimmed.slice(0, separator).trim();
      const value = trimmed.slice(separator + 1).trim();
      acc[key] = value;
      return acc;
    }, {});
}

function writeEnvValues(updates) {
  const lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/) : [];
  const pending = new Map(Object.entries(updates));
  const nextLines = lines.map((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (!match || !pending.has(match[1])) return line;
    const key = match[1];
    const value = pending.get(key);
    pending.delete(key);
    return `${key}=${value}`;
  });

  for (const [key, value] of pending) nextLines.push(`${key}=${value}`);
  fs.writeFileSync(ENV_FILE, `${nextLines.join("\n").replace(/\n+$/g, "")}\n`, "utf8");
  Object.assign(env, updates);
}

function parseNamedIds(value) {
  if (!value) return [];
  return value.split(",").map((item) => {
    const [label, id] = item.split(":");
    return { label: label.trim(), id: id.trim() };
  }).filter((item) => item.label && item.id);
}

function normalizeAllowedList(value) {
  if (!value) return [];
  const values = Array.isArray(value) ? value : String(value).split("|");
  return values.map((item) => String(item).trim()).filter(Boolean);
}

function parseAccountSourceMap(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

    return Object.entries(parsed).reduce((acc, [key, mapping]) => {
      if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) return acc;
      const normalizedKey = normalizeName(key);
      if (!normalizedKey) return acc;
      acc[normalizedKey] = {
        facebook: normalizeAllowedList(mapping.facebook || mapping.facebookPages || mapping.fb),
        instagram: normalizeAllowedList(mapping.instagram || mapping.instagramAccounts || mapping.ig)
      };
      return acc;
    }, {});
  } catch {
    return {};
  }
}

const ACCOUNT_SOURCE_MAP = parseAccountSourceMap(env.META_ACCOUNT_SOURCE_MAP);

function json(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(body);
}

function envValue(key) {
  const value = env[key] || "";
  return value && !/^your_/i.test(value) ? value : "";
}

function token() {
  return authContext.getStore()?.accessToken || envToken();
}

function envToken() {
  return envValue("META_ACCESS_TOKEN");
}

function hasEnvToken() {
  return Boolean(envToken());
}

function publicBaseUrl(req) {
  return `${req.headers["x-forwarded-proto"] || "http"}://${req.headers.host}`;
}

function parseCookies(req) {
  return String(req.headers.cookie || "")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce((acc, part) => {
      const separator = part.indexOf("=");
      if (separator === -1) return acc;
      const key = decodeURIComponent(part.slice(0, separator));
      acc[key] = decodeURIComponent(part.slice(separator + 1));
      return acc;
    }, {});
}

function requestIsHttps(req) {
  return req.socket.encrypted || String(req.headers["x-forwarded-proto"] || "").split(",")[0] === "https";
}

function sessionFromRequest(req) {
  const sessionId = parseCookies(req)[SESSION_COOKIE];
  if (!sessionId) return null;
  const session = authSessions.get(sessionId);
  if (!session) return null;
  if (session.expiresAt && Date.parse(session.expiresAt) <= Date.now()) {
    authSessions.delete(sessionId);
    return null;
  }
  return { id: sessionId, ...session };
}

function setSessionCookie(res, req, sessionId, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(sessionId)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`
  ];
  if (requestIsHttps(req)) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

function clearSessionCookie(res, req) {
  setSessionCookie(res, req, "", 0);
}

function writeAuthSession(res, req, session) {
  const sessionId = crypto.randomBytes(32).toString("hex");
  authSessions.set(sessionId, session);
  const expiresInSeconds = session.expiresAt
    ? Math.max(60, Math.floor((Date.parse(session.expiresAt) - Date.now()) / 1000))
    : 60 * 60 * 24 * 30;
  setSessionCookie(res, req, sessionId, expiresInSeconds);
}

function clearAuthSession(req, res) {
  const session = sessionFromRequest(req);
  if (session?.id) authSessions.delete(session.id);
  clearSessionCookie(res, req);
}

function requestAuthStore(req) {
  const session = sessionFromRequest(req);
  return {
    session,
    accessToken: session?.accessToken || envToken() || ""
  };
}

function isLocalRequest(req) {
  const host = String(req.headers.host || "").toLowerCase();
  return host === "localhost"
    || host.startsWith("localhost:")
    || host === "127.0.0.1"
    || host.startsWith("127.0.0.1:")
    || host === "[::1]"
    || host.startsWith("[::1]:");
}

function loginRedirectUri(req) {
  return envValue("META_LOGIN_REDIRECT_URI") || `${publicBaseUrl(req)}/auth/callback`;
}

function loginScopes() {
  return envValue("META_LOGIN_SCOPES") || DEFAULT_LOGIN_SCOPES;
}

function loginUrl(req) {
  const appId = envValue("META_APP_ID");
  if (!appId) return "";
  const hasAppSecret = Boolean(envValue("META_APP_SECRET"));
  const state = crypto.randomBytes(18).toString("hex");
  pendingAuthStates.set(state, Date.now());

  const url = new URL(`https://www.facebook.com/${API_VERSION}/dialog/oauth`);
  url.searchParams.set("client_id", appId);
  url.searchParams.set("redirect_uri", loginRedirectUri(req));
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", hasAppSecret ? "code" : "token");
  url.searchParams.set("auth_type", "rerequest");
  if (hasAppSecret && envValue("META_LOGIN_CONFIG_ID")) {
    url.searchParams.set("config_id", envValue("META_LOGIN_CONFIG_ID"));
  } else {
    url.searchParams.set("scope", loginScopes());
  }
  return url.toString();
}

function authStatus(req) {
  const session = sessionFromRequest(req);
  const user = session?.user || null;
  const loginConfigured = Boolean(envValue("META_APP_ID") && envValue("META_APP_SECRET"));
  return {
    loginConfigured,
    loginUrl: loginConfigured ? "/auth/facebook" : "",
    loggedIn: Boolean(session?.accessToken),
    hasFallbackToken: hasEnvToken(),
    canUseMeta: Boolean(session?.accessToken || envToken()),
    tokenSource: session?.accessToken ? "facebook_login" : hasEnvToken() ? "env" : "missing",
    user,
    expiresAt: session?.expiresAt || null,
    appId: envValue("META_APP_ID") || null,
    hasAppSecret: Boolean(envValue("META_APP_SECRET")),
    apiVersion: API_VERSION,
    loginMode: envValue("META_APP_SECRET") ? "server" : "client",
    redirectUri: loginRedirectUri(req)
  };
}

async function oauthGet(params) {
  const url = new URL(`${GRAPH_BASE}/oauth/access_token`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  });

  const response = await fetch(url);
  const payload = await response.json();
  if (!response.ok || payload.error) {
    const error = new Error(payload.error?.message || `Errore login Meta ${response.status}`);
    error.status = response.status;
    error.meta = payload.error || payload;
    throw error;
  }
  return payload;
}

async function exchangeCodeForToken(code, redirectUri) {
  const shortToken = await oauthGet({
    client_id: envValue("META_APP_ID"),
    client_secret: envValue("META_APP_SECRET"),
    redirect_uri: redirectUri,
    code
  });

  try {
    return await oauthGet({
      grant_type: "fb_exchange_token",
      client_id: envValue("META_APP_ID"),
      client_secret: envValue("META_APP_SECRET"),
      fb_exchange_token: shortToken.access_token
    });
  } catch {
    return shortToken;
  }
}

function html(res, statusCode, body) {
  res.writeHead(statusCode, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(body);
}

function redirect(res, location) {
  res.writeHead(302, {
    location,
    "cache-control": "no-store"
  });
  res.end();
}

function clientTokenCallbackHtml() {
  return `
    <!doctype html>
    <html lang="it">
      <meta charset="utf-8">
      <body style="font-family:system-ui;background:#080907;color:#f2eedf;padding:32px">
        <h1>Completo il login Facebook...</h1>
        <p id="message">Sto salvando l'accesso su questo PC.</p>
        <script>
          const message = document.querySelector("#message");
          const params = new URLSearchParams(window.location.hash.slice(1));
          const accessToken = params.get("access_token");
          const state = params.get("state");
          const expiresIn = params.get("expires_in");
          const error = params.get("error_description") || params.get("error_message") || params.get("error");

          async function finishLogin() {
            if (error) throw new Error(error);
            if (!accessToken) throw new Error("Facebook non ha restituito un token valido.");
            const response = await fetch("/auth/client-token", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ accessToken, state, expiresIn })
            });
            const payload = await response.json();
            if (!response.ok || payload.error) throw new Error(payload.error || "Login non completato.");
            window.location.replace("/?login=ok");
          }

          finishLogin().catch((loginError) => {
            message.textContent = loginError.message;
            const link = document.createElement("a");
            link.href = "/";
            link.textContent = "Torna al tool";
            link.style.color = "#f0c04d";
            document.body.appendChild(document.createElement("p")).appendChild(link);
          });
        </script>
      </body>
    </html>
  `;
}

function escapeText(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function safeError(error) {
  return {
    message: error.message,
    status: error.status || null,
    meta: error.meta || null,
    stack: error.stack || null
  };
}

function metaErrorMessage(payload, fallback) {
  const meta = payload?.error || null;
  if (meta?.error_subcode === 1885183) {
    return "Meta rifiuta la creazione dell'inserzione perche l'app Meta e in modalita sviluppo. Per creare inserzioni reali, l'app deve essere pubblica/Live e usare un dominio HTTPS configurato.";
  }
  return meta?.message || fallback;
}

function writeErrorLog(context, error) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const date = new Date();
    const fileName = `errors-${date.toISOString().slice(0, 10)}.log`;
    const filePath = path.join(LOG_DIR, fileName);
    const entry = {
      time: date.toISOString(),
      context,
      error: safeError(error)
    };
    fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, "utf8");
    return path.relative(ROOT, filePath).replace(/\\/g, "/");
  } catch (logError) {
    console.error("Impossibile scrivere il log errore", logError);
    return null;
  }
}

async function graph(pathname, params = {}, accessToken = token()) {
  if (!accessToken) {
    const error = new Error("Accedi con Facebook prima di continuare.");
    error.status = 400;
    throw error;
  }

  const url = new URL(`${GRAPH_BASE}/${pathname.replace(/^\//, "")}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  });
  url.searchParams.set("access_token", accessToken);

  const response = await fetch(url);
  const payload = await response.json();

  if (!response.ok || payload.error) {
    const error = new Error(metaErrorMessage(payload, `Errore Meta API ${response.status}`));
    error.status = response.status;
    error.meta = payload.error || payload;
    throw error;
  }

  return payload;
}

async function graphPost(pathname, params = {}, accessToken = token()) {
  if (!accessToken) {
    const error = new Error("Accedi con Facebook prima di continuare.");
    error.status = 400;
    throw error;
  }

  const url = new URL(`${GRAPH_BASE}/${pathname.replace(/^\//, "")}`);
  const body = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      body.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
    }
  });
  body.set("access_token", accessToken);

  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body
  });
  const payload = await response.json();

  if (!response.ok || payload.error) {
    const error = new Error(metaErrorMessage(payload, `Errore Meta API ${response.status}`));
    error.status = response.status;
    error.meta = payload.error || payload;
    throw error;
  }

  return payload;
}

function pageTokenForId(pageId) {
  const page = parseNamedIds(env.META_FACEBOOK_PAGES).find((item) => item.id === pageId);
  if (!page) return null;
  return env[`META_PAGE_ACCESS_TOKEN_${page.label}`] || null;
}

function pageTokenForInstagramId(instagramId) {
  const instagram = parseNamedIds(env.META_INSTAGRAM_ACCOUNTS).find((item) => item.id === instagramId);
  if (!instagram) return null;
  return env[`META_PAGE_ACCESS_TOKEN_${instagram.label}`] || null;
}

function pageForInstagramId(instagramId) {
  const instagram = parseNamedIds(env.META_INSTAGRAM_ACCOUNTS).find((item) => item.id === instagramId);
  if (!instagram) return null;
  return parseNamedIds(env.META_FACEBOOK_PAGES).find((item) => item.label === instagram.label) || null;
}

async function pageTokenForAnyPage(pageId) {
  return pageTokenForId(pageId) || await dynamicPageTokenForId(pageId);
}

async function pageIdForInstagram(instagramId, fallbackPageId) {
  const configuredPage = pageForInstagramId(instagramId);
  if (configuredPage?.id) return configuredPage.id;
  if (fallbackPageId) return fallbackPageId;

  try {
    const instagram = await graph(`/${instagramId}`, { fields: "connected_page{id,name}" });
    if (instagram.connected_page?.id) return instagram.connected_page.id;
  } catch {
    // Some IG accounts do not expose connected_page directly to the token.
  }

  return await pageIdFromLoginPagesForInstagram(instagramId);
}

async function pageIdFromLoginPagesForInstagram(instagramId) {
  if (!instagramId) return null;
  try {
    const payload = await graph("/me/accounts", {
      fields: "id,name,instagram_business_account{id,username,name}",
      limit: "100"
    });
    const page = (payload.data || []).find((item) => item.instagram_business_account?.id === instagramId);
    return page?.id || null;
  } catch {
    return null;
  }
}

async function dynamicPageTokenForId(pageId) {
  if (!pageId) return null;
  try {
    const page = await graph(`/${pageId}`, { fields: "access_token" });
    return page.access_token || null;
  } catch {
    return null;
  }
}

function configuredSources() {
  return {
    facebookPages: parseNamedIds(env.META_FACEBOOK_PAGES),
    instagramAccounts: parseNamedIds(env.META_INSTAGRAM_ACCOUNTS)
  };
}

function emptySources(note, mode = "account") {
  return {
    facebookPages: [],
    instagramAccounts: [],
    mode,
    note
  };
}

function dedupeById(items) {
  return Array.from(new Map(items.filter((item) => item.id).map((item) => [item.id, item])).values());
}

function normalizeBusinessPage(page, sourceType) {
  return {
    id: page.id,
    label: page.name || page.username || page.id,
    name: page.name || page.username || "",
    username: page.username || "",
    sourceType
  };
}

function normalizeName(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function sourceAliases(source) {
  return [source.id, source.label, source.name, source.username, source.pageName]
    .map((value) => normalizeName(value))
    .filter(Boolean);
}

function accountSourceMapKeys(account) {
  return [
    account?.id,
    account?.account_id,
    account?.account_id ? `act_${account.account_id}` : "",
    account?.name
  ].map((value) => normalizeName(value)).filter(Boolean);
}

function sourceMapForAccount(account) {
  return accountSourceMapKeys(account)
    .map((key) => ACCOUNT_SOURCE_MAP[key])
    .find(Boolean) || null;
}

function matchesAllowedSource(source, allowedValues) {
  const aliases = sourceAliases(source);
  return allowedValues.some((value) => {
    const allowed = normalizeName(value);
    if (!allowed) return false;
    return aliases.some((alias) => {
      if (alias === allowed) return true;
      return allowed.includes(" ") && (alias.includes(allowed) || allowed.includes(alias));
    });
  });
}

function filterSourcesByMap(sources, allowedValues) {
  const allowed = normalizeAllowedList(allowedValues);
  if (!allowed.length) return [];
  return sources.filter((source) => matchesAllowedSource(source, allowed));
}

function graphLookupValue(value) {
  const raw = String(value || "").trim().replace(/^@/, "");
  if (!raw) return "";

  try {
    const url = new URL(raw);
    const segment = url.pathname.split("/").filter(Boolean)[0];
    return segment ? segment.replace(/^@/, "") : "";
  } catch {
    return raw;
  }
}

function normalizeBusinessInstagram(page, sourceType) {
  const instagram = page.instagram_business_account;
  if (!instagram?.id) return null;
  return {
    id: instagram.id,
    label: instagram.username || instagram.name || page.name || instagram.id,
    name: instagram.name || instagram.username || "",
    pageId: page.id,
    pageName: page.name || "",
    sourceType
  };
}

function normalizeDirectInstagram(instagram, sourceType) {
  if (!instagram?.id) return null;
  return {
    id: instagram.id,
    label: instagram.username || instagram.name || instagram.id,
    name: instagram.name || instagram.username || "",
    pageId: instagram.connected_page?.id || "",
    pageName: instagram.connected_page?.name || "",
    sourceType
  };
}

async function listBusinessPages(businessId, edge, sourceType) {
  const payload = await graph(`/${businessId}/${edge}`, {
    fields: "id,name,username,instagram_business_account{id,username,name}",
    limit: "100"
  });
  const pages = payload.data || [];
  return {
    facebookPages: pages.map((page) => normalizeBusinessPage(page, sourceType)),
    instagramAccounts: pages.map((page) => normalizeBusinessInstagram(page, sourceType)).filter(Boolean)
  };
}

async function listBusinessInstagramAccounts(businessId, edge, sourceType) {
  const payload = await graph(`/${businessId}/${edge}`, {
    fields: "id,username,name,connected_page{id,name}",
    limit: "100"
  });
  return (payload.data || []).map((instagram) => normalizeDirectInstagram(instagram, sourceType)).filter(Boolean);
}

function isUnsupportedGraphEdgeError(error) {
  const message = String(error?.message || "");
  return String(error?.meta?.code || "") === "100"
    && /tried accessing nonexisting field/i.test(message);
}

function pushReadableEdgeError(errors, edge, error) {
  if (isUnsupportedGraphEdgeError(error)) return;
  errors.push(`${edge}: ${error.message}`);
}

async function listLoginAccessibleSources(accountName) {
  try {
    const payload = await graph("/me/accounts", {
      fields: "id,name,username,access_token,instagram_business_account{id,username,name}",
      limit: "100"
    });
    const pages = payload.data || [];
    const facebookPages = dedupeById(pages.map((page) => normalizeBusinessPage(page, "login_page")));
    const instagramAccounts = dedupeById(pages.map((page) => normalizeBusinessInstagram(page, "login_page")).filter(Boolean));

    if (!facebookPages.length && !instagramAccounts.length) {
      return emptySources(
        "Questo account non espone un Business Manager collegato e il login Facebook non restituisce pagine/Instagram assegnati.",
        "login"
      );
    }

    return {
      facebookPages,
      instagramAccounts,
      mode: "login",
      business: null,
      note: `Meta non espone il Business Manager di ${accountName}. Mostro le fonti autorizzate dal login Facebook.`
    };
  } catch (error) {
    return emptySources(
      `Questo account non espone un Business Manager collegato e non riesco a leggere le fonti del login Facebook: ${error.message}`,
      "login"
    );
  }
}

async function resolveManualMappedSources(sourceMap) {
  const collected = { facebookPages: [], instagramAccounts: [] };
  const errors = [];

  for (const value of sourceMap.facebook) {
    const lookup = graphLookupValue(value);
    if (!lookup) continue;

    try {
      const page = await graph(`/${lookup}`, {
        fields: "id,name,username,instagram_business_account{id,username,name}"
      });
      collected.facebookPages.push(normalizeBusinessPage(page, "manual_map"));
      const instagram = normalizeBusinessInstagram(page, "manual_map");
      if (instagram) collected.instagramAccounts.push(instagram);
    } catch (error) {
      errors.push(`${value}: ${error.message}`);
    }
  }

  for (const value of sourceMap.instagram) {
    const lookup = graphLookupValue(value);
    const alreadyFound = collected.instagramAccounts.some((source) => matchesAllowedSource(source, [lookup]));
    if (!lookup || alreadyFound || !/^\d+$/.test(lookup)) continue;

    try {
      const instagram = await graph(`/${lookup}`, {
        fields: "id,username,name,connected_page{id,name}"
      });
      const normalized = normalizeDirectInstagram(instagram, "manual_map");
      if (normalized) collected.instagramAccounts.push(normalized);
    } catch (error) {
      errors.push(`${value}: ${error.message}`);
      const page = collected.facebookPages[0] || null;
      collected.instagramAccounts.push({
        id: lookup,
        label: value,
        name: value,
        pageId: page?.id || "",
        pageName: page?.name || page?.label || "",
        sourceType: "manual_map_fallback"
      });
    }
  }

  return {
    facebookPages: filterSourcesByMap(dedupeById(collected.facebookPages), sourceMap.facebook),
    instagramAccounts: filterSourcesByMap(dedupeById(collected.instagramAccounts), sourceMap.instagram),
    errors
  };
}

async function listSourcesForBusiness(businessId) {
  if (!businessId) return emptySources("Business Manager non selezionato.");

  try {
    const business = await graph(`/${businessId}`, { fields: "id,name" });
    const collected = { facebookPages: [], instagramAccounts: [] };
    const errors = [];
    for (const [edge, sourceType] of [["owned_pages", "business_owned"], ["client_pages", "business_client"]]) {
      try {
        const sources = await listBusinessPages(businessId, edge, sourceType);
        collected.facebookPages.push(...sources.facebookPages);
        collected.instagramAccounts.push(...sources.instagramAccounts);
      } catch (error) {
        pushReadableEdgeError(errors, edge, error);
      }
    }
    for (const [edge, sourceType] of [["owned_instagram_accounts", "business_owned"], ["client_instagram_accounts", "business_client"]]) {
      try {
        collected.instagramAccounts.push(...await listBusinessInstagramAccounts(businessId, edge, sourceType));
      } catch (error) {
        pushReadableEdgeError(errors, edge, error);
      }
    }

    const facebookPages = dedupeById(collected.facebookPages);
    const instagramAccounts = dedupeById(collected.instagramAccounts);
    if (!facebookPages.length && !instagramAccounts.length) {
      return emptySources(
        errors.length ? `Meta non ha restituito pagine dal business: ${errors.join(" | ")}` : "Nessuna pagina trovata per questo Business Manager.",
        "business"
      );
    }

    return {
      facebookPages,
      instagramAccounts,
      mode: "business",
      business,
      note: `Fonti prese dal Business Manager ${business.name || businessId}.`
    };
  } catch (error) {
    return emptySources(`Non riesco a leggere il Business Manager: ${error.message}`);
  }
}

async function listSourcesForAdAccount(accountId) {
  if (!accountId) return { ...configuredSources(), mode: "configured", note: "Account pubblicitario non selezionato." };

  try {
    const account = await graph(`/${accountId}`, { fields: "id,account_id,name,business{id,name}" });
    const businessId = account.business?.id;
    const sourceMap = sourceMapForAccount(account);
    if (!businessId) {
      if (sourceMap) {
        const manualSources = await resolveManualMappedSources(sourceMap);
        const missing = [];
        if (sourceMap.facebook.length && !manualSources.facebookPages.length) missing.push("Facebook");
        if (sourceMap.instagram.length && !manualSources.instagramAccounts.length) missing.push("Instagram");

        if (!manualSources.facebookPages.length && !manualSources.instagramAccounts.length) {
          const detail = manualSources.errors.length ? ` Dettaglio: ${manualSources.errors.join(" | ")}` : "";
          return emptySources(`Mappatura attiva per ${account.name || accountId}, ma non riesco a leggere le fonti indicate.${detail}`, "mapped");
        }

        return {
          facebookPages: manualSources.facebookPages,
          instagramAccounts: manualSources.instagramAccounts,
          mode: "mapped",
          business: account.business || null,
          note: missing.length
            ? `Fonti mappate manualmente per ${account.name || accountId}. Da verificare: ${missing.join(", ")}.`
            : `Fonti mappate manualmente per ${account.name || accountId}.`
        };
      }

      return await listLoginAccessibleSources(account.name || accountId);
    }

    const collected = { facebookPages: [], instagramAccounts: [] };
    const errors = [];
    for (const [edge, sourceType] of [["owned_pages", "business_owned"], ["client_pages", "business_client"]]) {
      try {
        const sources = await listBusinessPages(businessId, edge, sourceType);
        collected.facebookPages.push(...sources.facebookPages);
        collected.instagramAccounts.push(...sources.instagramAccounts);
      } catch (error) {
        pushReadableEdgeError(errors, edge, error);
      }
    }
    for (const [edge, sourceType] of [["owned_instagram_accounts", "business_owned"], ["client_instagram_accounts", "business_client"]]) {
      try {
        collected.instagramAccounts.push(...await listBusinessInstagramAccounts(businessId, edge, sourceType));
      } catch (error) {
        pushReadableEdgeError(errors, edge, error);
      }
    }

    let facebookPages = dedupeById(collected.facebookPages);
    let instagramAccounts = dedupeById(collected.instagramAccounts);
    if (sourceMap) {
      facebookPages = filterSourcesByMap(facebookPages, sourceMap.facebook);
      instagramAccounts = filterSourcesByMap(instagramAccounts, sourceMap.instagram);
      let missing = [];
      if (sourceMap.facebook.length && !facebookPages.length) missing.push("Facebook");
      if (sourceMap.instagram.length && !instagramAccounts.length) missing.push("Instagram");
      let manualSources = { facebookPages: [], instagramAccounts: [], errors: [] };

      if (missing.length) {
        manualSources = await resolveManualMappedSources(sourceMap);
        facebookPages = dedupeById([...facebookPages, ...manualSources.facebookPages]);
        instagramAccounts = dedupeById([...instagramAccounts, ...manualSources.instagramAccounts]);
        missing = [];
        if (sourceMap.facebook.length && !facebookPages.length) missing.push("Facebook");
        if (sourceMap.instagram.length && !instagramAccounts.length) missing.push("Instagram");
      }

      if (!facebookPages.length && !instagramAccounts.length) {
        const missingLabel = missing.length ? ` (${missing.join(", ")})` : "";
        const detail = manualSources.errors.length ? ` Dettaglio: ${manualSources.errors.join(" | ")}` : "";
        return emptySources(`Mappatura attiva per ${account.name || accountId}, ma Meta non restituisce le fonti indicate${missingLabel}.${detail}`, "mapped");
      }

      return {
        facebookPages,
        instagramAccounts,
        mode: "mapped",
        business: account.business,
        note: missing.length
          ? `Fonti mappate manualmente per ${account.name || accountId}. Da verificare: ${missing.join(", ")}.`
          : `Fonti mappate manualmente per ${account.name || accountId}.`
      };
    }

    if (!facebookPages.length && !instagramAccounts.length) {
      const loginSources = await listLoginAccessibleSources(account.name || accountId);
      if (loginSources.facebookPages.length || loginSources.instagramAccounts.length) {
        return {
          ...loginSources,
          business: account.business,
          note: `Il Business Manager collegato a ${account.name || accountId} non restituisce fonti. Mostro le pagine e gli Instagram autorizzati dal login Facebook.`
        };
      }

      return emptySources(
        errors.length ? `Meta non ha restituito pagine dal business: ${errors.join(" | ")}` : "Nessuna fonte trovata per il Business Manager collegato a questo account.",
        "business"
      );
    }

    return {
      facebookPages,
      instagramAccounts,
      mode: "business",
      business: account.business,
      note: `Fonti filtrate per l'account ${account.name || accountId}.`
    };
  } catch (error) {
    return emptySources(`Non riesco a leggere il business dell'account: ${error.message}`);
  }
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

async function listAdAccounts() {
  const payload = await graph("/me/adaccounts", {
    fields: "id,account_id,name,account_status,currency,timezone_name,business{id,name}"
  });
  return payload.data || [];
}

async function listBusinesses() {
  const payload = await graph("/me/businesses", {
    fields: "id,name,verification_status,created_time",
    limit: "100"
  });
  return payload.data || [];
}

async function findRule(accountId, ruleId) {
  if (!accountId || !ruleId) return null;
  const payload = await graph(`/${accountId}/adrules_library`, {
    fields: "id,name,evaluation_spec,execution_spec,schedule_spec,status,created_time,updated_time",
    limit: "100"
  });
  return (payload.data || []).find((rule) => rule.id === ruleId) || null;
}

function parseMetaJson(value, fallback) {
  if (!value) return fallback;
  if (typeof value === "object") return structuredClone(value);
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function mergeAdIdsIntoEvaluationSpec(evaluationSpec, adIds) {
  const spec = parseMetaJson(evaluationSpec, {});
  const filters = Array.isArray(spec.filters) ? spec.filters : [];
  const adIdFilter = filters.find((filter) => filter.field === "ad.id" && filter.operator === "IN" && Array.isArray(filter.value));

  if (!adIdFilter) {
    return {
      updatedSpec: spec,
      changed: false,
      message: "Regola non aggiornata: questa regola non contiene una lista di ID inserzione modificabile."
    };
  }

  const existing = new Set(adIdFilter.value.map(String));
  adIds.map(String).forEach((id) => existing.add(id));
  const nextValue = Array.from(existing);
  const changed = nextValue.length !== adIdFilter.value.length;
  adIdFilter.value = nextValue;

  return {
    updatedSpec: spec,
    changed,
    message: changed
      ? "Regola applicata: ho aggiunto questa inserzione alla lista della regola."
      : "Regola gia applicata: questa inserzione era gia nella lista della regola."
  };
}

async function applyRuleToCreatedAds(accountId, ruleId, adIds) {
  if (!ruleId || !adIds.length) {
    return { applied: false, message: "Nessuna regola selezionata." };
  }

  const rule = await findRule(accountId, ruleId);
  if (!rule) {
    return { applied: false, message: "Regola non trovata nell'account pubblicitario selezionato." };
  }

  const merge = mergeAdIdsIntoEvaluationSpec(rule.evaluation_spec, adIds);
  if (!merge.changed) {
    return { applied: false, message: merge.message };
  }

  await graphPost(`/${ruleId}`, { evaluation_spec: merge.updatedSpec });
  return { applied: true, message: merge.message };
}

async function handleApi(req, res, url) {
  try {
    if (url.pathname === "/api/setup" && req.method === "POST") {
      if (!isLocalRequest(req)) {
        const error = new Error("La configurazione guidata e disponibile solo in locale.");
        error.status = 403;
        throw error;
      }

      const body = await readJsonBody(req);
      const appId = String(body.appId || "").trim();
      const appSecret = String(body.appSecret || "").trim();
      const loginConfigId = String(body.loginConfigId || "").trim();

      if (!/^\d{6,}$/.test(appId)) {
        const error = new Error("App ID Meta non valido. Inserisci il numero indicato nel pannello Meta Developers.");
        error.status = 400;
        throw error;
      }

      if (!appSecret && !envValue("META_APP_SECRET")) {
        const error = new Error("App Secret Meta mancante. Serve per completare il login locale con Facebook.");
        error.status = 400;
        throw error;
      }

      if (appSecret && !/^[a-zA-Z0-9]{16,128}$/.test(appSecret)) {
        const error = new Error("App Secret Meta non valido. Copia la chiave segreta app da Impostazioni > Di base.");
        error.status = 400;
        throw error;
      }

      if (loginConfigId && !/^[a-zA-Z0-9_-]{4,}$/.test(loginConfigId)) {
        const error = new Error("Login Configuration ID non valido. Lascialo vuoto se non lo usi.");
        error.status = 400;
        throw error;
      }

      const updates = {
        META_APP_ID: appId,
        META_LOGIN_CONFIG_ID: loginConfigId,
        META_LOGIN_REDIRECT_URI: `http://localhost:${PORT}/auth/callback`
      };
      if (appSecret) updates.META_APP_SECRET = appSecret;
      writeEnvValues(updates);

      return json(res, 200, {
        ok: true,
        auth: authStatus(req)
      });
    }

    if (url.pathname === "/api/meta/create-ads" && req.method === "POST") {
      const body = await readJsonBody(req);
      const results = [];

      for (const post of body.ads || []) {
        try {
          const creativeParams = {
            name: post.adName,
            status: "ACTIVE"
          };

          if (post.platform === "Facebook") {
            creativeParams.object_story_id = post.sourcePostId;
          } else {
            const pageId = await pageIdForInstagram(post.instagramAccountId, post.pageId);
            if (!pageId) {
              throw new Error("Instagram non ha una pagina Facebook collegata leggibile: non posso creare la creativita.");
            }
            creativeParams.object_id = pageId;
            creativeParams.instagram_user_id = post.instagramAccountId;
            creativeParams.source_instagram_media_id = post.sourcePostId;
          }

          const creative = await graphPost(`/${body.adAccountId}/adcreatives`, creativeParams);
          const ad = await graphPost(`/${body.adAccountId}/ads`, {
            name: post.adName,
            adset_id: post.adsetId,
            creative: { creative_id: creative.id },
            status: body.status || "PAUSED"
          });

          results.push({
            ok: true,
            localId: post.id,
            adName: post.adName,
            platform: post.platform,
            adId: ad.id,
            creativeId: creative.id,
            ruleId: post.ruleId || null
          });
        } catch (error) {
          const logFile = writeErrorLog({
            endpoint: "/api/meta/create-ads",
            adAccountId: body.adAccountId,
            post: {
              localId: post.id,
              adName: post.adName,
              platform: post.platform,
              sourcePostId: post.sourcePostId,
              adsetId: post.adsetId,
              ruleId: post.ruleId || null,
              pageId: post.pageId || null,
              instagramAccountId: post.instagramAccountId || null
            }
          }, error);
          results.push({
            ok: false,
            localId: post.id,
            adName: post.adName,
            platform: post.platform,
            error: error.message,
            meta: error.meta || null,
            logFile
          });
        }
      }

      const createdByRule = results
        .filter((result) => result.ok && result.ruleId)
        .reduce((acc, result) => {
          acc[result.ruleId] ||= [];
          acc[result.ruleId].push(result.adId);
          return acc;
        }, {});

      for (const [ruleId, adIds] of Object.entries(createdByRule)) {
        try {
          const ruleResult = await applyRuleToCreatedAds(body.adAccountId, ruleId, adIds);
          results
            .filter((result) => result.ok && result.ruleId === ruleId)
            .forEach((result) => {
              result.ruleApplied = ruleResult.applied;
              result.ruleMessage = ruleResult.message;
            });
        } catch (error) {
          const logFile = writeErrorLog({
            endpoint: "/api/meta/create-ads/apply-rule",
            adAccountId: body.adAccountId,
            ruleId,
            adIds
          }, error);
          results
            .filter((result) => result.ok && result.ruleId === ruleId)
            .forEach((result) => {
              result.ruleApplied = false;
              result.ruleMessage = `Inserzione creata, ma regola non applicata: ${error.message}`;
              result.ruleMeta = error.meta || null;
              result.logFile = logFile;
            });
        }
      }

      return json(res, 200, { data: results });
    }

    if (url.pathname === "/api/meta/config") {
      let adAccounts = [];
      let businesses = [];
      let adAccountsError = null;
      let businessesError = null;
      try {
        adAccounts = await listAdAccounts();
      } catch (error) {
        adAccountsError = error.message;
      }
      try {
        businesses = await listBusinesses();
      } catch (error) {
        businessesError = error.message;
      }
      return json(res, 200, {
        apiVersion: API_VERSION,
        ...configuredSources(),
        businesses,
        businessesError,
        adAccounts,
        adAccountsError,
        loginConfigId: envValue("META_LOGIN_CONFIG_ID") || null
      });
    }

    if (url.pathname === "/api/meta/sources") {
      const accountId = url.searchParams.get("accountId");
      const businessId = url.searchParams.get("businessId");
      if (businessId) return json(res, 200, await listSourcesForBusiness(businessId));
      return json(res, 200, await listSourcesForAdAccount(accountId));
    }

    if (url.pathname === "/api/meta/businesses") {
      return json(res, 200, { data: await listBusinesses() });
    }

    if (url.pathname === "/api/meta/adaccounts") {
      return json(res, 200, { data: await listAdAccounts() });
    }

    if (url.pathname === "/api/meta/campaigns") {
      const accountId = url.searchParams.get("accountId");
      const payload = await graph(`/${accountId}/campaigns`, {
        fields: "id,name,status,effective_status,objective,created_time,updated_time",
        limit: "100"
      });
      return json(res, 200, payload);
    }

    if (url.pathname === "/api/meta/adsets") {
      const accountId = url.searchParams.get("accountId");
      const campaignId = url.searchParams.get("campaignId");
      const filtering = campaignId ? JSON.stringify([{ field: "campaign.id", operator: "EQUAL", value: campaignId }]) : "";
      const payload = await graph(`/${accountId}/adsets`, {
        fields: "id,name,status,effective_status,campaign_id,daily_budget,lifetime_budget,billing_event,optimization_goal",
        filtering,
        limit: "100"
      });
      return json(res, 200, payload);
    }

    if (url.pathname === "/api/meta/rules") {
      const accountId = url.searchParams.get("accountId");
      const payload = await graph(`/${accountId}/adrules_library`, {
        fields: "id,name,evaluation_spec,execution_spec,schedule_spec,status,created_time,updated_time",
        limit: "100"
      });
      return json(res, 200, payload);
    }

    if (url.pathname === "/api/meta/facebook-posts") {
      const pageId = url.searchParams.get("pageId");
      const pageAccessToken = await pageTokenForAnyPage(pageId);
      const payload = await graph(`/${pageId}/posts`, {
        fields: "id,message,permalink_url,created_time,full_picture,status_type,attachments{media_type,title,description,unshimmed_url}",
        limit: "50"
      }, pageAccessToken || token());
      return json(res, 200, payload);
    }

    if (url.pathname === "/api/meta/instagram-media") {
      const instagramId = url.searchParams.get("instagramId");
      const pageId = url.searchParams.get("pageId");
      const pageAccessToken = pageTokenForInstagramId(instagramId) || await pageTokenForAnyPage(pageId);
      const payload = await graph(`/${instagramId}/media`, {
        fields: "id,caption,media_type,media_url,permalink,timestamp,thumbnail_url",
        limit: "50"
      }, pageAccessToken || token());
      return json(res, 200, payload);
    }

    return json(res, 404, { error: "Endpoint non trovato" });
  } catch (error) {
    const logFile = writeErrorLog({
      endpoint: url.pathname,
      method: req.method
    }, error);
    return json(res, error.status || 500, {
      error: error.message,
      meta: error.meta || null,
      logFile
    });
  }
}

async function handleAuth(req, res, url) {
  try {
    if (url.pathname === "/api/auth/status") {
      return json(res, 200, authStatus(req));
    }

    if (url.pathname === "/api/auth/logout" && req.method === "POST") {
      clearAuthSession(req, res);
      return json(res, 200, authStatus(req));
    }

    if (url.pathname === "/auth/client-token" && req.method === "POST") {
      const body = await readJsonBody(req);
      const accessToken = String(body.accessToken || "").trim();
      const state = String(body.state || "").trim();
      if (!state || !pendingAuthStates.has(state)) {
        const error = new Error("Sessione login scaduta: riprova dal pulsante Accedi con Facebook.");
        error.status = 400;
        throw error;
      }
      pendingAuthStates.delete(state);
      if (!accessToken) {
        const error = new Error("Facebook non ha restituito un token valido.");
        error.status = 400;
        throw error;
      }

      let user = null;
      try {
        user = await graph("/me", { fields: "id,name" }, accessToken);
      } catch {
        user = null;
      }

      const expiresIn = Number(body.expiresIn || 0);
      writeAuthSession(res, req, {
        accessToken,
        tokenType: "bearer",
        obtainedAt: new Date().toISOString(),
        expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
        user
      });

      return json(res, 200, authStatus(req));
    }

    if (url.pathname === "/auth/facebook") {
      if (!envValue("META_APP_ID") || !envValue("META_APP_SECRET")) {
        return html(res, 400, `
          <!doctype html>
          <html lang="it">
            <meta charset="utf-8">
            <body style="font-family:system-ui;background:#080907;color:#f2eedf;padding:32px">
              <h1>Login Facebook non configurato</h1>
              <p>Completa la configurazione iniziale con App ID e App Secret Meta, poi riprova.</p>
              <p><a style="color:#f0c04d" href="/">Torna al tool</a></p>
            </body>
          </html>
        `);
      }

      return redirect(res, loginUrl(req));
    }

    if (url.pathname === "/auth/callback") {
      if (!envValue("META_APP_SECRET")) {
        return html(res, 200, clientTokenCallbackHtml());
      }

      const metaError = url.searchParams.get("error_message") || url.searchParams.get("error_description");
      if (metaError) throw new Error(metaError);

      const state = url.searchParams.get("state");
      if (!state || !pendingAuthStates.has(state)) {
        const error = new Error("Sessione login scaduta: riprova dal pulsante Accedi con Facebook.");
        error.status = 400;
        throw error;
      }
      pendingAuthStates.delete(state);

      const code = url.searchParams.get("code");
      if (!code) {
        const error = new Error("Facebook non ha restituito il codice di accesso.");
        error.status = 400;
        throw error;
      }

      const tokenPayload = await exchangeCodeForToken(code, loginRedirectUri(req));
      const accessToken = tokenPayload.access_token;
      if (!accessToken) throw new Error("Facebook non ha restituito un token valido.");

      let user = null;
      try {
        user = await graph("/me", { fields: "id,name" }, accessToken);
      } catch {
        user = null;
      }

      const expiresIn = Number(tokenPayload.expires_in || 0);
      writeAuthSession(res, req, {
        accessToken,
        tokenType: tokenPayload.token_type || "bearer",
        obtainedAt: new Date().toISOString(),
        expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
        user
      });

      return redirect(res, "/?login=ok");
    }

    return json(res, 404, { error: "Endpoint auth non trovato" });
  } catch (error) {
    const logFile = writeErrorLog({
      endpoint: url.pathname,
      method: req.method
    }, error);

    if (url.pathname.startsWith("/api/")) {
      return json(res, error.status || 500, {
        error: error.message,
        meta: error.meta || null,
        logFile
      });
    }

    return html(res, error.status || 500, `
      <!doctype html>
      <html lang="it">
        <meta charset="utf-8">
        <body style="font-family:system-ui;background:#080907;color:#f2eedf;padding:32px">
          <h1>Login non completato</h1>
          <p>${escapeText(error.message)}</p>
          ${logFile ? `<p>Log: ${escapeText(logFile)}</p>` : ""}
          <p><a style="color:#f0c04d" href="/">Torna al tool</a></p>
        </body>
      </html>
    `);
  }
}

function serveStatic(req, res, url) {
  const requestedPath = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = path.normalize(path.join(ROOT, requestedPath));

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const ext = path.extname(filePath);
    res.writeHead(200, {
      "content-type": mimeTypes[ext] || "application/octet-stream",
      "cache-control": "no-store"
    });
    res.end(content);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const store = requestAuthStore(req);

  authContext.run(store, () => {
    if (url.pathname.startsWith("/auth/") || url.pathname.startsWith("/api/auth/")) {
      handleAuth(req, res, url);
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      handleApi(req, res, url);
      return;
    }

    serveStatic(req, res, url);
  });
});

server.listen(PORT, () => {
  console.log(`Post Inserter running on http://localhost:${PORT}`);
});
