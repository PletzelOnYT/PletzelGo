const urlDecodeCache = new Map();
const DECODE_CACHE_SIZE = 100;

function decodeProxyTarget(value) {
  if (!value) return null;

  try {
    const decoded = decodeURIComponent(value);
    if (/^https?:\/\//i.test(decoded)) return decoded;
  } catch {
    // A non-URI-encoded target may still use the legacy base64 format.
  }

  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const decoded = new TextDecoder().decode(bytes);
    if (/^https?:\/\//i.test(decoded)) return decoded;
  } catch {
    return null;
  }

  return null;
}

function decodeProxiedUrl(proxiedUrl) {
  if (urlDecodeCache.has(proxiedUrl)) {
    return urlDecodeCache.get(proxiedUrl);
  }

  let result = null;
  try {
    const url = new URL(proxiedUrl, location.origin);
    if (url.origin === location.origin) {
      for (const frame of Object.values(window.scramjetFrames || {})) {
        if (!frame?.prefix) continue;

        const prefixPath = new URL(frame.prefix, location.origin).pathname;
        if (url.pathname.startsWith(prefixPath)) {
          result = decodeProxyTarget(url.pathname.slice(prefixPath.length));
          if (result) break;
        }
      }

      if (!result) {
        const route = url.pathname.match(/^\/(?:scramjet(?:-[^/]+)?|proxy)\/(.+)$/);
        if (route) result = decodeProxyTarget(route[1]);
      }

      if (!result && url.searchParams.has('url')) {
        result = url.searchParams.get('url');
      }
    }
  } catch {
    result = null;
  }

  if (urlDecodeCache.size >= DECODE_CACHE_SIZE) {
    const firstKey = urlDecodeCache.keys().next().value;
    if (firstKey !== undefined) urlDecodeCache.delete(firstKey);
  }
  urlDecodeCache.set(proxiedUrl, result);
  return result;
}

function getOriginalUrl(url) {
  if (!url) return '';

  let originalUrl = url;
  for (let depth = 0; depth < 3; depth++) {
    const decoded = decodeProxiedUrl(originalUrl);
    if (!decoded || decoded === originalUrl) break;
    originalUrl = decoded;
  }
  return originalUrl;
}

const websiteNameCache = new Map();

function getWebsiteName(url) {
  if (!url || !/^https?:\/\//i.test(url)) return url || '';
  if (websiteNameCache.has(url)) return websiteNameCache.get(url);

  try {
    const urlObj = new URL(url);
    const hostname = urlObj.hostname.replace(/^www\./, '');
    websiteNameCache.set(url, hostname);

    if (websiteNameCache.size > 200) {
      const firstKey = websiteNameCache.keys().next().value;
      if (firstKey !== undefined) websiteNameCache.delete(firstKey);
    }
    return hostname;
  } catch {
    return url.length > 20 ? `${url.substring(0, 20)}...` : url;
  }
}

const addressBarUpdateTimeouts = new Map();

function updateAddressBar(url, tabId) {
  const previousTimeout = addressBarUpdateTimeouts.get(tabId);
  if (previousTimeout) clearTimeout(previousTimeout);

  const timeout = setTimeout(() => {
    addressBarUpdateTimeouts.delete(tabId);

    const displayUrl = getOriginalUrl(url);
    if (displayUrl === url || !/^https?:\/\//i.test(displayUrl)) return;

    const tabs = window.tabs || {};
    const addressBarInput = document.querySelector('.address-bar-input');
    if (tabs[tabId]) {
      tabs[tabId].url = displayUrl;
      tabs[tabId].title = getWebsiteName(displayUrl);

      const tabTitle = document.querySelector(`.tab[data-tab-id="${tabId}"] .tab-title`);
      if (tabTitle) tabTitle.textContent = tabs[tabId].title;
      window.saveTabsToStorage?.();
    }

    if (addressBarInput && window.activeTabId === tabId) {
      addressBarInput.value = displayUrl;
    }
  }, 50);

  addressBarUpdateTimeouts.set(tabId, timeout);
}

window.decodeProxiedUrl = decodeProxiedUrl;
window.getOriginalUrl = getOriginalUrl;
window.getWebsiteName = getWebsiteName;
window.updateAddressBar = updateAddressBar;
