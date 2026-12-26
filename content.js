// ==========================
// Flagged - content.js
// ==========================

const DEFAULT_BLOCKED = ["India"];
const DEFAULT_WHITELIST = [];
const DEFAULT_BLACKLIST = [];
let blockedCountries = [...DEFAULT_BLOCKED];
let hideMode = "blur";
let fetchNewAccounts = true;
let showFlags = true;
let showFlagsFilteredOnly = false;
let filterMode = "blocklist";
let sharedDbEnabled = false;
let whitelistHandles = new Set(DEFAULT_WHITELIST);
let blacklistHandles = new Set(DEFAULT_BLACKLIST);

const OVERLAY_CLASS = "flagged-overlay";
const IS_CHAT_VIEW =
  location.pathname === "/chat" ||
  location.pathname.startsWith("/chat/") ||
  location.pathname.startsWith("/i/chats") ||
  location.pathname.startsWith("/i/chat");
function getPermalinkStatusId() {
  const match = location.pathname.match(/\/status\/(\d+)/);
  return match ? match[1] : null;
}

function isPermalinkView() {
  return !!getPermalinkStatusId();
}

function handleRouteChange() {
  if (location.pathname === lastPathname) return;
  lastPathname = location.pathname;
  refreshOwnHandle();
  resetCheckedFlags();
  filterPage();
}

function watchNavigation() {
  const origPushState = history.pushState;
  const origReplaceState = history.replaceState;

  history.pushState = function (...args) {
    const ret = origPushState.apply(this, args);
    handleRouteChange();
    return ret;
  };

  history.replaceState = function (...args) {
    const ret = origReplaceState.apply(this, args);
    handleRouteChange();
    return ret;
  };

  window.addEventListener("popstate", handleRouteChange);
}
const RESERVED_PATHS = new Set([
  "home",
  "explore",
  "notifications",
  "messages",
  "settings",
  "i",
  "search",
  "topics",
  "lists",
  "bookmarks",
  "communitynotes",
  "communities"
]);
// Use the AboutAccountQuery ID you saw in DevTools
const QUERY_ID = "XRqGa7EeokUU5kppkh13EA";
// X's rebuilt web app (abs.twimg.com/x-web) calls AboutAccountQuery on api.x.com with
// its own persisted id, which changes between builds. Used as a fallback when the
// classic x.com/i/api lookup does not return an account.
const NEW_QUERY_ID = "DKYmDejxjofl1MTJnJgFfQ";
// X's public guest bearer token — same one every browser sends for unauthenticated
// requests. Embedded in x.com's own JS and intentionally public, not a secret.
const X_BEARER =
  "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

// -----------------------------
// X layout detection (classic app vs rebuilt "x-web" app)
// -----------------------------
// X is rolling out a rebuilt web app. It tags <html> with data-app-version and renders
// no data-testid hooks, so every classic selector below finds nothing there.
// The classic app never sets data-app-version.
const NEW_STATUS_PATH = /^\/([A-Za-z0-9_]{1,15})\/status\/\d+/;
const NEW_PROFILE_PATH = /^\/([A-Za-z0-9_]{1,15})\/?$/;
const NEW_HANDLE_TEXT = /^@([A-Za-z0-9_]{1,15})$/;
// Marks elements the extension processed, so they can be reset in either layout.
const NODE_ATTR = "data-flagged-node";

function isNewXLayout() {
  try {
    return document.documentElement.hasAttribute("data-app-version");
  } catch (_) {
    return false;
  }
}

function isReservedHandle(handle) {
  return !handle || RESERVED_PATHS.has(String(handle).toLowerCase());
}

// First "@handle" text inside scope that belongs to owner (not to a nested quote article).
function newLayoutHandleText(scope, owner) {
  if (!scope) return null;
  for (const node of scope.querySelectorAll('span[dir="ltr"]')) {
    if (owner && node.closest("article") !== owner) continue;
    const m = NEW_HANDLE_TEXT.exec((node.textContent || "").trim());
    if (m && !isReservedHandle(m[1])) return m[1];
  }
  return null;
}

function newLayoutProfileHandle(href) {
  const m = NEW_PROFILE_PATH.exec(href || "");
  return m && !isReservedHandle(m[1]) ? m[1] : null;
}

// Author of a post <article> in the rebuilt app.
function getNewLayoutAuthorHandle(article) {
  // The author's own "@handle" (quote cards link as a whole, so they have no author link).
  const fromText = newLayoutHandleText(article, article);
  if (fromText) return fromText;

  // A profile link inside this article's own header.
  for (const link of article.querySelectorAll('a[href^="/"]')) {
    if (link.closest("article") !== article) continue;
    const h = newLayoutProfileHandle(link.getAttribute("href") || "");
    if (h) return h;
  }

  // Avatar alt text "@handle".
  for (const img of article.querySelectorAll('img[alt^="@"]')) {
    if (img.closest("article") !== article) continue;
    const m = NEW_HANDLE_TEXT.exec((img.getAttribute("alt") || "").trim());
    if (m && !isReservedHandle(m[1])) return m[1];
  }

  // The clickable wrapper around the article: data-href="/<handle>/status/<id>".
  const wrapper = article.closest("[data-href]");
  if (wrapper) {
    const m = NEW_STATUS_PATH.exec(wrapper.getAttribute("data-href") || "");
    if (m && !isReservedHandle(m[1])) return m[1];
  }
  return null;
}

// Top-level posts and nested quote cards are both <article> elements.
function getNewLayoutPosts() {
  return Array.from(document.querySelectorAll("article")).filter((article) =>
    !!(
      article.querySelector('[data-post-avatar], .x-middot-group, [id$="-author"], span[dir="ltr"]') ||
      (article.parentElement && article.parentElement.closest('[data-href*="/status/"]'))
    )
  );
}

// People rows (followers, search, who to follow...) are [data-href="/<handle>"] outside posts.
function getNewLayoutUserCells() {
  return Array.from(document.querySelectorAll("[data-href]")).filter((cell) => {
    if (cell.closest("article")) return false;
    return !!newLayoutProfileHandle(cell.getAttribute("data-href") || "");
  });
}

// Where the flag badge belongs in the rebuilt app: the author's name/handle block.
function getNewLayoutNameContainer(el) {
  const isPost = el.tagName === "ARTICLE";
  const groups = Array.from(el.querySelectorAll('.x-middot-group, [data-anchor-to-hovered-child]'));
  for (const g of groups) {
    if (isPost && g.closest("article") !== el) continue;
    if (g.classList && g.classList.contains("x-middot-group")) return g;
    return g.parentElement || g;
  }
  const line = Array.from(el.querySelectorAll('[id$="-author"]')).find(
    (n) => !isPost || n.closest("article") === el
  );
  if (line && line.parentElement) return line.parentElement.parentElement || line.parentElement;
  return null;
}

// In-memory cache: handle -> { blocked: boolean, country: string | null }
const countryCache = new Map();

// Persistent DB key (for options.js)
const CACHE_KEY = "flagged_cache";
const dbLookupPromises = new Map();
const UNKNOWN_REFETCH_DELAY_MS = 5 * 60 * 1000; // refetch unknown entries after 5 minutes

