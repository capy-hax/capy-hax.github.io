/* ===========================================================
 * sw.js
 * ===========================================================
 * Copyright 2016 @huxpro
 * Licensed under Apache 2.0
 * service worker scripting
 * ========================================================== */

// CACHE_NAMESPACE
// CacheStorage is shared between all sites under same domain.
// A namespace can prevent potential name conflicts and mis-deletion.
const CACHE_NAMESPACE = "main-";

const CACHE = CACHE_NAMESPACE + "precache-then-runtime";
const PRECACHE_LIST = [
  "./",
  "./offline.html",
  "./js/lib.min.js",
  "./js/gungnir/gungnir.min.js",
  "./js/gungnir/snackbar.js",
  "./css/gungnir.css",
  "./img/header-avatar.jpg",
  "./img/home-bg/1.jpg",
  // "//cdn.jsdelivr.net/npm/bootstrap@3.3.2/dist/css/bootstrap.min.css",
  "https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@5.12.1/css/all.min.css",
  "https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@5.12.1/webfonts/fa-brands-400.woff2",
  "https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@5.12.1/webfonts/fa-regular-400.woff2",
  "https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@5.12.1/webfonts/fa-solid-900.woff2",
];
const HOSTNAME_WHITELIST = [self.location.hostname, "cdn.jsdelivr.net"];
const DEPRECATED_CACHES = [
  "precache-v1",
  "runtime",
  "main-precache-v1",
  "main-runtime",
];

// The Util Function to hack URLs of intercepted requests
const getCacheBustingUrl = (req) => {
  const now = Date.now();
  const url = new URL(req.url);

  // 1. fixed http URL
  // Just keep syncing with location.protocol
  // fetch(httpURL) belongs to active mixed content.
  // And fetch(httpRequest) is not supported yet.
  url.protocol = self.location.protocol;

  // 2. add query for caching-busting.
  // Github Pages served with Cache-Control: max-age=600
  // max-age on mutable content is error-prone, with SW life of bugs can even extend.
  // Until cache mode of Fetch API landed, we have to workaround cache-busting with query string.
  // Cache-Control-Bug: https://bugs.chromium.org/p/chromium/issues/detail?id=453190
  url.search += (url.search ? "&" : "?") + "cache-bust=" + now;
  return url.href;
};

// The Util Function to detect and polyfill req.mode="navigate"
// request.mode of 'navigate' is unfortunately not supported in Chrome
// versions older than 49, so we need to include a less precise fallback,
// which checks for a GET request with an Accept: text/html header.
const isNavigationReq = (req) =>
  req.mode === "navigate" ||
  (req.method === "GET" &&
    (req.headers.get("accept") || "").includes("text/html"));

// The Util Function to detect requests for the site's own content:
// HTML pages, plus the data generated from posts (feed.xml, search.json).
// These must always be fresh, so they are served network-first.
const isContentReq = (req) => {
  const url = new URL(req.url);
  return (
    isNavigationReq(req) ||
    (url.hostname === self.location.hostname &&
      /\.(xml|json)$/.test(url.pathname))
  );
};

// The Util Function to detect if a req is end with extension
// Accordin to Fetch API spec <https://fetch.spec.whatwg.org/#concept-request-destination>
// Any HTML's navigation has consistently mode="navigate" type="" and destination="document"
// including requesting an img (or any static resources) from URL Bar directly.
// So It ends up with that regExp is still the king of URL routing ;)
// P.S. An url.pathname has no '.' can not indicate it ends with extension (e.g. /api/version/1.2/)
const endWithExtension = (req) =>
  Boolean(new URL(req.url).pathname.match(/\.\w+$/));

// Redirect in SW manually fixed github pages arbitray 404s on things?blah
// what we want:
//    repo?blah -> !(gh 404) -> sw 302 -> repo/?blah
//    .ext?blah -> !(sw 302 -> .ext/?blah -> gh 404) -> .ext?blah
// If It's a navigation req and it's url.pathname isn't end with '/' or '.ext'
// it should be a dir/repo request and need to be fixed (a.k.a be redirected)
// Tracking https://twitter.com/Huxpro/status/798816417097224193
const shouldRedirect = (req) =>
  isNavigationReq(req) &&
  new URL(req.url).pathname.substr(-1) !== "/" &&
  !endWithExtension(req);

