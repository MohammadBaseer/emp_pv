// Builds the manual: content/en/*.md and content/fa/*.md -> site/en, site/fa, site/index.html. No dependencies.
// Usage: node build.mjs
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, copyFileSync } from "node:fs";
import process from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

const langs = {
  en: {
    dir: "ltr", htmlLang: "en", other: "fa", otherName: "دری", title: "Uswah Manual", tagline: "Hire AI employees, give them work, stay in control.",
    search: "Search the manual", searchHint: "Type to search…", noResults: "Nothing found", contents: "Contents", onThis: "On this page", next: "Next", prev: "Previous",
    start: "Start reading", menu: "Menu", theme: "Light or dark", pages: "sections", pictures: "pictures", languages: "Languages", close: "Close", updated: "Updated",
    groups: { start: "Getting started", work: "Working with the team", knowledge: "Knowledge and tools", admin: "Admin and reference" },
  },
  fa: {
    dir: "rtl", htmlLang: "fa-AF", other: "en", otherName: "English", title: "راهنمای اسوه", tagline: "کارمند هوش مصنوعی استخدام کنید، کار بدهید و کنترل را نگه دارید.",
    search: "جستجو در راهنما", searchHint: "برای جستجو بنویسید…", noResults: "چیزی پیدا نشد", contents: "فهرست", onThis: "در این صفحه", next: "بعدی", prev: "قبلی",
    start: "شروع خواندن", menu: "منو", theme: "روشن یا تاریک", pages: "بخش", pictures: "عکس", languages: "زبان‌ها", close: "بستن", updated: "روزآمد",
    groups: { start: "شروع کار", work: "کار با تیم", knowledge: "دانش و ابزارها", admin: "مدیریت و مرجع" },
  },
};

// Which group each section belongs to in the menu and on the home page.
const groupOf = {
  overview: "start", "sign-in": "start",
  organizations: "work", "team-and-hiring": "work", "tasks-and-runs": "work", approvals: "work",
  "knowledge-and-chat": "knowledge", "github-and-web": "knowledge", "activity-and-dashboard": "knowledge",
  "platform-admin": "admin", "demo-project": "admin", developers: "admin", "limits-and-changelog": "admin",
};
const groupOrder = ["start", "work", "knowledge", "admin"];

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slugify = (s) => s.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "section";
const plain = (s) => s.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[`*#>|]/g, "").replace(/\s+/g, " ").trim();

function inline(text, prefix) {
  const codes = [];
  let t = text.replace(/`([^`]+)`/g, (_, c) => `${codes.push(`<code>${esc(c)}</code>`) - 1}`);
  t = esc(t);
  t = t.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => `<figure><div class="bar"><i></i><i></i><i></i></div><img src="${prefix}${src}" alt="${alt}" loading="lazy" data-zoom><figcaption>${alt}</figcaption></figure>`);
  t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => `<a href="${href}">${label}</a>`);
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[\s(])\*([^*]+)\*/g, "$1<em>$2</em>");
  return t.replace(/(\d+)/g, (_, i) => codes[+i]);
}

function markdown(src, prefix) {
  const lines = src.replace(/\r/g, "").split("\n");
  const out = [];
  const toc = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (line.startsWith("```")) {
      const code = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i++;
      out.push(`<div class="code" dir="ltr"><button type="button" class="copy" aria-label="Copy">Copy</button><pre><code>${esc(code.join("\n"))}</code></pre></div>`);
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      const id = slugify(h[2]);
      if (level === 2 || level === 3) toc.push({ id, level, text: plain(h[2]) });
      out.push(`<h${level} id="${id}">${inline(h[2], prefix)}${level > 1 ? `<a class="anchor" href="#${id}" aria-label="Link">#</a>` : ""}</h${level}>`);
      i++;
      continue;
    }
    if (/^---+$/.test(line.trim())) { out.push("<hr>"); i++; continue; }
    if (line.startsWith(">")) {
      const quote = [];
      while (i < lines.length && lines[i].startsWith(">")) quote.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote class="note">${inline(quote.join(" "), prefix)}</blockquote>`);
      continue;
    }
    if (line.includes("|") && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? "")) {
      const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes("|")) rows.push(cells(lines[i++]));
      out.push(`<div class="table"><table><thead><tr>${head.map((c) => `<th>${inline(c, prefix)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, prefix)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    const list = line.match(/^(\s*)([-*]|\d+\.)\s+/);
    if (list) {
      const ordered = /\d/.test(list[2]);
      const items = [];
      while (i < lines.length && /^(\s*)([-*]|\d+\.)\s+/.test(lines[i])) {
        let item = lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, "");
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) item += " " + lines[i++].trim();
        // A picture on the line after a numbered step belongs to the step.
        let extra = "";
        while (i < lines.length && /^!\[[^\]]*\]\([^)]+\)\s*$/.test(lines[i])) extra += inline(lines[i++].trim(), prefix);
        items.push(`<li>${inline(item, prefix)}${extra}</li>`);
      }
      out.push(`<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|>|---+$|\s*([-*]|\d+\.)\s+)/.test(lines[i])) para.push(lines[i++]);
    const text = para.join(" ");
    out.push(/^(!\[[^\]]*\]\([^)]+\)\s*)+$/.test(text.trim()) ? `<div class="shots">${para.map((p) => inline(p.trim(), prefix)).join("")}</div>` : `<p>${inline(text, prefix)}</p>`);
  }
  return { html: out.join("\n"), toc };
}

