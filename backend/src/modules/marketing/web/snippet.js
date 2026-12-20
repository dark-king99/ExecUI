/**
 * The code that runs on a customer's website. It is written to be dull: one
 * function, no dependencies, its own styles in a shadow root, text set as text
 * (never HTML), and any failure leaves the page alone.
 */
function run(campaigns, color) {
  try {
    var me = document.currentScript;
    if (!me || !campaigns.length) return;
    var base = me.src.replace(/\.js(\?.*)?$/, "");
    var path = location.pathname.replace(/\/+$/, "") || "/";
    var store = { get: function (k) { try { return sessionStorage.getItem(k); } catch { return null; } }, set: function (k, v) { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } } };
    var matches = function (p) {
      if (p === "*") return true;
      if (p.slice(-1) === "*") return path.indexOf(p.slice(0, -1).replace(/\/$/, "")) === 0 && (path + "/").indexOf(p.slice(0, -1)) === 0;
      return path === (p.replace(/\/+$/, "") || "/");
    };
    var tell = function (c, v, what) {
      var body = JSON.stringify({ id: c.id, v: v, what: what });
      if (!(navigator.sendBeacon && navigator.sendBeacon(base + "/hit", body))) fetch(base + "/hit", { method: "POST", mode: "no-cors", keepalive: true, body: body }).catch(function () {});
    };
    var once = function (c, v, what) {
      var key = "xui:" + what + ":" + c.id;
      if (store.get(key)) return;
      store.set(key, "1");
      tell(c, v, what);
    };
    var el = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
    var luma = parseInt(color.slice(1, 3), 16) * 0.299 + parseInt(color.slice(3, 5), 16) * 0.587 + parseInt(color.slice(5, 7), 16) * 0.114;
    var ink = luma > 150 ? "#111827" : "#ffffff";

    var show = function (c) {
      var key = "xui:version:" + c.id;
      var v = c.b ? store.get(key) || (Math.random() < 0.5 ? "A" : "B") : "A";
      store.set(key, v);
      var say = v === "B" && c.b ? c.b : c.a;
      var host = el("div");
      host.setAttribute("data-web-campaign", c.id);
      var root = host.attachShadow({ mode: "open" });
      var css = el("style");
      css.textContent = ":host{all:initial}*{box-sizing:border-box;font-family:system-ui,-apple-system,'Segoe UI',sans-serif}" +
        ".w{display:flex;gap:12px;align-items:center;font-size:15px;line-height:1.45}" +
        ".banner{background:" + color + ";color:" + ink + ";padding:10px 48px 10px 16px;justify-content:center;flex-wrap:wrap;position:relative;text-align:center}" +
        ".popup{position:fixed;right:16px;bottom:16px;z-index:2147483000;width:340px;max-width:calc(100vw - 32px);background:#fff;color:#111827;border:1px solid #e5e7eb;border-radius:12px;padding:20px;box-shadow:0 12px 32px rgba(0,0,0,.18);flex-direction:column;align-items:flex-start}" +
        ".h{font-weight:600}.popup .h{font-size:17px;padding-right:24px}.t{opacity:.85}" +
        "a{display:inline-block;text-decoration:none;font-weight:600;font-size:14px;padding:7px 14px;border-radius:8px}" +
        ".banner a{background:" + ink + ";color:" + color + "}.popup a{background:" + color + ";color:" + ink + "}" +
        "button{position:absolute;right:10px;top:8px;background:none;border:0;color:inherit;font-size:20px;line-height:1;padding:6px;cursor:pointer}" +
        "a:focus-visible,button:focus-visible{outline:2px solid currentColor;outline-offset:2px}";
      var box = el("div", "w " + c.at);
      box.setAttribute("role", c.at === "popup" ? "dialog" : "region");
      box.setAttribute("aria-label", say.h);
      box.appendChild(el("span", "h", say.h));
      if (say.t) box.appendChild(el("span", "t", say.t));
      if (say.b && c.url) {
        var a = el("a", "", say.b);
        a.href = c.url;
        a.addEventListener("click", function () { once(c, v, "click"); });
        box.appendChild(a);
      }
      var close = el("button", "", "\u00d7");
      close.type = "button";
      close.setAttribute("aria-label", "Close");
      close.addEventListener("click", function () { store.set("xui:closed:" + c.id, "1"); host.remove(); });
      box.appendChild(close);
      root.appendChild(css);
      root.appendChild(box);
      if (c.at === "popup") document.body.appendChild(host); else document.body.insertBefore(host, document.body.firstChild);
      once(c, v, "view");
    };

    var start = function () {
      // At most one banner and one popup, the newest that fits this page.
      ["banner", "popup"].forEach(function (at) {
        var c = campaigns.filter(function (x) { return x.at === at && matches(x.page) && !store.get("xui:closed:" + x.id); })[0];
        if (c) show(c);
      });
    };
    if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
  } catch { /* a marketing banner must never break the page it's on */ }
}

export const snippetSource = (campaigns, color) => `(${run.toString()})(${JSON.stringify(campaigns)},${JSON.stringify(color)});\n`;
