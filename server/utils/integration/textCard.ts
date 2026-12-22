/** URI the tool's `_meta.ui.resourceUri` points at. */
export const TEXT_CARD_URI = "ui://textmate/text-card";

/** MIME type that marks a resource as an MCP App for the host. */
export const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app";

/**
 * The result card: one self-contained HTML document that a host renders in a sandboxed
 * iframe (MCP Apps, spec 2026-01-26). It speaks the app side of the protocol over
 * postMessage by itself, so the build needs no bundler step and the file has no
 * external requests (the host sets `default-src 'none'`).
 *
 * Data in: `ui/notifications/tool-input` (the arguments, for the original text) and
 * `ui/notifications/tool-result` (`structuredContent`: result, action, action_label,
 * app_url). Out: `ui/open-link` for "In TextMate öffnen".
 */
export const TEXT_CARD_HTML = /* html */ `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TextMate</title>
<style>
  :root { color-scheme: light dark; --bg:#fff; --fg:#1b1f24; --muted:#5b6672; --line:#d9dee4; --soft:#f4f6f8; --accent:#0a5aa8; --accent-fg:#fff; }
  :root[data-theme="dark"] { --bg:#1e2227; --fg:#e8ebee; --muted:#9aa5b1; --line:#3a424b; --soft:#262b31; --accent:#6ab0f3; --accent-fg:#0d1217; }
  * { box-sizing: border-box; }
  html, body { margin:0; background:transparent; color:var(--fg); font:14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  .card { background:var(--bg); border:1px solid var(--line); border-radius:12px; overflow:hidden; }
  .head { display:flex; align-items:center; gap:8px; padding:10px 14px; border-bottom:1px solid var(--line); background:var(--soft); font-size:13px; color:var(--muted); }
  .head strong { color:var(--fg); font-weight:600; }
  .arrow { opacity:.6; }
  .body { padding:14px; white-space:pre-wrap; word-wrap:break-word; overflow-wrap:anywhere; max-height:420px; overflow:auto; }
  .source { padding:0 14px 12px; color:var(--muted); font-size:12px; white-space:pre-wrap; overflow-wrap:anywhere; }
  .source summary { cursor:pointer; user-select:none; }
  .source div { margin-top:6px; max-height:160px; overflow:auto; }
  .actions { display:flex; flex-wrap:wrap; gap:8px; padding:10px 14px; border-top:1px solid var(--line); }
  button { font:inherit; cursor:pointer; border-radius:8px; padding:6px 12px; border:1px solid var(--line); background:var(--bg); color:var(--fg); }
  button:hover { background:var(--soft); }
  button.primary { background:var(--accent); border-color:var(--accent); color:var(--accent-fg); }
  button.primary:hover { filter:brightness(1.08); }
  .note { margin-left:auto; align-self:center; font-size:12px; color:var(--muted); }
  .wait, .error { padding:14px; color:var(--muted); }
  .error { color:#b3261e; }
  [hidden] { display:none !important; }
</style>
</head>
<body>
<div class="card" id="card">
  <div class="head"><strong>TextMate</strong><span id="pair"></span></div>
  <div class="wait" id="wait">Text wird bearbeitet …</div>
  <div class="error" id="error" hidden></div>
  <div class="body" id="result" hidden></div>
  <details class="source" id="source-box" hidden><summary>Originaltext</summary><div id="source"></div></details>
  <div class="actions" id="actions" hidden>
    <button class="primary" id="copy" type="button">Kopieren</button>
    <button id="open" type="button" hidden>In TextMate öffnen</button>
    <span class="note" id="note" aria-live="polite"></span>
  </div>
</div>
<script>
(function () {
  "use strict";
  var PROTOCOL_VERSION = "2026-01-26";
  var nextId = 1;
  var pending = {};
  var state = { input: null, result: null };

  function post(message) {
    message.jsonrpc = "2.0";
    window.parent.postMessage(message, "*");
  }
  function request(method, params) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending[id] = { resolve: resolve, reject: reject };
      post({ id: id, method: method, params: params });
    });
  }
  function notify(method, params) {
    post({ method: method, params: params || {} });
  }

  var el = function (id) { return document.getElementById(id); };

  function applyContext(context) {
    if (context && (context.theme === "dark" || context.theme === "light")) {
      document.documentElement.setAttribute("data-theme", context.theme);
    }
  }

  function deepLink(appUrl, data) {
    var url = appUrl.replace(/\\/+$/, "") + "/";
    // Long texts do not fit a URL: open the app empty rather than with a cut-off text.
    if (data.result && encodeURIComponent(data.result).length <= 1800) {
      return url + "?text=" + encodeURIComponent(data.result);
    }
    return url;
  }

  function showError(message) {
    el("wait").hidden = true;
    el("error").textContent = message;
    el("error").hidden = false;
    reportSize();
  }

  function render() {
    var result = state.result;
    if (!result) { return; }
    if (result.isError) {
      var first = (result.content || [])[0];
      showError(first && first.text ? first.text : "Die Bearbeitung ist fehlgeschlagen.");
      return;
    }
    var data = result.structuredContent;
    if (!data || typeof data.result !== "string") {
      showError("Das Ergebnis konnte nicht angezeigt werden.");
      return;
    }
    el("pair").textContent = data.action_label || "";
    el("wait").hidden = true;
    el("result").textContent = data.result;
    el("result").hidden = false;
    var sourceText = state.input && typeof state.input.text === "string" ? state.input.text : "";
    if (sourceText) {
      el("source").textContent = sourceText;
      el("source-box").hidden = false;
    }
    if (data.app_url) {
      el("open").hidden = false;
      el("open").onclick = function () {
        request("ui/open-link", { url: deepLink(data.app_url, data) }).catch(function () {
          el("note").textContent = "Link konnte nicht geöffnet werden.";
        });
      };
    }
    el("copy").onclick = function () { copy(data.result); };
    el("actions").hidden = false;
    reportSize();
  }

  function copy(text) {
    function done(ok) {
      el("note").textContent = ok ? "Kopiert" : "Kopieren nicht möglich: Text markieren und Strg+C drücken.";
      setTimeout(function () { el("note").textContent = ""; }, 3000);
    }
    // The sandbox may deny the async clipboard API, so fall back to a selected textarea.
    var legacy = function () {
      var area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      document.body.removeChild(area);
      done(ok);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, legacy);
    } else {
      legacy();
    }
  }

  var lastHeight = 0;
  function reportSize() {
    var height = Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (height !== lastHeight) {
      lastHeight = height;
      notify("ui/notifications/size-changed", { width: Math.ceil(window.innerWidth), height: height });
    }
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) { return; }
    var message = event.data;
    if (!message || message.jsonrpc !== "2.0") { return; }

    if (message.method) {
      var isRequest = message.id !== undefined && message.id !== null;
      if (message.method === "ui/notifications/tool-input") {
        state.input = message.params && message.params.arguments;
        render();
      } else if (message.method === "ui/notifications/tool-result") {
        state.result = message.params;
        render();
      } else if (message.method === "ui/notifications/tool-cancelled") {
        showError("Die Bearbeitung wurde abgebrochen.");
      } else if (message.method === "ui/notifications/host-context-changed") {
        applyContext(message.params);
      } else if (message.method === "ui/resource-teardown" || message.method === "ping") {
        if (isRequest) { post({ id: message.id, result: {} }); }
      } else if (isRequest) {
        post({ id: message.id, error: { code: -32601, message: "Method not found" } });
      }
      return;
    }

    var waiting = pending[message.id];
    if (waiting) {
      delete pending[message.id];
      if (message.error) { waiting.reject(new Error(message.error.message || "error")); }
      else { waiting.resolve(message.result); }
    }
  });

  if (window.ResizeObserver) { new ResizeObserver(reportSize).observe(document.body); }

  request("ui/initialize", {
    appInfo: { name: "textmate-card", version: "1.0.0" },
    appCapabilities: {},
    protocolVersion: PROTOCOL_VERSION
  }).then(function (result) {
    applyContext(result && result.hostContext);
    notify("ui/notifications/initialized");
    reportSize();
  }).catch(function () {
    showError("Die Anzeige konnte nicht gestartet werden.");
  });
})();
</script>
</body>
</html>
`;