// Queue
const handleQueue = [];
let activeFetches = 0;
const MAX_ACTIVE = 3;              // how aggressive you want to be
const REQUEST_INTERVAL_MS = 500;   // ms between queue ticks
const RATE_LIMIT_BACKOFF_MS = 5 * 60 * 1000; // wait 5 minutes after 429
const ISO_REGION_CODES = [
  "AC","AD","AE","AF","AG","AI","AL","AM","AO","AQ","AR","AS","AT","AU","AW","AX","AZ","BA","BB","BD","BE","BF","BG","BH","BI","BJ","BL","BM","BN","BO","BQ","BR","BS","BT","BV","BW","BY","BZ","CA","CC","CD","CF","CG","CH","CI","CK","CL","CM","CN","CO","CR","CU","CV","CW","CX","CY","CZ","DE","DJ","DK","DM","DO","DZ","EC","EE","EG","EH","ER","ES","ET","EU","FI","FJ","FK","FM","FO","FR","GA","GB","GD","GE","GF","GG","GH","GI","GL","GM","GN","GP","GQ","GR","GS","GT","GU","GW","GY","HK","HM","HN","HR","HT","HU","ID","IE","IL","IM","IN","IO","IQ","IR","IS","IT","JE","JM","JO","JP","KE","KG","KH","KI","KM","KN","KP","KR","KW","KY","KZ","LA","LB","LC","LI","LK","LR","LS","LT","LU","LV","LY","MA","MC","MD","ME","MF","MG","MH","MK","ML","MM","MN","MO","MP","MQ","MR","MS","MT","MU","MV","MW","MX","MY","MZ","NA","NC","NE","NF","NG","NI","NL","NO","NP","NR","NU","NZ","OM","PA","PE","PF","PG","PH","PK","PL","PM","PN","PR","PS","PT","PW","PY","QA","RE","RO","RS","RU","RW","SA","SB","SC","SD","SE","SG","SH","SI","SJ","SK","SL","SM","SN","SO","SR","SS","ST","SV","SX","SY","SZ","TC","TD","TF","TG","TH","TJ","TK","TL","TM","TN","TO","TR","TT","TV","TW","TZ","UA","UG","UM","US","UY","UZ","VA","VC","VE","VG","VI","VN","VU","WF","WS","XK","YE","YT","ZA","ZM","ZW","UK"
];
const ISO_REGION_SET = new Set(ISO_REGION_CODES);
const COUNTRY_NAME_OVERRIDES = {
  "united states": "US",
  usa: "US",
  us: "US",
  "united states of america": "US",
  america: "US",
  "united kingdom": "GB",
  uk: "GB",
  england: "GB",
  scotland: "GB",
  wales: "GB",
  "great britain": "GB",
  uae: "AE",
  "uae (dubai)": "AE",
  "north korea": "KP",
  "south korea": "KR",
  "south sudan": "SS",
  russia: "RU",
  "viet nam": "VN",
  "vatican city": "VA",
  palestine: "PS",
  kosovo: "XK",
  "czech republic": "CZ",
  "republic of the congo": "CG",
  "democratic republic of the congo": "CD",
  "congo": "CG",
  "congo republic": "CG",
  "congo-brazzaville": "CG",
  "congo brazzaville": "CG",
  "dr congo": "CD",
  drc: "CD",
  "congo-kinshasa": "CD",
  "congo kinshasa": "CD",
  "cote d'ivoire": "CI",
  "cote d’ivoire": "CI",
  "cote divoire": "CI",
  bolivia: "BO",
  "bolivia (plurinational state of)": "BO",
  "bosnia & herzegovina": "BA",
  "bosnia and herzegovina": "BA",
  bosnia: "BA",
  "iran": "IR",
  "lao": "LA",
  "laos": "LA",
  "korea": "KR",
  syria: "SY",
  swaziland: "SZ",
  eswatini: "SZ",
  tanzania: "TZ",
  venezuela: "VE",
  "venezuela (bolivarian republic of)": "VE",
  moldova: "MD",
  taiwan: "TW",
  macau: "MO",
  "macao": "MO",
  hongkong: "HK",
  "hong kong": "HK",
  turkey: "TR",
  turkiye: "TR",
  bangladesh: "BD",
  "us virgin islands": "VI",
  "u.s. virgin islands": "VI",
  "virgin islands, u.s.": "VI",
  "virgin islands (u.s.)": "VI",
  "virgin islands": "VI",
  macedonia: "MK",
  "north macedonia": "MK",
  "syrian arab republic": "SY",
  "russian federation": "RU",
  "turks and caicos islands": "TC",
  "trinidad and tobago": "TT",
  martinique: "MQ",
  "saint lucia": "LC",
  curacao: "CW",
  "lao people's democratic republic": "LA",
  "sint maarten (dutch part)": "SX",
  "saint martin (french part)": "MF",
  "saint martin": "MF",
  "st martin": "MF",
  "antigua and barbuda": "AG",
  guadeloupe: "GP",
  "brunei darussalam": "BN",
  brunei: "BN",
  myanmar: "MM",
  "myanmar (burma)": "MM",
  burma: "MM",
  bonaire: "BQ",
  "bonaire, sint eustatius and saba": "BQ",
  "caribbean netherlands": "BQ",
  "bes islands": "BQ",
  "saint vincent and the grenadines": "VC",
  "saint vincent": "VC",
  "st vincent and the grenadines": "VC",
  "st vincent": "VC",
  "saint kitts and nevis": "KN",
  "saint kitts": "KN",
  "st kitts and nevis": "KN",
  "st kitts": "KN"
};
const UNKNOWN_COUNTRY_TERMS = new Set(["unknown", "null", "none", "missing", "n/a", "na"]);
const CONTINENT_ABBREV = {
  africa: "AFR",
  "north africa": "AFR",
  "sub saharan africa": "AFR",
  "sub-saharan africa": "AFR",
  "western africa": "AFR",
  "eastern africa": "AFR",
  "southern africa": "AFR",
  "central africa": "AFR",
  europe: "EUR",
  asia: "AS",
  "east asia": "AS",
  "east asia pacific": "AS",
  "east asia & pacific": "AS",
  "east asia and pacific": "AS",
  "west asia": "AS",
  "western asia": "AS",
  "central asia": "AS",
  "south asia": "AS",
  "southeast asia": "AS",
  "south-east asia": "AS",
  "south east asia": "AS",
  "middle east": "AS",
  "north america": "NA",
  "central america": "NA",
  caribbean: "NA",
  "south america": "SA",
  "latin america": "SA",
  oceania: "OC",
  australasia: "OC",
  "pacific islands": "OC",
  antarctica: "ANT"
};
const FLAG_BADGE_CLASS = "flagged-flag-badge";
// In-memory set of handles detected as government accounts (gray #829aab badge) this session
const govHandles = new Set();
let regionDisplayNames = null;
const REGION_NAME_TO_CODE = new Map();
let tooltipEl = null;
const CONTINENT_SYMBOLS = {
  AFR: "🌍",
  EUR: "🇪🇺",
  AS: "🌏",
  OC: "🌏",
  NA: "🌎",
  SA: "🌎",
  ANT: "❄️"
};
const UNKNOWN_LOCATION_FLAG = "🌐";
const CONTINENT_GROUPS = {
  AFR: [
    "DZ","AO","BJ","BW","BF","BI","CM","CV","CF","TD","KM","CG","CD","CI","DJ","EG","GQ","ER","ET","GA","GM","GH","GN","GW","KE","LS","LR","LY","MG","MW","ML","MR","MU","YT","MA","MZ","NA","NE","NG","RE","RW","ST","SN","SC","SL","SO","ZA","SS","SD","SZ","TZ","TG","TN","UG","EH","ZM","ZW"
  ],
  EUR: [
    "AL","AD","AM","AT","AZ","BY","BE","BA","BG","HR","CY","CZ","DK","EE","FI","FR","GE","DE","GI","GR","HU","IS","IE","IT","KZ","XK","LV","LI","LT","LU","MT","MD","MC","ME","NL","MK","NO","PL","PT","RO","RU","SM","RS","SK","SI","ES","SE","CH","TR","UA","GB","UK","VA"
  ],
  AS: [
    "AF","AE","AM","AZ","BH","BD","BT","BN","KH","CN","CY","GE","IN","ID","IR","IQ","IL","JP","JO","KZ","KW","KG","LA","LB","MO","MY","MV","MN","MM","NP","KP","OM","PK","PS","PH","QA","SA","SG","KR","LK","SY","TJ","TH","TM","AE","UZ","VN","YE","HK","TW"
  ],
  OC: [
    "AU","NZ","FJ","PG","SB","VU","FM","MH","MP","GU","PW","NR","KI","TV","WS","TO","NU","CK","PF","NC","WF","TK"
  ],
  NA: [
    "US","CA","MX","BZ","CR","SV","GT","HN","NI","PA","GL","PM","HT","DO","PR","BS","BB","JM","TT","VC","LC","GD","AG","DM","KN","KY","BM","AI","VG","VI","TC","AW","CW","SX","BQ","MQ","GP","BL","MF"
  ],
  SA: [
    "AR","BO","BR","CL","CO","EC","FK","GF","GY","PY","PE","SR","UY","VE"
  ],
  ANT: ["AQ","BV","TF","GS","HM"]
};
const RECOMMENDED_LABEL_MARKERS = [
  "recommended",
  "recommended tweets",
  "more tweets",
  "you might like",
  "for you",
  "because you follow",
  "because you liked",
  "similar to this"
];
let lastPathname = location.pathname;
async function bgCacheGet(handle) {
  const key = canonicalHandle(handle);
  if (!key) return null;
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get("fc_" + key, (result) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(result["fc_" + key] || null);
      });
    } catch (e) {
      resolve(null);
    }
  });
}

