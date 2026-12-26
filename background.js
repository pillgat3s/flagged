// background.js – controls the extension icon badge

const ICON_ON = {
  16: "icons/flagged_on.png",
  32: "icons/flagged_on.png",
  48: "icons/flagged_on.png",
  128: "icons/flagged_on.png"
};

const ICON_OFF = {
  16: "icons/flagged_off.png",
  32: "icons/flagged_off.png",
  48: "icons/flagged_off.png",
  128: "icons/flagged_off.png"
};
const DB_NAME = "flagged-db";
const DB_STORE = "cache";
const DB_VERSION = 1;
let cacheDbPromise = null;
let rateLimitedUntil = 0;

// state: "active" | "rate_limited" | "off" | "idle"
function setStatus(state) {
  if (chrome.action?.setIcon) {
    if (state === "off") {
      chrome.action.setIcon({ path: ICON_OFF });
    } else if (state === "active" || state === "rate_limited" || state === "idle") {
      chrome.action.setIcon({ path: ICON_ON });
    } else {
      chrome.action.setIcon({ path: ICON_ON });
    }
  }

  if (state === "active") {
    chrome.action.setBadgeText({ text: "" }); // no dot
  } else if (state === "rate_limited") {
    chrome.action.setBadgeBackgroundColor({ color: "#d50000" }); // red
    chrome.action.setBadgeText({ text: "" }); // keep badge clear (icon communicates state)
  } else if (state === "off") {
    chrome.action.setBadgeText({ text: "" });
  } else {
    chrome.action.setBadgeText({ text: "" });
  }
}

// default when the worker spins up
chrome.runtime.onInstalled.addListener(() => {
  setStatus("active");
});

chrome.runtime.onStartup.addListener(() => {
  setStatus("active");
});

// listen to messages from content.js
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "status") {
    if (msg.state === "rate_limited" && msg.rateLimitedUntil) {
      rateLimitedUntil = msg.rateLimitedUntil;
      try { chrome.storage.local.set({ rateLimitedUntil }); } catch (_) {}
    } else if (msg.state === "active") {
      rateLimitedUntil = 0;
      try { chrome.storage.local.remove("rateLimitedUntil"); } catch (_) {}
    }
    setStatus(msg.state || "idle");
    return;
  }

  // Cross-origin AboutAccountQuery fallback (api.x.com) for content.js.
  // Only the exact api.x.com AboutAccountQuery URL shape is allowed.
  if (msg && msg.type === "flagged:fetch-about") {
    let url;
    try { url = new URL(String(msg.url || "")); } catch (_) { url = null; }
    if (
      !url ||
      url.origin !== "https://api.x.com" ||
      !/^\/graphql\/[A-Za-z0-9_-]+\/AboutAccountQuery$/.test(url.pathname)
    ) {
      sendResponse({ status: 0, json: null });
      return;
    }
    fetch(url.href, {
      method: "GET",
      credentials: "include",
      headers: {
        "Authorization":
          "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA",
        "X-Csrf-Token": typeof msg.csrf === "string" ? msg.csrf : ""
      }
    })
      .then(async (res) => {
        let json = null;
        try { json = await res.json(); } catch (_) {}
        sendResponse({ status: res.status, json });
      })
      .catch(() => sendResponse({ status: 0, json: null }));
    return true; // keep the message channel open for the async response
  }

  if (msg && msg.type === "rate-limit:info") {
    sendResponse({ rateLimitedUntil });
    return;
  }
});

// reflect toggle changes even if no content script is alive
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  if (changes.extensionEnabled || changes.enabled) {
    const newVal = changes.extensionEnabled
      ? changes.extensionEnabled.newValue
      : changes.enabled?.newValue;
    setStatus(newVal === false ? "off" : "active");
  }
});