function frontmatter(raw) {
  const m = raw.replace(/\r/g, "").match(/^---\n([\s\S]*?)\n---\n?/);
  const meta = {};
  if (m) for (const l of m[1].split("\n")) { const [k, ...v] = l.split(":"); meta[k.trim()] = v.join(":").trim(); }
  return { meta, body: m ? raw.replace(/\r/g, "").slice(m[0].length) : raw };
}

// ---------- read the content ----------
const pages = {};
for (const lang of Object.keys(langs)) {
  const dir = path.join(root, "content", lang);
  pages[lang] = existsSync(dir)
    ? readdirSync(dir).filter((f) => f.endsWith(".md")).sort().map((f, n) => {
        const { meta, body } = frontmatter(readFileSync(path.join(dir, f), "utf8"));
        const slug = f.replace(/^\d+-/, "").replace(/\.md$/, "");
        return { n: n + 1, slug, title: meta.title ?? f, body, group: groupOf[slug] ?? "admin", images: (body.match(/!\[/g) ?? []).length };
      })
    : [];
}

// ---------- write the site ----------
const site = path.join(root, "site");
mkdirSync(path.join(site, "assets"), { recursive: true });
for (const f of ["manual.css", "manual.js"]) copyFileSync(path.join(root, "assets", f), path.join(site, "assets", f));
for (const l of Object.keys(langs)) rmSync(path.join(site, l), { recursive: true, force: true });

const icon = {
  search: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
  moon: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z"/></svg>`,
  menu: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>`,
  globe: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>`,
  arrow: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="flip"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`,
};

function sidebar(lang, current) {
  const L = langs[lang];
  const blocks = groupOrder.map((g) => {
    const items = pages[lang].filter((p) => p.group === g);
    if (!items.length) return "";
    return `<div class="grp"><h4>${L.groups[g]}</h4>${items.map((p) => `<a href="${p.slug}.html" class="${p === current ? "on" : ""}"><span class="num">${p.n}</span>${esc(p.title)}</a>`).join("")}</div>`;
  });
  return `<nav class="side" id="side" aria-label="${L.contents}"><a class="home ${current ? "" : "on"}" href="index.html">${L.contents}</a>${blocks.join("")}</nav>`;
}

function shell(lang, current, main, toc = []) {
  const L = langs[lang];
  const twin = current && pages[L.other].find((p) => p.slug === current.slug);
  const otherHref = `../${L.other}/${twin ? twin.slug : "index"}.html`;
  const tocHtml = toc.length > 2 ? `<aside class="toc" aria-label="${L.onThis}"><h4>${L.onThis}</h4>${toc.map((t) => `<a href="#${t.id}" class="l${t.level}">${esc(t.text)}</a>`).join("")}</aside>` : "<aside class=\"toc\"></aside>";
  return `<!doctype html><html lang="${L.htmlLang}" dir="${L.dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(current ? current.title + " · " : "")}${L.title}</title><meta name="description" content="${esc(L.tagline)}"><link rel="stylesheet" href="../assets/manual.css"><script>try{var t=localStorage.getItem("uswah-theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.theme=t}catch(e){}</script></head><body data-lang="${lang}" data-none="${esc(L.noResults)}">
<header class="top"><button class="icon burger" id="burger" aria-label="${L.menu}">${icon.menu}</button><a class="brand" href="index.html"><span class="logo">U</span><span>${L.title}</span></a>
<button class="searchbtn" id="searchbtn" type="button">${icon.search}<span>${L.search}</span><kbd>Ctrl K</kbd></button>
<div class="tools"><a class="pill" href="${otherHref}" hreflang="${L.other}">${icon.globe}<span>${L.otherName}</span></a><button class="icon" id="theme" type="button" aria-label="${L.theme}">${icon.moon}</button></div></header>
<div class="layout">${sidebar(lang, current)}<main id="main">${main}</main>${tocHtml}</div>
<div class="scrim" id="scrim"></div>
<div class="modal" id="modal" hidden><div class="box" role="dialog" aria-label="${L.search}"><div class="field">${icon.search}<input id="q" type="search" placeholder="${L.searchHint}" autocomplete="off"><button type="button" class="icon" id="qclose" aria-label="${L.close}">✕</button></div><div id="results"></div></div></div>
<div class="lightbox" id="lightbox" hidden><img alt=""><p></p></div>
<script src="search.js"></script><script src="../assets/manual.js"></script></body></html>`;
}

const searchIndex = {};
for (const lang of Object.keys(langs)) {
  const L = langs[lang];
  mkdirSync(path.join(site, lang), { recursive: true });
  const list = pages[lang];
  searchIndex[lang] = [];
  list.forEach((p, k) => {
    const { html, toc } = markdown(p.body, "../");
    // The search index: one entry per heading with the text under it.
    let heading = p.title, id = "";
    let buf = [];
    const flush = () => { const text = plain(buf.join(" ")); if (text) searchIndex[lang].push({ p: p.title, u: `${p.slug}.html${id ? "#" + id : ""}`, h: heading, t: text.slice(0, 1200) }); buf = []; };
    for (const line of p.body.split("\n")) {
      const h = line.match(/^(#{2,3})\s+(.*)$/);
      if (h) { flush(); heading = plain(h[2]); id = slugify(h[2]); } else buf.push(line);
    }
    flush();
    const prev = list[k - 1], next = list[k + 1];
    const card = (q, dir) => (q ? `<a class="pcard ${dir}" href="${q.slug}.html"><small>${dir === "prev" ? L.prev : L.next}</small><strong>${esc(q.title)}</strong></a>` : "<span></span>");
    const main = `<div class="crumb">${L.groups[p.group]}</div><h1>${esc(p.title)}</h1><div class="meta">${p.images} ${L.pictures}</div><article class="doc">${html}</article><div class="pager">${card(prev, "prev")}${card(next, "next")}</div>`;
    writeFileSync(path.join(site, lang, `${p.slug}.html`), shell(lang, p, main, toc));
  });
  const cards = groupOrder.map((g) => {
    const items = list.filter((p) => p.group === g);
    return items.length ? `<section class="cardgroup"><h2>${L.groups[g]}</h2><div class="cards">${items.map((p) => `<a class="card" href="${p.slug}.html"><span class="num">${p.n}</span><strong>${esc(p.title)}</strong><span class="go">${icon.arrow}</span></a>`).join("")}</div></section>` : "";
  }).join("");
  const pictureCount = list.reduce((s, p) => s + p.images, 0);
  const hero = `<section class="hero"><h1>${L.title}</h1><p>${L.tagline}</p><div class="stats"><span><b>${list.length}</b> ${L.pages}</span><span><b>${pictureCount}</b> ${L.pictures}</span><span><b>2</b> ${L.languages}</span></div>${list[0] ? `<a class="cta" href="${list[0].slug}.html">${L.start} ${icon.arrow}</a>` : ""}</section>`;
  writeFileSync(path.join(site, lang, "index.html"), shell(lang, null, hero + cards));
  writeFileSync(path.join(site, lang, "search.js"), `window.SEARCH=${JSON.stringify(searchIndex[lang])};`);
}

writeFileSync(path.join(site, "index.html"), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Uswah</title><link rel="stylesheet" href="assets/manual.css"><script>try{document.documentElement.dataset.theme=localStorage.getItem("uswah-theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")}catch(e){}</script></head><body class="landing"><main class="choose"><span class="logo big">U</span><h1>Uswah</h1><p>Manual · راهنما</p><div class="cards two"><a class="card" href="en/index.html"><strong>English</strong><span class="go">→</span></a><a class="card" href="fa/index.html" dir="rtl"><strong>دری</strong><span class="go">←</span></a></div></main></body></html>`);
process.stdout.write(`Built ${pages.en.length} English and ${pages.fa.length} Dari pages.\n`);