async function bgCachePut(handle, country) {
  const key = canonicalHandle(handle);
  if (!key) return;
  try {
    chrome.storage.local.set({
      ["fc_" + key]: { country: country || null, lastChecked: Date.now() }
    });
  } catch (e) {
    // ignore
  }
}

// global on/off
let noJeetEnabled = true;
let rateLimitedUntil = 0;
let ownHandle = null;

function isBookmarksView() {
  return (
    location.pathname === "/i/bookmarks" ||
    location.pathname.startsWith("/i/bookmarks/")
  );
}

function refreshOwnHandle() {
  let profileLink = document.querySelector(
    'a[data-testid="AppTabBar_Profile_Link"]'
  );
  if (!profileLink && isNewXLayout()) {
    // Rebuilt app: the side-nav Profile item is the nav link holding the person icon.
    for (const icon of document.querySelectorAll('nav svg[data-icon="icon-person"]')) {
      const link = icon.closest("a[href]");
      if (link && newLayoutProfileHandle(link.getAttribute("href") || "")) {
        profileLink = link;
        break;
      }
    }
  }
  if (profileLink) {
    const href = profileLink.getAttribute("href") || "";
    const part = href.split("/").filter(Boolean)[0];
    if (part && !RESERVED_PATHS.has(part)) {
      ownHandle = part.toLowerCase();
    }
  }
}

// -----------------------------
// Extension icon badge (dot)
// -----------------------------
function setExtensionStatus(state) {
  try {
    // Content scripts cannot paint the action badge directly in MV3; forward to background.
    if (chrome.runtime?.sendMessage) {
      const payload = { type: "status", state };
      if (state === "rate_limited") payload.rateLimitedUntil = rateLimitedUntil;
      chrome.runtime.sendMessage(payload);
    }

    if (!chrome.action) return; // in case host allows direct access

    if (state === "active") {
      chrome.action.setBadgeText({ text: "" });
    } else if (state === "rate_limited") {
      chrome.action.setBadgeText({ text: "" });
    } else if (state === "off") {
      chrome.action.setBadgeText({ text: "" });
    } else {
      chrome.action.setBadgeText({ text: "" });
    }
  } catch (e) {
    // ignore badge errors
  }
}

// -----------------------------
// Settings
// -----------------------------
function loadSettings() {
  chrome.storage.sync.get(
    {
      blockedValues: DEFAULT_BLOCKED,
      blockedCountries: DEFAULT_BLOCKED,
      extensionEnabled: true,
      enabled: true, // legacy key
      fetchNewAccounts: true,
      hideMode: "blur",
      filterMode: "blocklist",
      showFlags: true,
      showFlagsFilteredOnly: false,
      whitelist: DEFAULT_WHITELIST,
      blacklist: DEFAULT_BLACKLIST,
      sharedDbEnabled: true
    },
    (data) => {
      sharedDbEnabled = !!data.sharedDbEnabled;
      blockedCountries =
        data.blockedValues ||
        data.blockedCountries ||
        DEFAULT_BLOCKED;

      hideMode = data.hideMode || "blur";
      fetchNewAccounts =
        data.fetchNewAccounts !== undefined
          ? !!data.fetchNewAccounts
          : true;
  filterMode = data.filterMode || "blocklist";
      showFlags =
        data.showFlags !== undefined ? !!data.showFlags : true;
  showFlagsFilteredOnly =
    data.showFlagsFilteredOnly !== undefined
      ? !!data.showFlagsFilteredOnly
      : false;
  const whitelist = data.whitelist || DEFAULT_WHITELIST;
  const blacklist = data.blacklist || DEFAULT_BLACKLIST;
  setHandleLists(whitelist, blacklist);

      const enabledFromStorage =
        data.extensionEnabled !== undefined
          ? data.extensionEnabled
          : data.enabled;

      applyEnabledState(enabledFromStorage !== false);

      recomputeCacheMatches();
      if (noJeetEnabled) filterPage();
    }
  );
}

function applyEnabledState(enabled) {
  noJeetEnabled = enabled;
  if (noJeetEnabled) {
    setExtensionStatus("active");
    filterPage();
  } else {
    setExtensionStatus("off");
    clearOverlays();
    resetCheckedFlags();
    handleQueue.length = 0;
  }
}

// react live to changes from options page
if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync") {
      if (changes.extensionEnabled || changes.enabled) {
        const newVal = changes.extensionEnabled
          ? changes.extensionEnabled.newValue
          : changes.enabled.newValue;
        applyEnabledState(newVal !== false);
      }

      if (changes.filterMode) {
        filterMode = changes.filterMode.newValue || "blocklist";
        recomputeCacheMatches();
        resetCheckedFlags();
        if (noJeetEnabled) filterPage();
      }

      if (changes.showFlags) {
        showFlags = !!changes.showFlags.newValue;
        resetCheckedFlags();
        if (noJeetEnabled) filterPage();
      }

      if (changes.showFlagsFilteredOnly) {
        showFlagsFilteredOnly = !!changes.showFlagsFilteredOnly.newValue;
        resetCheckedFlags();
        if (noJeetEnabled) filterPage();
      }

      if (changes.fetchNewAccounts) {
        fetchNewAccounts = !!changes.fetchNewAccounts.newValue;
        if (!fetchNewAccounts) handleQueue.length = 0;
      }

      if (changes.sharedDbEnabled) {
        sharedDbEnabled = !!changes.sharedDbEnabled.newValue;
      }

      if (changes.hideMode) {
        hideMode = changes.hideMode.newValue || "blur";
        resetCheckedFlags();
        filterPage();
      }

      if (changes.blockedValues || changes.blockedCountries) {
        const updatedList =
          changes.blockedValues?.newValue ||
          changes.blockedCountries?.newValue ||
          DEFAULT_BLOCKED;
        blockedCountries = updatedList;
        recomputeCacheMatches();
        resetCheckedFlags();
        if (noJeetEnabled) filterPage();
      }

      if (changes.whitelist || changes.blacklist) {
        const whitelist =
          changes.whitelist?.newValue || Array.from(whitelistHandles);
        const blacklist =
          changes.blacklist?.newValue || Array.from(blacklistHandles);
        setHandleLists(whitelist, blacklist);
        resetCheckedFlags();
        if (noJeetEnabled) filterPage();
      }
    }
  });
}

// -----------------------------
// Persistent DB helpers
// -----------------------------
function loadLocalDB() {
  // no-op: cache now lives in chrome.storage.local, no background ping needed
}

function saveEntryToLocalDB(handle, country) {
  if (!handle) return;
  if (!sharedDbEnabled) bgCachePut(handle, country);
  submitToSharedDB(handle, country);
}

const SHARED_DB_URL = "https://flagged.pillgates777.workers.dev/submit";
const SHARED_LOOKUP_URL = "https://flagged.pillgates777.workers.dev/lookup";
const submittedHandles = new Set(); // session-level dedup — skip re-submitting known handles

// Batch pending worker lookups (flush every 50ms, max 50 per request)
const sharedLookupPending = new Map(); // handle → resolve
let sharedLookupTimer = null;

function lookupFromSharedDB(handle) {
  return new Promise((resolve) => {
    sharedLookupPending.set(handle, resolve);
    if (!sharedLookupTimer) {
      sharedLookupTimer = setTimeout(flushSharedLookups, 50);
    }
  });
}

async function flushSharedLookups() {
  sharedLookupTimer = null;
  const handles = [...sharedLookupPending.keys()];
  const resolvers = new Map(sharedLookupPending);
  sharedLookupPending.clear();

  for (let i = 0; i < handles.length; i += 50) {
    const batch = handles.slice(i, i + 50);
    try {
      const res = await fetch(`${SHARED_LOOKUP_URL}?users=${batch.join(",")}`);
      if (res.ok) {
        const data = await res.json();
        for (const h of batch) resolvers.get(h)?.(data[h] || null);
      } else {
        for (const h of batch) resolvers.get(h)?.(null);
      }
    } catch {
      for (const h of batch) resolvers.get(h)?.(null);
    }
  }
}

function submitToSharedDB(handle, country) {
  if (!handle) return;
  if (!country) country = "unknown";
  if (submittedHandles.has(handle)) return;
  submittedHandles.add(handle);
  try {
    fetch(SHARED_DB_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle, country }),
      keepalive: true
    }).catch(() => {});
  } catch (_) {}
}

