// Instagram Profile Picture Downloader — content script.
//
// On profile pages, overlays a small download button on the header avatar.
// Clicking it resolves the user's HD profile picture URL and asks the
// background service worker to download it as <username>_avatar.jpg.

const APP_ID = "936619743392459";
const PROFILE_QUERY_DOC_ID = "28036671149327607"; // PolarisProfilePageContentQuery
const PROFILE_QUERY_NAME = "PolarisProfilePageContentQuery";
const GRAPHQL_TIMEOUT_MS = 10000;
const BUTTON_ID = "ig-avatar-btn";
const TOAST_LIFETIME_MS = 3000;
const INJECT_DEBOUNCE_MS = 300;

const DOWNLOAD_SVG = `
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white"
       stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
    <polyline points="7 10 12 15 17 10"/>
    <line x1="12" y1="15" x2="12" y2="3"/>
  </svg>`;

const SPINNER_SVG = `
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5">
    <circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/>
  </svg>`;

// --- page helpers ---------------------------------------------------------

function isProfilePage() {
  const path = window.location.pathname;
  return /^\/[^/]+\/?$/.test(path) || /^\/[^/]+\/(reels|tagged)\/?$/.test(path);
}

function currentUsername() {
  const match = window.location.pathname.match(/^\/([^/]+)/);
  return match ? match[1] : "";
}

function csrfToken() {
  const match = document.cookie.match(/csrftoken=([^;]+)/);
  return match ? match[1].trim() : null;
}

function tokensFromHtml(html) {
  const dtsg = html.match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/);
  const lsd = html.match(/"LSD",\[\],\{"token":"([^"]+)"/);
  return dtsg && lsd ? { fbDtsg: dtsg[1], lsd: lsd[1] } : null;
}

function jazoest(fbDtsg) {
  let sum = 0;
  for (let i = 0; i < fbDtsg.length; i++) sum += fbDtsg.charCodeAt(i);
  return "2" + sum;
}

// --- HD avatar URL resolution ---------------------------------------------

function extractHdProfilePicUrl(user) {
  if (!user || typeof user !== "object") return null;
  const hd = user.hd_profile_pic_url_info;
  if (hd?.url && typeof hd.url === "string") return hd.url;
  const versions = user.hd_profile_pic_versions;
  if (Array.isArray(versions) && versions.length > 0) {
    let best = versions[0];
    for (const version of versions) {
      if ((version.width ?? 0) > (best.width ?? 0)) best = version;
    }
    if (typeof best.url === "string") return best.url;
  }
  return null;
}

// Fast path: the web_profile_info API usually carries the HD picture
// directly, no graphql tokens needed.
async function hdAvatarFromWebProfileInfo(username) {
  try {
    const response = await fetch(
      `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
      {
        credentials: "include",
        headers: {
          "X-IG-App-ID": APP_ID,
          "X-Requested-With": "XMLHttpRequest",
          Referer: `https://www.instagram.com/${username}/`,
        },
      }
    );
    if (!response.ok) return null;
    const user = (await response.json())?.data?.user;
    return extractHdProfilePicUrl(user);
  } catch {
    return null;
  }
}

// Slow path: resolve the numeric user id from the profile HTML.
async function fetchProfileHtmlAndUserId(username) {
  const response = await fetch(`https://www.instagram.com/${encodeURIComponent(username)}/`, {
    credentials: "include",
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      Referer: `https://www.instagram.com/${username}/`,
    },
  });
  if (!response.ok) throw new Error(`profile fetch failed (HTTP ${response.status})`);
  const html = await response.text();
  const match =
    html.match(/"profilePage_(\d+)"/) ??
    html.match(/"user":\s*\{[^}]*"id":\s*"(\d+)"/) ??
    html.match(/"owner":\s*\{\s*"id":\s*"(\d+)"/);
  if (!match) throw new Error("could not find user id on profile page");
  return { userId: match[1], html };
}