// The Util Function to get redirect URL
// `${url}/` would mis-add "/" in the end of query, so we use URL object.
// P.P.S. Always trust url.pathname instead of the whole url string.
const getRedirectUrl = (req) => {
  const url = new URL(req.url);
  url.pathname += "/";
  return url.href;
};

/**
 *  @Lifecycle Install
 *  Precache anything static to this version of your app.
 *  e.g. App Shell, 404, JS/CSS dependencies...
 *
 *  waitUntil() : installing ====> installed
 *  skipWaiting() : waiting(installed) ====> activating
 */
self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        // Add the entries one by one: cache.addAll() is all-or-nothing, so a
        // single unreachable URL would leave the whole precache (including
        // offline.html) empty.
        Promise.all(
          PRECACHE_LIST.map((url) =>
            cache
              .add(url)
              .catch((err) => console.log("precache failed:", url, err))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

/**
 *  @Lifecycle Activate
 *  New one activated when old isnt being used.
 *
 *  waitUntil(): activating ====> activated
 */
self.addEventListener("activate", (event) => {
  // delete old deprecated caches.
  caches
    .keys()
    .then((cacheNames) =>
      Promise.all(
        cacheNames
          .filter((cacheName) => DEPRECATED_CACHES.includes(cacheName))
          .map((cacheName) => caches.delete(cacheName))
      )
    );
  console.log("service worker activated.");
  event.waitUntil(self.clients.claim());
});

/**
 *  @Functional Fetch
 *  All network requests are being intercepted here.
 *
 *  void respondWith(Promise<Response> r);
 */
self.addEventListener("fetch", (event) => {
  const request = event.request;

  // Only GET responses can be stored in CacheStorage.
  if (request.method !== "GET") return;

  // Skip some of cross-origin requests, like those for Google Analytics.
  if (HOSTNAME_WHITELIST.indexOf(new URL(request.url).hostname) === -1) return;

  // Redirect in SW manually fixed github pages 404s on repo?blah
  if (shouldRedirect(request)) {
    event.respondWith(Response.redirect(getRedirectUrl(request)));
    return;
  }

  const cached = caches.match(request);
  const fetched = fetch(getCacheBustingUrl(request), {
    cache: "no-store",
  });
  const fetchedCopy = fetched.then((resp) => resp.clone());

  if (isContentReq(request)) {
    // Network-first for pages and data (HTML, feed.xml, search.json):
    // visitors always get the latest deploy, with no "refresh" prompt.
    // A 404 from the network is passed through as it is, so a missing
    // page (or an unpublished site) is never hidden behind an old copy.
    // The cache is only used when the network is unreachable (offline).
    event.respondWith(
      fetched.catch((_) =>
        cached.then((resp) => resp || caches.match("offline.html"))
      )
    );
  } else {
    // Stale-while-revalidate for static assets (CSS, JS, images, fonts)
    // similar to HTTP's stale-while-revalidate: https://www.mnot.net/blog/2007/12/12/stale
    // Upgrade from Jake's to Surma's: https://gist.github.com/surma/eb441223daaedf880801ad80006389f1
    //
    // Call respondWith() with whatever we get first.
    // Promise.race() resolves with first one settled (even rejected)
    // If the fetch fails (e.g disconnected), wait for the cache.
    // If there’s nothing in cache, wait for the fetch.
    event.respondWith(
      Promise.race([fetched.catch((_) => cached), cached]).then(
        (resp) => resp || fetched
      )
    );
  }

  // Update the cache with the version we fetched (only for ok status)
  event.waitUntil(
    Promise.all([fetchedCopy, caches.open(CACHE)])
      .then(
        ([response, cache]) =>
          response.ok && !response.redirected && cache.put(request, response)
      )
      .catch((_) => {
        /* eat any errors */
      })
  );
});