// -----------------------------
// Helpers
// -----------------------------
function normalizeCountryName(country) {
  if (!country) return "";
  return String(country)
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function isNonEUEurope(normalized) {
  if (!normalized) return false;
  return (
    normalized.includes("non eu") ||
    normalized.includes("non-eu") ||
    normalized.includes("non european") ||
    normalized.includes("non-european") ||
    normalized.includes("(non eu") ||
    normalized.includes("(non-eu")
  );
}

function isCountryInFilterList(country) {
  const normalizedCountry = normalizeCountryName(country);
  const countryCode = countryCodeFromName(country);
  if (!normalizedCountry) {
    // allow blocking accounts with no reported location by adding "unknown" or "null" to the list
    return blockedCountries.some((c) =>
      UNKNOWN_COUNTRY_TERMS.has(normalizeCountryName(c))
    );
  }

  return blockedCountries.some((c) => {
    const normalizedBlocked = normalizeCountryName(c);
    if (!normalizedBlocked) return false;
    if (normalizedCountry === normalizedBlocked) return true;

    const blockedCode = countryCodeFromName(c);
    if (countryCode && blockedCode && countryCode === blockedCode) return true;

    return false;
  });
}

function computeShouldFilter(matchesList) {
  if (filterMode === "allowlist") {
    return !matchesList;
  }

  if (filterMode === "flag_only") {
    return false;
  }

  // blocklist default
  return matchesList;
}

function ensureTooltip() {
  if (tooltipEl) return tooltipEl;
  const el = document.createElement("div");
  el.style.position = "fixed";
  el.style.zIndex = "999999";
  el.style.pointerEvents = "none";
  el.style.background = "rgba(0,0,0,0.9)";
  el.style.color = "#fff";
  el.style.padding = "6px 10px";
  el.style.borderRadius = "8px";
  el.style.fontSize = "13px";
  el.style.fontWeight = "600";
  el.style.fontFamily =
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  el.style.boxShadow = "0 4px 12px rgba(0,0,0,0.25)";
  el.style.opacity = "0";
  el.style.transition = "opacity 80ms ease, transform 80ms ease";
  el.style.transform = "translateY(-2px)";
  document.body.appendChild(el);
  tooltipEl = el;
  return tooltipEl;
}

function hideTooltip() {
  if (!tooltipEl) return;
  tooltipEl.style.opacity = "0";
}

function showTooltip(text, clientX, clientY) {
  const el = ensureTooltip();
  el.textContent = text;
  const margin = 12;
  const maxWidth = Math.min(window.innerWidth - margin * 2, 280);
  el.style.maxWidth = `${maxWidth}px`;
  el.style.left = `${Math.min(clientX + margin, window.innerWidth - margin - maxWidth)}px`;
  el.style.top = `${Math.max(clientY - 10, margin)}px`;
  el.style.opacity = "1";
  el.style.transform = "translateY(0)";
}

// -----------------------------
// Flag badge context menu
// -----------------------------
let flagContextMenu = null;

function hideFlagContextMenu() {
  if (flagContextMenu) {
    flagContextMenu.remove();
    flagContextMenu = null;
  }
}

function showFlagContextMenu(handle, badge, clientX, clientY) {
  hideFlagContextMenu();

  const menu = document.createElement("div");
  menu.style.cssText = [
    "position:fixed",
    `left:${clientX}px`,
    `top:${clientY}px`,
    "z-index:1000000",
    "background:#1a1a1a",
    "border:1px solid rgba(255,255,255,0.12)",
    "border-radius:10px",
    "padding:4px",
    "box-shadow:0 8px 24px rgba(0,0,0,0.5)",
    "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Helvetica Neue',Arial,sans-serif",
    "font-size:13px",
    "min-width:170px",
  ].join(";");

  const item = document.createElement("div");
  item.textContent = `Refetch @${handle}`;
  item.style.cssText = [
    "padding:8px 12px",
    "border-radius:7px",
    "cursor:pointer",
    "color:#e8e8e8",
    "white-space:nowrap",
  ].join(";");
  item.addEventListener("mouseenter", () => { item.style.background = "rgba(255,255,255,0.08)"; });
  item.addEventListener("mouseleave", () => { item.style.background = ""; });
  item.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    hideFlagContextMenu();
    refetchHandle(handle, badge);
  });

  menu.appendChild(item);
  document.body.appendChild(menu);
  flagContextMenu = menu;

  // Keep it on screen
  requestAnimationFrame(() => {
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth - 8) menu.style.left = `${window.innerWidth - rect.width - 8}px`;
    if (rect.bottom > window.innerHeight - 8) menu.style.top = `${window.innerHeight - rect.height - 8}px`;
  });
}

function refetchHandle(handle, badge) {
  const key = canonicalHandle(handle);
  if (!key) return;

  // Clear in-memory caches
  countryCache.delete(key);
  dbLookupPromises.delete(key);

  // Clear from persistent storage
  try { chrome.storage.local.remove("fc_" + key); } catch (_) {}

  // Remove the badge from DOM so it disappears while refetching
  badge.remove();

  // Re-enqueue — bypasses the "already cached" guard since we deleted it
  handleQueue.push(key);
}

document.addEventListener("click", () => hideFlagContextMenu(), true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideFlagContextMenu(); });

function initRegionLookup() {
  if (regionDisplayNames) return;
  try {
    regionDisplayNames = new Intl.DisplayNames(["en"], { type: "region" });
    ISO_REGION_CODES.forEach((code) => {
      const name = regionDisplayNames.of(code);
      if (name) {
        REGION_NAME_TO_CODE.set(normalizeCountryName(name), code);
      }
    });
  } catch (e) {
    regionDisplayNames = null;
  }
}

function continentCodeToSymbol(code) {
  if (!code) return null;
  const upper = code.toUpperCase();
  return CONTINENT_SYMBOLS[upper] || upper;
}

function continentFromCode(code) {
  if (!code) return null;
  const upper = code.toUpperCase();
  for (const [abbr, codes] of Object.entries(CONTINENT_GROUPS)) {
    if (codes.includes(upper)) return continentCodeToSymbol(abbr);
  }
  return null;
}

function countryCodeFromName(country) {
  if (!country) return null;
  const normalized = normalizeCountryName(country);
  if (!normalized) return null;

  if (normalized.length === 2 && ISO_REGION_SET.has(country.toUpperCase())) {
    return country.toUpperCase();
  }

  if (COUNTRY_NAME_OVERRIDES[normalized]) {
    return COUNTRY_NAME_OVERRIDES[normalized];
  }

  initRegionLookup();
  if (REGION_NAME_TO_CODE.has(normalized)) {
    return REGION_NAME_TO_CODE.get(normalized);
  }

  return null;
}

function codeToFlagEmoji(code) {
  if (!code || code.length !== 2) return null;
  const upper = code.toUpperCase();
  const A = 0x1f1e6;
  const first = upper.charCodeAt(0);
  const second = upper.charCodeAt(1);
  if (first < 65 || first > 90 || second < 65 || second > 90) return null;
  return String.fromCodePoint(A + (first - 65)) + String.fromCodePoint(A + (second - 65));
}

// Convert a flag emoji (regional indicator pair) to X's Twemoji CDN URL.
// abs.twimg.com is already in X's CSP, so these images load without extra permissions.
function flagEmojiToTwemojiUrl(emoji) {
  if (!emoji) return null;
  const pts = [...emoji].map(c => c.codePointAt(0));
  if (pts.length !== 2) return null;
  const BASE = 0x1f1e6;
  if (pts[0] < BASE || pts[0] > 0x1f1ff || pts[1] < BASE || pts[1] > 0x1f1ff) return null;
  return `https://abs.twimg.com/emoji/v2/72x72/${pts[0].toString(16)}-${pts[1].toString(16)}.png`;
}

function countryToFlag(country) {
  if (!country) return UNKNOWN_LOCATION_FLAG;
  const normalized = normalizeCountryName(country);
  if (UNKNOWN_COUNTRY_TERMS.has(normalized)) return UNKNOWN_LOCATION_FLAG;
  if (isNonEUEurope(normalized)) return continentCodeToSymbol("AFR");

  if (normalized.includes("europe")) {
    return codeToFlagEmoji("EU") || "🇪🇺";
  }
  const continentCode = CONTINENT_ABBREV[normalized];
  if (continentCode) return continentCodeToSymbol(continentCode);
  const code = countryCodeFromName(country);
  if (!code) return null;
  return codeToFlagEmoji(code) || code;
}

