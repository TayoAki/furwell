/* Furwell booking widget.
 * Button:  <script src="https://<furwell-web>/embed.js" data-furwell="your-slug" async></script>
 *          (adds a floating "Book now" button; or put data-furwell-book="your-slug" on your own button/link)
 * Inline:  <div data-furwell-inline="your-slug"></div> + the script tag (no data-furwell needed)
 */
(function () {
  var script = document.currentScript;
  var origin = new URL(script.src).origin;
  var color = (script && script.getAttribute("data-color")) || "#111111";
  var url = function (slug) { return origin + "/b/" + encodeURIComponent(slug) + "?embed=1&via=booking_link"; };

  function open(slug) {
    var back = document.createElement("div");
    back.setAttribute("style", "position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147483646;display:flex;align-items:center;justify-content:center");
    var box = document.createElement("div");
    box.setAttribute("style", "position:relative;width:min(480px,100vw);height:min(760px,100vh);background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.3)");
    var close = document.createElement("button");
    close.setAttribute("aria-label", "Close booking");
    close.textContent = "×";
    close.setAttribute("style", "position:absolute;top:8px;right:12px;z-index:2;border:0;background:#fff;border-radius:16px;width:32px;height:32px;font-size:22px;cursor:pointer");
    var frame = document.createElement("iframe");
    frame.src = url(slug);
    frame.title = "Book an appointment";
    frame.setAttribute("style", "border:0;width:100%;height:100%");
    frame.setAttribute("allow", "payment");
    var shut = function () { back.remove(); document.removeEventListener("keydown", esc); };
    var esc = function (e) { if (e.key === "Escape") shut(); };
    close.onclick = shut;
    back.onclick = function (e) { if (e.target === back) shut(); };
    document.addEventListener("keydown", esc);
    box.appendChild(close); box.appendChild(frame); back.appendChild(box); document.body.appendChild(back);
  }

  function init() {
    var slug = script && script.getAttribute("data-furwell");
    if (slug && !document.querySelector("[data-furwell-book]")) {
      var b = document.createElement("button");
      b.textContent = script.getAttribute("data-label") || "Book now";
      b.setAttribute("style", "position:fixed;right:20px;bottom:20px;z-index:2147483645;background:" + color + ";color:#fff;border:0;border-radius:999px;padding:14px 22px;font:600 15px system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer");
      b.onclick = function () { open(slug); };
      document.body.appendChild(b);
    }
    document.querySelectorAll("[data-furwell-book]").forEach(function (el) {
      el.addEventListener("click", function (e) { e.preventDefault(); open(el.getAttribute("data-furwell-book")); });
    });
    document.querySelectorAll("[data-furwell-inline]").forEach(function (el) {
      if (el.querySelector("iframe")) return;
      var f = document.createElement("iframe");
      f.src = url(el.getAttribute("data-furwell-inline"));
      f.title = "Book an appointment";
      f.setAttribute("style", "border:0;width:100%;min-height:640px");
      f.setAttribute("allow", "payment");
      el.appendChild(f);
      window.addEventListener("message", function (m) {
        if (m.origin === origin && m.source === f.contentWindow && m.data && m.data.type === "furwell:height") f.style.height = m.data.height + "px";
      });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
