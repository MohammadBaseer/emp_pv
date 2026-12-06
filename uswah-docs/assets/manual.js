(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var all = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var lang = document.body.dataset.lang;

  // Light and dark.
  $("#theme").addEventListener("click", function () {
    var next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("uswah-theme", next); } catch (e) {}
  });

  // Menu on small screens.
  var side = $("#side"), scrim = $("#scrim");
  function menu(open) { side.classList.toggle("open", open); scrim.classList.toggle("on", open); }
  $("#burger").addEventListener("click", function () { menu(!side.classList.contains("open")); });
  scrim.addEventListener("click", function () { menu(false); });

  // Copy buttons.
  all(".copy").forEach(function (b) {
    b.addEventListener("click", function () {
      var text = b.parentNode.querySelector("code").textContent;
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { b.textContent = "✓"; setTimeout(function () { b.textContent = "Copy"; }, 1200); }, function () {});
    });
  });

  // Pictures open large.
  var box = $("#lightbox");
  all("img[data-zoom]").forEach(function (img) {
    img.addEventListener("click", function () { $("img", box).src = img.src; $("p", box).textContent = img.alt; box.hidden = false; });
  });
  box.addEventListener("click", function () { box.hidden = true; });

  // The page menu follows the reading position.
  var links = all(".toc a");
  if (links.length && "IntersectionObserver" in window) {
    var map = {};
    links.forEach(function (a) { map[a.getAttribute("href").slice(1)] = a; });
    var seen = {};
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { seen[e.target.id] = e.isIntersecting; });
      var first = Object.keys(map).filter(function (id) { return seen[id]; })[0];
      if (first) { links.forEach(function (a) { a.classList.remove("on"); }); map[first].classList.add("on"); }
    }, { rootMargin: "-70px 0px -70% 0px" });
    Object.keys(map).forEach(function (id) { var el = document.getElementById(id); if (el) io.observe(el); });
  }

  // Search over the whole manual (the index is in search.js).
  var modal = $("#modal"), input = $("#q"), results = $("#results"), picked = 0;
  function open() { modal.hidden = false; input.value = ""; render(""); input.focus(); }
  function close() { modal.hidden = true; }
  function esc(s) { return s.replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function render(q) {
    q = q.trim().toLowerCase();
    if (!q) { results.innerHTML = ""; return; }
    var words = q.split(/\s+/).filter(Boolean);
    var hits = (window.SEARCH || []).map(function (e) {
      var hay = (e.h + " " + e.p + " " + e.t).toLowerCase(), score = 0;
      for (var i = 0; i < words.length; i++) {
        if (hay.indexOf(words[i]) < 0) return null;
        if (e.h.toLowerCase().indexOf(words[i]) >= 0) score += 5;
        if (e.p.toLowerCase().indexOf(words[i]) >= 0) score += 2;
        score += 1;
      }
      return { e: e, score: score };
    }).filter(Boolean).sort(function (a, b) { return b.score - a.score; }).slice(0, 12);
    if (!hits.length) { results.innerHTML = '<div class="empty">' + esc(document.body.dataset.none) + "</div>"; return; }
    var re = new RegExp("(" + words.map(function (w) { return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("|") + ")", "ig");
    results.innerHTML = hits.map(function (h, i) {
      var t = h.e.t, at = Math.max(0, t.toLowerCase().indexOf(words[0]) - 40);
      var snippet = esc(t.slice(at, at + 170)).replace(re, "<mark>$1</mark>");
      return '<a href="' + h.e.u + '" class="' + (i === 0 ? "sel" : "") + '"><small>' + esc(h.e.p) + (h.e.h !== h.e.p ? " › " + esc(h.e.h) : "") + "</small><p>" + (at ? "… " : "") + snippet + "…</p></a>";
    }).join("");
    picked = 0;
  }
  $("#searchbtn").addEventListener("click", open);
  $("#qclose").addEventListener("click", close);
  modal.addEventListener("click", function (e) { if (e.target === modal) close(); });
  input.addEventListener("input", function () { render(input.value); });
  input.addEventListener("keydown", function (e) {
    var items = all("a", results);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      items[picked].classList.remove("sel");
      picked = (picked + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
      items[picked].classList.add("sel"); items[picked].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && items[picked]) { location.href = items[picked].getAttribute("href"); }
  });
  document.addEventListener("keydown", function (e) {
    var typing = /input|textarea/i.test((document.activeElement || {}).tagName || "");
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); modal.hidden ? open() : close(); }
    else if (e.key === "/" && !typing) { e.preventDefault(); open(); }
    else if (e.key === "Escape") { close(); box.hidden = true; menu(false); }
  });
})();