function countryToContinent(country) {
  const code = countryCodeFromName(country);
  if (code) {
    return continentFromCode(code);
  }
  const normalized = normalizeCountryName(country);
  if (isNonEUEurope(normalized)) return continentCodeToSymbol("AFR");
  if (normalized.includes("europe")) return codeToFlagEmoji("EU") || "🇪🇺";
  const continentCode = CONTINENT_ABBREV[normalized];
  if (continentCode) return continentCodeToSymbol(continentCode);
  return null;
}

function buildCacheEntry(country, lastChecked = Date.now()) {
  const matchesList = isCountryInFilterList(country);
  const shouldFilter = computeShouldFilter(matchesList);
  const flag = countryToFlag(country);
  const continent = countryToContinent(country);
  return {
    country: country || null,
    matchesList,
    shouldFilter,
    flag,
    continent,
    lastFetched: lastChecked || Date.now()
  };
}

function recomputeCacheMatches() {
  for (const [handle, entry] of countryCache.entries()) {
    const updated = buildCacheEntry(entry.country, entry.lastFetched);
    countryCache.set(handle, updated);
  }
}

function normalizeHandleValue(raw) {
  if (!raw) return "";
  const trimmed = String(raw).trim();
  if (!trimmed) return "";
  return trimmed.replace(/^@/, "").toLowerCase();
}

function canonicalHandle(raw) {
  return normalizeHandleValue(raw);
}

function setHandleLists(whitelist, blacklist) {
  whitelistHandles = new Set(
    (whitelist || []).map((h) => normalizeHandleValue(h)).filter(Boolean)
  );
  blacklistHandles = new Set(
    (blacklist || []).map((h) => normalizeHandleValue(h)).filter(Boolean)
  );
}

function isWhitelisted(handle) {
  if (!handle) return false;
  return whitelistHandles.has(normalizeHandleValue(handle));
}

function isBlacklisted(handle) {
  if (!handle) return false;
  return blacklistHandles.has(normalizeHandleValue(handle));
}

function matchesPermalinkTweet(el) {
  const permalinkId = getPermalinkStatusId();
  if (!isPermalinkView() || !permalinkId) return false;
  const links = Array.from(el.querySelectorAll('a[href*="/status/"]'));
  if (isNewXLayout()) {
    links.push(...el.querySelectorAll('[data-href*="/status/"]'));
    const wrapper = el.closest('[data-href*="/status/"]');
    if (wrapper) links.push(wrapper);
  }
  for (const link of links) {
    const href = link.getAttribute("href") || link.getAttribute("data-href") || "";
    const match = href.match(/\/status\/(\d+)/);
    if (match && match[1] === permalinkId) {
      return true;
    }
  }
  return false;
}

function isRecommendedDetailTweet(el) {
  if (!isPermalinkView()) return false;

  const socialContext = el.querySelector('[data-testid="socialContext"]');
  if (socialContext) {
    const text = (socialContext.textContent || "").toLowerCase();
    if (RECOMMENDED_LABEL_MARKERS.some((marker) => text.includes(marker))) {
      return true;
    }
  }

  const labeledAncestor = el.closest('section[aria-label], div[aria-label]');
  if (labeledAncestor) {
    const label = (labeledAncestor.getAttribute("aria-label") || "").toLowerCase();
    if (RECOMMENDED_LABEL_MARKERS.some((marker) => label.includes(marker))) {
      return true;
    }
  }

  return false;
}

function shouldBypassFiltering(el, { isBlacklisted: isBlack = false } = {}) {
  if (!isPermalinkView() || isBlack) return false;
  if (matchesPermalinkTweet(el)) return true;
  if (isRecommendedDetailTweet(el)) return true;
  return false;
}

function requestCacheEntry(handle) {
  if (!handle) return Promise.resolve(null);
  if (countryCache.has(handle)) {
    return Promise.resolve(countryCache.get(handle));
  }

  if (dbLookupPromises.has(handle)) {
    return dbLookupPromises.get(handle);
  }

  const promise = (sharedDbEnabled ? Promise.resolve(null) : bgCacheGet(handle))
    .then(async (stored) => {
      if (!sharedDbEnabled && stored && Object.prototype.hasOwnProperty.call(stored, "country")) {
        const entry = buildCacheEntry(stored.country);
        countryCache.set(handle, entry);
        return entry;
      }
      // Check shared worker DB before hitting X API
      const workerEntry = await lookupFromSharedDB(handle);
      if (workerEntry && typeof workerEntry.country === "string") {
        if (!sharedDbEnabled) bgCachePut(handle, workerEntry.country);
        const entry = buildCacheEntry(workerEntry.country);
        countryCache.set(handle, entry);
        return entry;
      }
      if (fetchNewAccounts) enqueue(handle);
      return null;
    })
    .catch(() => {
      if (fetchNewAccounts) enqueue(handle);
      return null;
    })
    .finally(() => {
      dbLookupPromises.delete(handle);
    });

  dbLookupPromises.set(handle, promise);
  return promise;
}

function buildQueryUrl(handle) {
  const vars = encodeURIComponent(JSON.stringify({ screenName: handle }));
  return `https://x.com/i/api/graphql/${QUERY_ID}/AboutAccountQuery?variables=${vars}`;
}

function buildNewQueryUrl(handle) {
  const vars = encodeURIComponent(JSON.stringify({ screenName: handle }));
  return `https://api.x.com/graphql/${NEW_QUERY_ID}/AboutAccountQuery?variables=${vars}`;
}

function aboutResultOf(json) {
  return json?.data?.user_result_by_screen_name?.result || null;
}

// api.x.com is cross-origin for x.com pages, so ask the background service worker
// (which has host permission for api.x.com) and fall back to a direct fetch.
async function fetchNewAboutAccount(handle, csrf) {
  const url = buildNewQueryUrl(handle);
  try {
    const viaBackground = await new Promise((resolve) => {
      try {
        if (!chrome.runtime?.id || !chrome.runtime.sendMessage) return resolve(null);
        chrome.runtime.sendMessage({ type: "flagged:fetch-about", url, csrf: csrf || "" }, (res) => {
          if (chrome.runtime.lastError || !res) return resolve(null);
          resolve(res);
        });
      } catch (_) {
        resolve(null);
      }
    });
    if (viaBackground && typeof viaBackground.status === "number" && viaBackground.status > 0) {
      return viaBackground; // { status, json }
    }
  } catch (_) {}

  try {
    const res = await fetch(url, {
      method: "GET",
      credentials: "include",
      headers: { "Authorization": X_BEARER, "X-Csrf-Token": csrf || "" }
    });
    let json = null;
    try { json = await res.json(); } catch (_) {}
    return { status: res.status, json };
  } catch (_) {
    return null;
  }
}

function getHandleFromTweet(tweetEl) {
  const a = tweetEl.querySelector('a[href^="/"][role="link"]');
  if (!a) return null;

  const href = a.getAttribute("href") || "";
  const part = href.split("/").filter(Boolean)[0];
  if (!part) return null;

  if (RESERVED_PATHS.has(part))
    return null;

  return part;
}

function getAuthorHandle(tweetEl) {
  const authorLink = tweetEl.querySelector(
    'div[data-testid="User-Name"] a[href^="/"][role="link"]'
  );
  if (authorLink) {
    const href = authorLink.getAttribute("href") || "";
    const part = href.split("/").filter(Boolean)[0];
    if (part) return part;
  }
  const classic = getHandleFromTweet(tweetEl);
  if (classic) return classic;
  if (isNewXLayout()) return getNewLayoutAuthorHandle(tweetEl);
  return null;
}

function getHandleFromUserCell(cellEl) {
  // Prefer href-based handles
  const link =
    cellEl.querySelector('a[href^="/"][role="link"]') ||
    cellEl.querySelector('a[href^="/"]');

  if (link) {
    const href = link.getAttribute("href") || "";
    const part = href.split("/").filter(Boolean)[0] || null;
    if (part && !part.startsWith("i")) return part; // normal handle paths
  }

  // Fallback: look for visible @handle text inside the cell
  const handleSpan = Array.from(cellEl.querySelectorAll("span, div")).find(
    (node) => {
      const text = (node.textContent || "").trim();
      return /^@[\w.]+$/i.test(text);
    }
  );

  if (handleSpan) {
    return handleSpan.textContent.replace(/^@/, "");
  }

  if (isNewXLayout()) {
    const fromHref = newLayoutProfileHandle(cellEl.getAttribute("data-href") || "");
    if (fromHref) return fromHref;
    const fromText = newLayoutHandleText(cellEl, null);
    if (fromText) return fromText;
  }

  // Fallback: aria-labels often contain "@handle"
  const withAria = [cellEl, ...Array.from(cellEl.querySelectorAll("[aria-label]"))];
  for (const node of withAria) {
    const label = (node.getAttribute("aria-label") || "").trim();
    const m = label.match(/@([\w.]+)/);
    if (m && m[1]) return m[1];
  }

  return null;
}


