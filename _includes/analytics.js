/**
 * Production Notes — Analytics & Friction Telemetry Domain (`window.PNAnalytics`).
 *
 * Isolates Google Tag Manager (`window.dataLayer`) event transport and
 * delegated page telemetry (404 broken links, file downloads, newsletter
 * conversions, social shares, outbound links, scroll depth, code copies,
 * diagram zoom interactions, and zero-result series searches).
 */
(function () {
  var EVENTS = {
    PAGE_NOT_FOUND: "page_not_found",
    FILE_DOWNLOAD: "file_download",
    CODE_COPY: "code_copy",
    DIAGRAM_ZOOM_OPEN: "diagram_zoom_open",
    NEWSLETTER_CLICK: "newsletter_click",
    SHARE_CLICK: "share_click",
    OUTBOUND_CLICK: "outbound_click",
    SEARCH_ZERO_RESULTS: "search_zero_results",
    SITE_SEARCH: "site_search",
    SCROLL_DEPTH: "scroll_depth"
  };

  var DOWNLOAD_EXT_RE = /\.(pdf|zip|stl|3mf|scad|yaml|yml|json|tar\.gz|tgz)([?#]|$)/i;
  var bootTimeMs = Date.now();

  function sanitizeParams(params) {
    var clean = {};
    if (!params || typeof params !== "object") {
      return clean;
    }
    var keys = Object.keys(params);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var v = params[k];
      if (v === undefined || v === null || v === "") {
        continue;
      }
      if (typeof v === "string") {
        clean[k] = v.length > 300 ? v.slice(0, 300) : v;
      } else if (typeof v === "number" || typeof v === "boolean") {
        clean[k] = v;
      }
    }
    return clean;
  }

  function track(eventName, params) {
    if (!eventName) {
      return null;
    }
    window.dataLayer = Array.isArray(window.dataLayer) ? window.dataLayer : [];
    var payload = sanitizeParams(
      Object.assign(
        {
          page_path: (window.location && window.location.pathname) || "/",
          page_title: document.title || ""
        },
        params || {}
      )
    );
    payload.event = String(eventName);
    window.dataLayer.push(payload);
    return payload;
  }

  function initNotFoundTracking() {
    var is404 =
      document.querySelector(".not-found-lead") !== null ||
      (document.title && document.title.indexOf("404") === 0);
    if (!is404) {
      return;
    }
    track(EVENTS.PAGE_NOT_FOUND, {
      broken_path:
        ((window.location && window.location.pathname) || "/") +
        ((window.location && window.location.search) || ""),
      referrer: document.referrer || "(direct)"
    });
  }

  function initDelegatedLinkTracking() {
    document.addEventListener("click", function (event) {
      var target = event.target;
      if (!target || typeof target.closest !== "function") {
        return;
      }
      var anchor = target.closest("a[href]");
      if (!anchor) {
        return;
      }
      var href = anchor.getAttribute("href") || "";
      if (!href || href.indexOf("#") === 0 || href.indexOf("javascript:") === 0) {
        return;
      }

      // 1. Share links
      if (anchor.closest(".post-share")) {
        track(EVENTS.SHARE_CLICK, {
          share_platform: (anchor.textContent || "share").trim().toLowerCase(),
          link_url: href
        });
        return;
      }

      // 2. Newsletter / RSS subscription links
      if (
        anchor.closest(".subscribe-block") ||
        href.indexOf("substack.com") !== -1
      ) {
        track(EVENTS.NEWSLETTER_CLICK, {
          subscription_channel:
            href.indexOf("feed.xml") !== -1 ? "rss_feed" : "substack_newsletter",
          link_url: href
        });
        return;
      }

      // 3. File downloads (.pdf, .zip, .stl, .3mf, .scad, etc.)
      var extMatch = href.match(DOWNLOAD_EXT_RE);
      if (anchor.hasAttribute("download") || extMatch) {
        var ext = extMatch ? extMatch[1].toLowerCase() : "file";
        var fileName = href.split("#")[0].split("?")[0].split("/").pop() || href;
        track(EVENTS.FILE_DOWNLOAD, {
          file_name: fileName,
          file_extension: ext,
          link_url: href
        });
        return;
      }

      // 4. Outbound links
      if (/^https?:\/\//i.test(href)) {
        try {
          var parsed = new URL(href, window.location.origin);
          if (parsed.hostname && parsed.hostname !== window.location.hostname) {
            track(EVENTS.OUTBOUND_CLICK, {
              outbound_host: parsed.hostname,
              link_url: href,
              link_text: (anchor.textContent || "").trim().slice(0, 120)
            });
          }
        } catch (e) {
          /* ignore invalid URL */
        }
      }
    });
  }

  function initScrollDepthTracking() {
    var article = document.querySelector("article.post");
    if (!article) {
      return;
    }
    var fired = {};
    var milestones = [25, 50, 75, 90];
    var ticking = false;

    function checkScroll() {
      ticking = false;
      var docEl = document.documentElement;
      if (!docEl) {
        return;
      }
      var scrollTop = window.scrollY || docEl.scrollTop || 0;
      var maxScroll = (docEl.scrollHeight || 0) - (window.innerHeight || 0);
      if (maxScroll <= 240) {
        return;
      }
      var pct = Math.min(100, Math.round((scrollTop / maxScroll) * 100));
      var elapsedSec = Math.round((Date.now() - bootTimeMs) / 1000);

      for (var i = 0; i < milestones.length; i++) {
        var m = milestones[i];
        if (pct >= m && !fired[m]) {
          fired[m] = true;
          track(EVENTS.SCROLL_DEPTH, {
            scroll_percent: m,
            elapsed_seconds: elapsedSec
          });
        }
      }
    }

    window.addEventListener(
      "scroll",
      function () {
        if (!ticking) {
          ticking = true;
          window.requestAnimationFrame(checkScroll);
        }
      },
      { passive: true }
    );
  }

  window.PNAnalytics = {
    EVENTS: EVENTS,
    track: track
  };

  initNotFoundTracking();
  initDelegatedLinkTracking();
  initScrollDepthTracking();
})();