async function hdAvatarFromGraphql(userId, tokens, csrf) {
  if (!/^\d+$/.test(userId)) return null;

  const headers = {
    "Content-Type": "application/x-www-form-urlencoded",
    "X-IG-App-ID": APP_ID,
    "X-Requested-With": "XMLHttpRequest",
    "X-FB-Friendly-Name": PROFILE_QUERY_NAME,
  };
  if (tokens) headers["X-FB-LSD"] = tokens.lsd;
  if (csrf) headers["X-CSRFToken"] = csrf;

  const body = new URLSearchParams({
    variables: JSON.stringify({
      enable_integrity_filters: true,
      id: userId,
      __relay_internal__pv__PolarisCannesGuardianExperienceEnabledrelayprovider: true,
      __relay_internal__pv__PolarisCASB976ProfileEnabledrelayprovider: false,
      __relay_internal__pv__PolarisWebSchoolsEnabledrelayprovider: false,
      __relay_internal__pv__PolarisRepostsConsumptionEnabledrelayprovider: true,
      __relay_internal__pv__PolarisShortDramaEnabledrelayprovider: false,
    }),
    doc_id: PROFILE_QUERY_DOC_ID,
    server_timestamps: "true",
    fb_api_req_friendly_name: PROFILE_QUERY_NAME,
    fb_api_caller_class: "RelayModern",
  });
  if (tokens) {
    body.set("fb_dtsg", tokens.fbDtsg);
    body.set("jazoest", jazoest(tokens.fbDtsg));
    body.set("lsd", tokens.lsd);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GRAPHQL_TIMEOUT_MS);
  try {
    const response = await fetch("https://www.instagram.com/graphql/query/", {
      method: "POST",
      credentials: "include",
      headers,
      body: body.toString(),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const url = (await response.json())?.data?.user?.hd_profile_pic_url_info?.url;
    return typeof url === "string" && url.startsWith("https://") ? url : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHdAvatar(username) {
  const quick = await hdAvatarFromWebProfileInfo(username);
  if (quick) return quick;

  const { userId, html } = await fetchProfileHtmlAndUserId(username);
  const csrf = csrfToken();
  const liveTokens = tokensFromHtml(document.documentElement.innerHTML);

  let url = await hdAvatarFromGraphql(userId, liveTokens, csrf);
  if (url) return url;

  // Tokens from the live document can be stale; retry with the freshly
  // fetched profile page's tokens.
  return hdAvatarFromGraphql(userId, tokensFromHtml(html), csrf);
}

// --- UI --------------------------------------------------------------------

function toast(message, kind) {
  let host = document.getElementById("ig-avatar-toast");
  if (!host) {
    host = document.createElement("div");
    host.id = "ig-avatar-toast";
    host.style.cssText = `
      position: fixed;
      bottom: 20px;
      right: 20px;
      z-index: 10000;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    `;
    document.body.appendChild(host);
  }
  const element = document.createElement("div");
  element.textContent = message;
  element.style.cssText = `
    padding: 8px 14px;
    border-radius: 8px;
    color: #fff;
    font-size: 13px;
    background: ${kind === "error" ? "#d64545" : "#1b84ea"};
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
  `;
  host.appendChild(element);
  setTimeout(() => element.remove(), TOAST_LIFETIME_MS);
}

// The avatar sits inside a rounded/overflow-hidden wrapper; the button is
// attached to the first non-rounded ancestor so it stays visible.
function findAvatarContainer() {
  const header = document.querySelector("header");
  if (!header) return null;

  let avatar = null;
  for (const candidate of header.querySelectorAll("img")) {
    const rect = candidate.getBoundingClientRect();
    if (rect.width >= 50 && rect.height >= 50) {
      avatar = candidate;
      break;
    }
  }
  if (!avatar) return null;

  let node = avatar.parentElement;
  let seenRounded = false;
  for (let i = 0; i < 8 && node && node !== header; i++) {
    const style = window.getComputedStyle(node);
    const rounded =
      style.overflow === "hidden" ||
      (style.borderRadius && parseFloat(style.borderRadius) > 20);
    if (rounded) {
      seenRounded = true;
    } else if (seenRounded) {
      break;
    }
    node = node.parentElement;
  }
  if (!node || node === header) return null;
  return node;
}

async function onAvatarButtonClick(button) {
  const originalHtml = button.innerHTML;
  button.innerHTML = SPINNER_SVG;
  button.disabled = true;
  button.style.opacity = "1";
  try {
    const username = currentUsername();
    const url = await fetchHdAvatar(username);
    if (!url) {
      toast("Could not get HD avatar", "error");
      return;
    }
    const response = await chrome.runtime.sendMessage({
      type: "DOWNLOAD_AVATAR",
      payload: { username, url },
    });
    if (response?.error) {
      toast(`Download failed: ${response.error}`, "error");
      return;
    }
    toast("HD avatar downloaded", "success");
  } catch (error) {
    toast(`Download failed: ${error.message}`, "error");
  } finally {
    button.innerHTML = originalHtml;
    button.disabled = false;
  }
}

function injectAvatarButton() {
  if (!isProfilePage()) return;
  if (document.getElementById(BUTTON_ID)) return;
  const container = findAvatarContainer();
  if (!container) return;

  const button = document.createElement("button");
  button.id = BUTTON_ID;
  button.type = "button";
  button.setAttribute("aria-label", "Download HD avatar");
  button.style.cssText = `
    position: absolute;
    bottom: 2px;
    right: 2px;
    z-index: 10;
    width: 28px;
    height: 28px;
    padding: 0;
    background: rgba(0, 0, 0, 0.65);
    color: white;
    border: 2px solid rgba(255, 255, 255, 0.85);
    border-radius: 50%;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.2s;
    display: flex;
    align-items: center;
    justify-content: center;
    backdrop-filter: blur(4px);
  `;
  button.innerHTML = DOWNLOAD_SVG;

  container.addEventListener("mouseenter", () => {
    button.style.opacity = "1";
  });
  container.addEventListener("mouseleave", () => {
    button.style.opacity = "0";
  });
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onAvatarButtonClick(button);
  });

  const position = window.getComputedStyle(container).position;
  if (position === "static" || !position) container.style.position = "relative";
  container.appendChild(button);
}

// --- SPA navigation ---------------------------------------------------------

let injectTimer = null;
function scheduleInject() {
  clearTimeout(injectTimer);
  injectTimer = setTimeout(injectAvatarButton, INJECT_DEBOUNCE_MS);
}

new MutationObserver(scheduleInject).observe(document.body, {
  childList: true,
  subtree: true,
});
window.addEventListener("popstate", scheduleInject);

injectAvatarButton();