function enqueue(handle) {
  if (!noJeetEnabled) return;
  if (!fetchNewAccounts) return;
  const key = canonicalHandle(handle);
  if (!key) return;
  if (countryCache.has(key)) return;
  const retryAt = failedLookupRetryAt.get(key);
  if (retryAt && Date.now() < retryAt) return;
  if (handleQueue.includes(key)) return;
  handleQueue.push(key);
}

// Failed X lookups are NOT cached as "unknown" (that used to stick until reload).
// They are retried after a short cooldown so a broken endpoint can't cause a request loop.
const failedLookupRetryAt = new Map();
const FAILED_LOOKUP_RETRY_MS = 60 * 1000;
let failedLookupRetryTimer = null;

function markLookupFailed(handle) {
  failedLookupRetryAt.set(handle, Date.now() + FAILED_LOOKUP_RETRY_MS);
  if (!failedLookupRetryTimer) {
    failedLookupRetryTimer = setTimeout(() => {
      failedLookupRetryTimer = null;
      const now = Date.now();
      for (const [h, t] of failedLookupRetryAt.entries()) {
        if (t <= now) failedLookupRetryAt.delete(h);
      }
      try {
        if (noJeetEnabled) filterPage();
      } catch (_) {}
    }, FAILED_LOOKUP_RETRY_MS + 50);
  }
}

// -----------------------------
// Fetch account country (GET/POST with method toggling)
// -----------------------------
// X has separate rate limit buckets for GET and POST on the same GraphQL endpoint.
// We track which method is currently rate-limited so we can immediately fall back
// to the other one. Only when both are exhausted do we apply the full cooldown.
let usePostMethod = false;
let getRateLimitedUntil = 0;
let postRateLimitedUntil = 0;

async function processQueue() {
  if (!noJeetEnabled) return;
  if (!fetchNewAccounts) return;
  if (Date.now() < rateLimitedUntil) {
    setExtensionStatus("rate_limited");
    return;
  }
  if (activeFetches >= MAX_ACTIVE) return;

  const handle = handleQueue.shift();
  if (!handle) return;

  activeFetches++;

  try {
    let csrf = null;
    const m = document.cookie.match(/(?:^|;\s*)ct0=([^;]+)/);
    if (m) csrf = decodeURIComponent(m[1]);

    const url = buildQueryUrl(handle);

    // Pick the method whose bucket isn't currently rate-limited.
    // If both are exhausted, usePostMethod stays as-is and we rely on rateLimitedUntil above.
    const now = Date.now();
    if (usePostMethod && now < postRateLimitedUntil) usePostMethod = false;
    if (!usePostMethod && now < getRateLimitedUntil) usePostMethod = true;
    const method = usePostMethod ? "POST" : "GET";

    let res = null;
    try {
      res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          "Authorization": X_BEARER,
          "X-Csrf-Token": csrf || ""
        }
      });
    } catch (e) {
      res = null; // network error on the classic endpoint — try the fallback below
    }

    if (res && res.status === 429) {
      // Mark this method's bucket as exhausted and flip to the other one.
      if (usePostMethod) {
        postRateLimitedUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
        usePostMethod = false;
      } else {
        getRateLimitedUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
        usePostMethod = true;
      }

      // Re-queue the handle so it gets retried with the other method.
      handleQueue.unshift(handle);

      // Only apply the full cooldown when both buckets are exhausted.
      const bothExhausted = Date.now() < getRateLimitedUntil && Date.now() < postRateLimitedUntil;
      if (bothExhausted) {
        rateLimitedUntil = Math.min(getRateLimitedUntil, postRateLimitedUntil);
        try { chrome.storage.local.set({ rateLimitedUntil }); } catch (_) {}
        setExtensionStatus("rate_limited");
        handleQueue.length = 0; // clear backlog — only re-queue what's visible after backoff
      }
      return;
    }

    let json = null;
    if (res && res.ok) {
      try {
        json = await res.json();
      } catch (e) {
        json = null;
      }
    }

    let result = aboutResultOf(json);

    // Fallback: X's rebuilt app serves AboutAccountQuery from api.x.com with a
    // different persisted id. Only used when the classic lookup gave no account.
    if (!result) {
      const fb = await fetchNewAboutAccount(handle, csrf);
      if (fb && fb.status === 429) {
        rateLimitedUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
        try { chrome.storage.local.set({ rateLimitedUntil }); } catch (_) {}
        setExtensionStatus("rate_limited");
        if (!handleQueue.includes(handle)) handleQueue.unshift(handle);
        return;
      }
      result = fb ? aboutResultOf(fb.json) : null;
    }

    if (!result) {
      // Lookup failed (endpoint/query id rejected, network error, bad JSON).
      // Do not cache it as "unknown"; allow a retry after the cooldown.
      markLookupFailed(handle);
      return;
    }

    failedLookupRetryAt.delete(handle);
    const country = result?.about_profile?.account_based_in || null;

    countryCache.set(handle, buildCacheEntry(country));
    saveEntryToLocalDB(handle, country); // <-- persist to DB

    if (noJeetEnabled) {
      setExtensionStatus("active");
      try { chrome.storage.local.remove("rateLimitedUntil"); } catch (_) {}
    }
  } catch (e) {
    markLookupFailed(handle);
  } finally {
    activeFetches--;
    filterPage();
  }
}

// --- Init lifecycle ---
let started = false;

function clearOverlays() {
  document.querySelectorAll(`.${OVERLAY_CLASS}`).forEach((overlay) => {
    const parent = overlay.parentElement;
    overlay.remove();
    if (parent) {
      delete parent.dataset.flaggedBlured;
      delete parent.dataset.flaggedRevealed;
    }
  });
}

function resetCheckedFlags() {
  document
    .querySelectorAll('article[data-testid="tweet"], div[data-testid="UserCell"], [' + NODE_ATTR + ']')
    .forEach((el) => {
      delete el.dataset.flaggedChecked;
      delete el.dataset.flaggedBlured;
      delete el.dataset.flaggedRevealed;
      if (el.dataset.flaggedHidden === "1") {
        el.style.display = "";
      }
      delete el.dataset.flaggedHidden;
      delete el.dataset.flaggedEnqueued;
      delete el.dataset.flaggedEnqueuedAuthor;
      delete el.dataset.flaggedProcessed;
      delete el.dataset.flaggedProcessedAuthor;
      delete el.dataset.flaggedDbLookup;
      delete el.dataset.flaggedDbLookupAuthor;
      removeFlagBadges(el);
    });
}

function clearElementState(el) {
  const overlay = el.querySelector(`.${OVERLAY_CLASS}`);
  if (overlay) overlay.remove();
  if (el.dataset.flaggedHidden === "1") {
    el.style.display = "";
  }
  removeFlagBadges(el);
  delete el.dataset.flaggedBlured;
  delete el.dataset.flaggedRevealed;
  delete el.dataset.flaggedHidden;
}

function hideElement(el) {
  clearElementState(el);
  el.style.display = "none";
  el.dataset.flaggedHidden = "1";
}

function removeFlagBadges(root) {
  if (!root) return;
  root.querySelectorAll(`.${FLAG_BADGE_CLASS}`).forEach((badge) => badge.remove());
}

function shouldShowFlag(cached) {
  if (!showFlags) return false;
  if (!cached || !cached.flag) return false;
  if (showFlagsFilteredOnly) return !!cached.matchesList;
  return true;
}

function renderFlagBadge(el, cached, handle) {
  if (!shouldShowFlag(cached)) {
    removeFlagBadges(el);
    return;
  }

  // Prefer explicit user name containers, otherwise fall back to the provided element
  const nameContainer =
    el.querySelector('div[data-testid="User-Name"]') ||
    el.querySelector('div[data-testid="UserName"]') ||
    (isNewXLayout() ? getNewLayoutNameContainer(el) : null) ||
    el;

  const target =
    nameContainer.querySelector('a[href^="/"][role="link"]') ||
    nameContainer.querySelector('a[href^="/"]') ||
    nameContainer;

  if (!target) return;

  const inlineRow =
    nameContainer.querySelector('div[dir="auto"] span[dir="auto"]') ||
    nameContainer.querySelector('div[dir="auto"]') ||
    nameContainer.querySelector('span[dir="auto"]') ||
    nameContainer.firstElementChild ||
    target;

  removeFlagBadges(inlineRow);

  const flag = cached.flag || null;
  const continentText = cached.continent || "";
  const isGovBadge = !cached.country && handle && govHandles.has(canonicalHandle(handle));
  const locationText = cached.country || continentText || (isGovBadge ? "Government (no location provided)" : "unknown");

  let label = flag || locationText;

  const badge = document.createElement("span");
  badge.className = FLAG_BADGE_CLASS;
  badge.style.marginLeft = "6px";
  badge.style.setProperty("fontSize", "14px", "important");
  badge.style.lineHeight = "1.2";
  badge.style.fontWeight = "700";
  badge.style.fontFamily =
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  badge.style.verticalAlign = "middle";
  badge.style.alignSelf = "center";
  badge.style.userSelect = "none";
  badge.style.filter = "drop-shadow(0 1px 2px rgba(0,0,0,0.35))";
  badge.style.display = "inline-flex";
  badge.style.alignItems = "center";

  // Use X's own Twemoji CDN for country flag emoji — works on Windows too.
  // Fall back to plain text for globe/continent symbols which render fine everywhere.
  const twemojiUrl = flag ? flagEmojiToTwemojiUrl(flag) : null;
  if (twemojiUrl) {
    const img = document.createElement("img");
    img.src = twemojiUrl;
    img.alt = label;
    img.style.width = "16px";
    img.style.height = "16px";
    img.style.display = "inline-block";
    img.style.verticalAlign = "middle";
    img.style.flexShrink = "0";
    img.style.objectFit = "contain";
    // Pre-render text fallback hidden. On error, toggle visibility via style only —
    // not via DOM structure changes, which would fire the MutationObserver and re-trigger filterPage.
    const textFallback = document.createElement("span");
    textFallback.textContent = label;
    textFallback.style.display = "none";
    img.addEventListener("error", () => { img.style.display = "none"; textFallback.style.display = ""; });
    badge.appendChild(img);
    badge.appendChild(textFallback);
  } else {
    badge.textContent = label;
  }
  badge.setAttribute(
    "aria-label",
    `Account location: ${cached.country || (isGovBadge ? "Government (no location provided)" : "unknown")}${continentText ? ` (${continentText})` : ""}`
  );
  // Use a data attribute instead of title to avoid the browser's native tooltip
  // doubling up with our custom one.
  const tooltipText = cached.country || (isGovBadge ? "Government (no location provided)" : "unknown");
  badge.addEventListener("mouseenter", (e) => showTooltip(tooltipText, e.clientX, e.clientY));
  badge.addEventListener("mousemove", (e) => showTooltip(tooltipText, e.clientX, e.clientY));
  badge.addEventListener("mouseleave", hideTooltip);

  const badgeHandle = handle ? canonicalHandle(handle) : null;
  if (badgeHandle) {
    badge.dataset.flaggedHandle = badgeHandle;
    badge.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideTooltip();
      showFlagContextMenu(badgeHandle, badge, e.clientX, e.clientY);
    });
  }

  const nameSpan =
    inlineRow.querySelector('span[dir="auto"] span') ||
    inlineRow.querySelector('span[dir="auto"]') ||
    inlineRow.querySelector("span");

  if (nameSpan && nameSpan.parentElement) {
    nameSpan.parentElement.insertBefore(badge, nameSpan.nextSibling);
    return;
  }

  // fallback: append to inlineRow
  inlineRow.appendChild(badge);
}

// -----------------------------
// Blur overlay
// -----------------------------
function addOverlay(el, country, isBlacklisted = false) {
  if (!noJeetEnabled) return;
  if (el.dataset.flaggedHidden === "1") return;
  if (el.dataset.flaggedBlured === "1" || el.dataset.flaggedRevealed === "1") return;

  const overlay = document.createElement("div");
  overlay.className = OVERLAY_CLASS;
  overlay.style.position = "absolute";
  overlay.style.inset = "0";
  overlay.style.backdropFilter = "blur(6px)";
  overlay.style.background = "rgba(0,0,0,0.2)";
  overlay.style.zIndex = "9999";

  const countryLabel = country || "unknown";
  const btn = document.createElement("button");
  if (isBlacklisted) {
    btn.innerHTML = `<div>user is on your</div><div>⚠️blacklist⚠️</div><div>click to reveal</div>`;
  } else {
    // Use textContent for countryLabel — it comes from storage and must not be interpolated
    // into innerHTML (XSS: a malicious imported JSON could inject scripts into x.com's context).
    const d1 = document.createElement("div"); d1.textContent = "user is from";
    const d2 = document.createElement("div"); d2.textContent = `⚠️${countryLabel}⚠️`;
    const d3 = document.createElement("div"); d3.textContent = "click to reveal";
    btn.append(d1, d2, d3);
  }
  btn.style.position = "absolute";
  btn.style.top = "50%";
  btn.style.left = "50%";
  btn.style.transform = "translate(-50%, -50%)";
  btn.style.padding = "6px 12px";
  btn.style.background = "rgba(0,0,0,0.9)";
  btn.style.color = "#fff";
  btn.style.borderRadius = "999px";
  btn.style.border = "none";
  btn.style.cursor = "pointer";
  btn.style.textAlign = "center";
  btn.style.whiteSpace = "normal";
  btn.style.maxWidth = "220px";
  btn.style.display = "flex";
  btn.style.flexDirection = "column";
  btn.style.gap = "2px";
  btn.style.fontFamily =
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  btn.style.fontWeight = "700";
  btn.style.fontSize = "12px";
  btn.style.lineHeight = "1.35";
  btn.style.alignItems = "center";

  btn.onclick = (e) => {
    e.stopPropagation();
    overlay.remove();
    el.dataset.flaggedRevealed = "1";
  };

  overlay.appendChild(btn);

  if (getComputedStyle(el).position === "static") {
    el.style.position = "relative";
  }

  el.appendChild(overlay);
  el.dataset.flaggedBlured = "1";
}

// -----------------------------
// Government badge detection
// -----------------------------
function hasGovernmentBadge(el) {
  const nameEl = el.querySelector('[data-testid="User-Name"], [data-testid="UserName"]') || el;
  if (nameEl.querySelector('[data-testid="icon-verified"] path[fill="#829aab"]')) return true;
  if (isNewXLayout()) {
    // Rebuilt app draws the grey government check as #icon-verified-government-*.
    const isPost = el.tagName === "ARTICLE";
    return Array.from(el.querySelectorAll('svg[data-icon^="icon-verified-government"], use[href^="#icon-verified-government"]'))
      .some((n) => !isPost || n.closest("article") === el);
  }
  return false;
}

function isGovFiltered(handle) {
  if (!handle || !govHandles.has(handle)) return false;
  if (blacklistHandles.has("gov") || blacklistHandles.has("government")) return true;
  return blockedCountries.some(c => { const n = (c || "").trim().toLowerCase(); return n === "gov" || n === "government"; });
}

// -----------------------------
// Per-element logic
// -----------------------------
function applyFilterToElement(el, cached, handle) {
  clearElementState(el);

  const isWhite = handle ? isWhitelisted(handle) : false;
  const isBlack = handle ? isBlacklisted(handle) : false;
  const bypass = shouldBypassFiltering(el, { isBlacklisted: isBlack });
  const isSelf = !!(ownHandle && handle && canonicalHandle(handle) === ownHandle);

  const displayCached = (handle && govHandles.has(handle))
    ? { flag: "🏛️", country: null, matchesList: true, shouldFilter: false, continent: null }
    : cached;
  if (displayCached) renderFlagBadge(el, displayCached, handle);

  if (isWhite) return;
  if (bypass) return;
  if (isSelf) return;
  if (isBookmarksView()) return;

  const isGov = isGovFiltered(handle);
  const shouldFilter = isBlack || isGov || (cached && cached.shouldFilter);

  if (!shouldFilter) return;
  if (!cached && !isBlack && !isGov) return;

  if (hideMode === "hide") {
    hideElement(el);
    return;
  }

  addOverlay(el, isGov && !isBlack ? "Government" : (cached?.country || null), isBlack);
}

function checkTweet(tweetEl) {
  if (!noJeetEnabled) return;

  const rawHandle = getAuthorHandle(tweetEl);
  const authorHandle = canonicalHandle(rawHandle);

  if (!authorHandle) return;

  if (!govHandles.has(authorHandle) && hasGovernmentBadge(tweetEl)) {
    govHandles.add(authorHandle);
  }

  const isBlack = isBlacklisted(authorHandle);
  const cachedAuthor = countryCache.get(authorHandle);

  if (cachedAuthor) {
    if (tweetEl.dataset.flaggedProcessedAuthor !== "1") {
      applyFilterToElement(tweetEl, cachedAuthor, authorHandle);
      tweetEl.dataset.flaggedProcessedAuthor = "1";
    }
    return;
  }

  if (isBlack) {
    if (tweetEl.dataset.flaggedProcessedAuthor !== "1") {
      applyFilterToElement(tweetEl, null, authorHandle);
      tweetEl.dataset.flaggedProcessedAuthor = "1";
    }
  }

  // Always enqueue so we fetch new accounts even if DB lookup stalls
  if (fetchNewAccounts) enqueue(authorHandle);

  if (tweetEl.dataset.flaggedDbLookupAuthor === "1") return;
  tweetEl.dataset.flaggedDbLookupAuthor = "1";

  requestCacheEntry(authorHandle).then((entry) => {
    tweetEl.dataset.flaggedDbLookupAuthor = "0";
    if (!entry && !govHandles.has(authorHandle)) return;
    applyFilterToElement(tweetEl, entry, authorHandle);
    tweetEl.dataset.flaggedProcessedAuthor = "1";
  });
}

function checkUserCell(cellEl) {
  if (!noJeetEnabled) return;

  const handle = canonicalHandle(getHandleFromUserCell(cellEl));
  if (!handle) return;

  if (!govHandles.has(handle) && hasGovernmentBadge(cellEl)) {
    govHandles.add(handle);
  }

  const isBlack = isBlacklisted(handle);

  const cached = countryCache.get(handle);
  if (cached) {
    if (cellEl.dataset.flaggedProcessed !== "1") {
      applyFilterToElement(cellEl, cached, handle);
      cellEl.dataset.flaggedProcessed = "1";
    }
    return;
  }

  if (isBlack) {
    if (cellEl.dataset.flaggedProcessed !== "1") {
      applyFilterToElement(cellEl, null, handle);
      cellEl.dataset.flaggedProcessed = "1";
    }
  }

  if (fetchNewAccounts) enqueue(handle);

  if (cellEl.dataset.flaggedDbLookup === "1") return;
  cellEl.dataset.flaggedDbLookup = "1";

  requestCacheEntry(handle).then((entry) => {
    cellEl.dataset.flaggedDbLookup = "0";
    if (!entry && !govHandles.has(handle)) return;
    applyFilterToElement(cellEl, entry, handle);
    cellEl.dataset.flaggedProcessed = "1";
  });
}


function checkDmProfileCard() {
  if (!noJeetEnabled) return;
  if (!showFlags) return;
  // DM right-panel profile card doesn't use data-testid="UserName".
  // Instead find any profile link (single-segment href) outside tweets/usercells/nav.
  document.querySelectorAll('a[href^="/"]:not([data-flagged-dm])').forEach((linkEl) => {
    if (linkEl.closest('article[data-testid="tweet"]')) return;
    if (linkEl.closest('[data-testid="UserCell"]')) return;
    if (linkEl.closest('nav')) return;
    if (linkEl.closest('[data-testid="SideNav_AccountSwitcher_Button"]')) return;
    if (isNewXLayout() && linkEl.closest("article, [data-href]")) return;
    const href = linkEl.getAttribute("href") || "";
    const parts = href.split("/").filter(Boolean);
    if (parts.length !== 1) return; // only /{handle} links
    if ((linkEl.textContent || "").trimStart().startsWith("@")) return; // skip @handle links
    const handle = canonicalHandle(parts[0]);
    if (!handle || RESERVED_PATHS.has(handle)) return;
    linkEl.dataset.flaggedDm = "1";
    const cached = countryCache.get(handle);
    if (cached) { renderFlagBadge(linkEl, cached, handle); return; }
    requestCacheEntry(handle).then((entry) => {
      if (!entry) return;
      renderFlagBadge(linkEl, entry, handle);
    });
  });
}

function filterPage() {
  if (!noJeetEnabled) {
    clearOverlays();
    resetCheckedFlags();
    handleQueue.length = 0;
    return;
  }

  if (IS_CHAT_VIEW) {
    // Don't run on chat views to avoid noisy console errors and unnecessary work
    clearOverlays();
    resetCheckedFlags();
    handleQueue.length = 0;
    return;
  }

  if (isNewXLayout()) {
    getNewLayoutPosts().forEach((el) => {
      el.setAttribute(NODE_ATTR, "post");
      checkTweet(el);
    });
    getNewLayoutUserCells().forEach((el) => {
      el.setAttribute(NODE_ATTR, "user");
      checkUserCell(el);
    });
    if (location.pathname.startsWith("/messages")) {
      checkDmProfileCard();
    }
    return;
  }

  document
    .querySelectorAll('article[data-testid="tweet"]')
    .forEach(checkTweet);

  document
    .querySelectorAll('div[data-testid="UserCell"]')
    .forEach(checkUserCell);

  if (location.pathname.startsWith("/messages")) {
    checkDmProfileCard();
  }
}

function start() {
  if (started) return;
  if (!document.body) {
    setTimeout(start, 50);
    return;
  }
  started = true;

  refreshOwnHandle();

  // Observe timeline changes (skip chat views)
  if (!IS_CHAT_VIEW) {
    new MutationObserver(() => {
      try {
        if (!ownHandle) refreshOwnHandle();
        filterPage();
      } catch (e) {
        console.warn("[Flagged] filterPage failed", e);
      }
    }).observe(document.body, {
      childList: true,
      subtree: true
    });

    // Run the queue regularly (skip chat views)
    setInterval(() => {
      try {
        processQueue();
      } catch (e) {
        console.warn("[Flagged] processQueue failed", e);
      }
    }, REQUEST_INTERVAL_MS);

    watchNavigation();
  }

  try {
    filterPage();
  } catch (e) {
    console.warn("[Flagged] initial filterPage failed", e);
  }
}

// -----------------------------
// Extension context health check
// -----------------------------
let contextDead = false;

function checkExtensionContext() {
  if (contextDead) return;
  try {
    if (!chrome.runtime?.id) {
      onContextInvalidated();
    }
  } catch (_) {
    onContextInvalidated();
  }
}

function onContextInvalidated() {
  if (contextDead) return;
  contextDead = true;
  showContextBanner();
}

function showContextBanner() {
  if (document.getElementById("flagged-ctx-banner")) return;
  const banner = document.createElement("div");
  banner.id = "flagged-ctx-banner";
  banner.style.cssText = [
    "position:fixed", "top:0", "left:0", "right:0", "z-index:2147483647",
    "display:flex", "align-items:center", "justify-content:center", "gap:12px",
    "padding:10px 16px",
    "background:rgba(20,20,20,0.92)", "backdrop-filter:blur(12px)",
    "border-bottom:1px solid rgba(255,255,255,0.08)",
    "font-family:Inter,-apple-system,sans-serif", "font-size:13px",
    "color:#ccc", "letter-spacing:-0.1px"
  ].join(";");

  const text = document.createElement("span");
  text.textContent = "Flagged was updated — refresh to keep filtering & saving new accounts";

  const btn = document.createElement("button");
  btn.textContent = "Refresh";
  btn.style.cssText = [
    "padding:5px 14px", "border-radius:6px", "border:none",
    "background:#ff2d2d", "color:#fff",
    "font-weight:600", "font-size:12px",
    "cursor:pointer", "font-family:inherit"
  ].join(";");
  btn.addEventListener("click", () => location.reload());

  const dismiss = document.createElement("button");
  dismiss.textContent = "\u00d7";
  dismiss.style.cssText = [
    "padding:2px 8px", "border-radius:4px", "border:none",
    "background:transparent", "color:#666",
    "font-size:18px", "cursor:pointer", "line-height:1"
  ].join(";");
  dismiss.addEventListener("click", () => banner.remove());

  banner.append(text, btn, dismiss);
  (document.body || document.documentElement).appendChild(banner);
}

setInterval(checkExtensionContext, 15000);

// Init
loadSettings();
loadLocalDB();

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start);
} else {
  start();
}

