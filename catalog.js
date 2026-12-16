(() => {
  "use strict";

  const Knigi = (window.Knigi = window.Knigi || {});

  function absUrl(href, base) {
    try {
      return new URL(href, base).href;
    } catch {
      return href;
    }
  }

  async function fetchText(url, ms) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms || 20000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) {
        const error = new Error("http " + res.status);
        error.status = res.status;
        throw error;
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  async function textOf(url, ms) {
    const res = await fetchText(url, ms);
    return res.text();
  }

  async function bufferOf(url, ms) {
    const res = await fetchText(url, ms || 45000);
    const length = Number(res.headers.get("content-length") || 0);
    if (length > 18 * 1024 * 1024) throw new Error("big");
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength > 18 * 1024 * 1024) throw new Error("big");
    return buffer;
  }

  function parseOpds(xml) {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) return { entries: [], next: "" };
    const feed = doc.getElementsByTagName("feed")[0] || doc.documentElement;
    const nextLink = [...feed.children].find((node) => node.localName === "link" && node.getAttribute("rel") === "next");
    const entries = [...feed.children].filter((node) => node.localName === "entry").map((entry) => {
      const title = Knigi.extract.clean((entry.getElementsByTagName("title")[0] || {}).textContent || "");
      const contentNode = entry.getElementsByTagName("content")[0];
      const authorNode = entry.getElementsByTagName("author")[0];
      const authorFromAuthor = authorNode ? Knigi.extract.clean((authorNode.getElementsByTagName("name")[0] || {}).textContent || "") : "";
      const author = authorFromAuthor || Knigi.extract.clean(contentNode ? contentNode.textContent : "");
      const links = [...entry.getElementsByTagName("link")].map((link) => ({
        rel: link.getAttribute("rel") || "",
        type: link.getAttribute("type") || "",
        href: link.getAttribute("href") || "",
        title: link.getAttribute("title") || "",
      }));
      const idText = (entry.getElementsByTagName("id")[0] || {}).textContent || "";
      const idMatch = (idText + " " + links.map((link) => link.href).join(" ")).match(/ebooks\/(\d+)/);
      const langs = [...entry.getElementsByTagNameNS("*", "language")].map((node) => Knigi.translate.normalizeLang(node.textContent));
      return { title, author, links, pgId: idMatch ? idMatch[1] : "", language: langs.find(Boolean) || "" };
    });
    return { entries: entries.filter((entry) => entry.pgId && entry.title), next: nextLink ? nextLink.getAttribute("href") || "" : "" };
  }

  function gutenbergCard(entry) {
    return {
      id: "gutenberg:" + entry.pgId,
      source: "gutenberg",
      sourceLabel: "Project Gutenberg",
      title: entry.title,
      author: entry.author,
      language: entry.language || "",
      coverUrl: "https://www.gutenberg.org/cache/epub/" + entry.pgId + "/pg" + entry.pgId + ".cover.medium.jpg",
      formats: ["EPUB"],
      pageUrl: "https://www.gutenberg.org/ebooks/" + entry.pgId,
      pgId: entry.pgId,
    };
  }

  async function searchGutendex(query, lang) {
    const url = new URL("https://gutendex.com/books");
    url.searchParams.set("search", query);
    if (lang) url.searchParams.set("languages", lang);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(url.toString(), { signal: ctrl.signal });
      const type = res.headers.get("content-type") || "";
      if (!res.ok || type.indexOf("json") === -1) throw new Error("gutendex");
      const data = await res.json();
      const results = (data.results || [])
        .filter((book) => book && book.copyright !== true && book.id)
        .map((book) => {
          const formats = book.formats || {};
          const labels = [];
          Object.keys(formats).forEach((mime) => {
            if (mime.indexOf("epub") >= 0) labels.push("EPUB");
            else if (mime.indexOf("pdf") >= 0) labels.push("PDF");
            else if (mime.indexOf("text/plain") >= 0) labels.push("TXT");
            else if (mime.indexOf("text/html") >= 0) labels.push("HTML");
          });
          return {
            id: "gutenberg:" + book.id,
            source: "gutenberg",
            sourceLabel: "Project Gutenberg",
            title: book.title || "Без названия",
            author: (book.authors || []).map((person) => person.name).filter(Boolean).join(", "),
            language: Knigi.translate.normalizeLang((book.languages || [])[0] || ""),
            coverUrl: formats["image/jpeg"] || "https://www.gutenberg.org/cache/epub/" + book.id + "/pg" + book.id + ".cover.medium.jpg",
            formats: [...new Set(labels.length ? labels : ["EPUB"])],
            pageUrl: "https://www.gutenberg.org/ebooks/" + book.id,
            pgId: String(book.id),
            direct: formats,
          };
        });
      return { results, next: data.next || "" };
    } finally {
      clearTimeout(timer);
    }
  }

  async function searchOpds(query, pageUrl) {
    const url = pageUrl || "https://www.gutenberg.org/ebooks/search.opds/?query=" + encodeURIComponent(query);
    const xml = await textOf(url, 20000);
    const parsed = parseOpds(xml);
    return {
      results: parsed.entries.map(gutenbergCard),
      next: parsed.next ? absUrl(parsed.next, url) : "",
    };
  }

  async function searchGutenberg(query, lang, pageUrl) {
    if (pageUrl && pageUrl.indexOf("gutendex.com") >= 0) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      try {
        const res = await fetch(pageUrl.replace(/^http:/, "https:"), { signal: ctrl.signal });
        const type = res.headers.get("content-type") || "";
        if (!res.ok || type.indexOf("json") === -1) throw new Error("gutendex");
        const data = await res.json();
        return {
          results: (data.results || [])
            .filter((book) => book && book.copyright !== true && book.id)
            .map((book) => gutenbergCard({
              pgId: String(book.id),
              title: book.title || "Без названия",
              author: (book.authors || []).map((person) => person.name).filter(Boolean).join(", "),
              language: Knigi.translate.normalizeLang((book.languages || [])[0] || ""),
              links: [],
            })),
          next: data.next || "",
        };
      } finally {
        clearTimeout(timer);
      }
    }
    if (!pageUrl) {
      try {
        const found = await searchGutendex(query, lang);
        if (found.results.length) return found;
      } catch {
        /* Gutendex often answers with a Cloudflare page. The official OPDS catalog is the fallback. */
      }
    }
    const found = await searchOpds(query, pageUrl);
    if (!lang) return found;
    const kept = [];
    const slice = found.results.slice(0, 10);
    for (let i = 0; i < slice.length; i += 1) {
      const card = slice[i];
      try {
        const detail = await loadGutenbergRecord(card.pgId);
        card.language = detail.language || card.language;
        card.author = detail.author || card.author;
        card.title = detail.title || card.title;
        if (!detail.language || detail.language === lang) kept.push(card);
      } catch {
        kept.push(card);
      }
    }
    return { results: kept, next: found.next };
  }

  async function loadGutenbergRecord(pgId) {
    const xml = await textOf("https://www.gutenberg.org/ebooks/" + pgId + ".opds", 20000);
    const parsed = parseOpds(xml);
    const entry = parsed.entries[0] || { title: "", author: "", language: "", links: [] };
    const epubs = entry.links.filter((link) => link.rel.indexOf("acquisition") >= 0 && link.type.indexOf("epub") >= 0);
    epubs.sort((a, b) => (a.href.indexOf("noimages") >= 0 ? -1 : 1) - (b.href.indexOf("noimages") >= 0 ? -1 : 1));
    return {
      title: entry.title,
      author: entry.author,
      language: entry.language,
      epubs: epubs.map((link) => absUrl(link.href, "https://www.gutenberg.org/ebooks/" + pgId + ".opds")),
    };
  }

  function parseStandard(html, pageUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const results = [...doc.querySelectorAll("ol.ebooks-list > li")].map((item) => {
      const about = item.getAttribute("about") || "";
      const titleNode = item.querySelector("a[property='schema:url'] [property='schema:name'], [property='schema:name']");
      const authorNode = item.querySelector(".author [property='schema:name']");
      const image = item.querySelector("img");
      const title = Knigi.extract.clean(titleNode ? titleNode.textContent : "");
      if (!about || !title) return null;
      return {
        id: "standardebooks:" + about,
        source: "standardebooks",
        sourceLabel: "Standard Ebooks",
        title,
        author: Knigi.extract.clean(authorNode ? authorNode.textContent : ""),
        language: "en",
        coverUrl: image ? absUrl(image.getAttribute("src") || "", "https://standardebooks.org/") : "",
        formats: ["EPUB"],
        pageUrl: absUrl(about, "https://standardebooks.org/"),
        path: about,
      };
    }).filter(Boolean);
    const next = doc.querySelector("a[rel='next']");
    return { results, next: next ? absUrl(next.getAttribute("href"), pageUrl) : "" };
  }

  async function searchStandard(query, lang, pageUrl) {
    if (lang && lang !== "en") return { results: [], next: "", note: "У Standard Ebooks книги на английском." };
    const url = pageUrl || "https://standardebooks.org/ebooks?per-page=24&query=" + encodeURIComponent(query);
    const html = await textOf(url, 20000);
    return parseStandard(html, url);
  }

  async function searchOpenLibrary(query, lang, pageUrl) {
    const url = pageUrl
      ? new URL(pageUrl)
      : new URL("https://openlibrary.org/search.json");
    if (!pageUrl) {
      url.searchParams.set("q", query);
      url.searchParams.set("ebook_access", "public");
      url.searchParams.set("has_fulltext", "true");
      url.searchParams.set("limit", "10");
      url.searchParams.set("fields", "key,title,author_name,cover_i,language,ebook_access,first_publish_year");
      if (lang && Knigi.translate.ISO3[lang]) url.searchParams.set("language", Knigi.translate.ISO3[lang]);
    }
    const res = await fetchText(url.toString(), 20000);
    const data = await res.json();
    const docs = (data.docs || []).filter((doc) => doc && doc.ebook_access === "public" && doc.key && doc.title);
    const results = docs.map((doc) => {
      const languages = (doc.language || []).map((code) => Knigi.translate.normalizeLang(code)).filter(Boolean);
      let language = "";
      if (lang && languages.includes(lang)) language = lang;
      else if (languages.length === 1) language = languages[0];
      return {
        id: "openlibrary:" + doc.key,
        source: "openlibrary",
        sourceLabel: "Open Library",
        title: doc.title,
        author: (doc.author_name || []).slice(0, 3).join(", "),
        language,
        coverUrl: doc.cover_i ? "https://covers.openlibrary.org/b/id/" + doc.cover_i + "-M.jpg" : "",
        formats: ["EPUB", "TXT"],
        pageUrl: "https://openlibrary.org" + doc.key,
        workKey: doc.key,
      };
    });
    const start = data.start || data.offset || 0;
    const found = data.numFound || data.num_found || 0;
    let next = "";
    if (found > start + docs.length) {
      const nextUrl = new URL(url.toString());
      nextUrl.searchParams.set("offset", String(start + docs.length));
      next = nextUrl.toString();
    }
    return { results, next };
  }

  function preferMeta(book, card) {
    const title = book.title && !/project gutenberg/i.test(book.title) && book.title !== "Начало" && book.title !== "PDF" ? book.title : card.title;
    const author = book.author || card.author || "";
    const language = Knigi.translate.normalizeLang(book.language) || card.language || "";
    return Object.assign({}, book, { title: title || card.title, author, language });
  }

  function iaFile(id, name) {
    return "https://archive.org/cors/" + encodeURIComponent(id) + "/" + encodeURIComponent(name);
  }

  function pickEpub(files) {
    const list = [];
    (files || []).forEach((file) => {
      const name = String(file.name || "");
      const format = String(file.format || "");
      const lower = name.toLowerCase();
      if (!lower.endsWith(".epub") && format.toUpperCase() !== "EPUB") return;
      if (/encrypted|restricted/i.test(lower + format)) return;
      const size = Number(file.size || 0);
      if (size && (size < 20 * 1024 || size > 12 * 1024 * 1024)) return;
      list.push({ name, size: size || 9e12 });
    });
    list.sort((a, b) => a.size - b.size);
    return list[0] || null;
  }

  function pickTxt(files) {
    const clean = [];
    const ocr = [];
    (files || []).forEach((file) => {
      const name = String(file.name || "");
      const format = String(file.format || "");
      const lower = name.toLowerCase();
      if (!lower.endsWith(".txt") || lower.endsWith(".gz") || /hocr|searchtext/i.test(lower)) return;
      const size = Number(file.size || 0);
      if (size > 8 * 1024 * 1024) return;
      const item = { name, size };
      if (/djvu/i.test(format) || /_djvu\.txt$/i.test(lower)) ocr.push(item);
      else clean.push(item);
    });
    clean.sort((a, b) => b.size - a.size);
    ocr.sort((a, b) => b.size - a.size);
    return clean[0] || ocr[0] || null;
  }

  function restricted(meta) {
    const info = (meta && meta.metadata) || {};
    const flag = String(info["access-restricted-item"] || info["access-restricted"] || "").toLowerCase();
    return flag === "true" || flag === "1";
  }

  async function bookFromArchive(identifier, card) {
    const res = await fetchText("https://archive.org/metadata/" + encodeURIComponent(identifier), 20000);
    const meta = await res.json();
    if (!meta || !meta.files || restricted(meta)) throw new Error("restricted");
    const epub = pickEpub(meta.files);
    const txt = pickTxt(meta.files);
    if (epub) {
      try {
        const buffer = await bufferOf(iaFile(identifier, epub.name), 60000);
        if (Knigi.extract.looksZip(buffer)) {
          const book = preferMeta(await Knigi.extract.extractEpub(buffer), card);
          book.format = "EPUB";
          if (!(book.note && txt)) return book;
        }
      } catch (error) {
        if (!txt) throw error;
      }
    }
    if (txt) {
      const text = await textOf(iaFile(identifier, txt.name), 45000);
      const book = preferMeta(Knigi.extract.extractTxt(text, card.title), card);
      book.format = "TXT";
      if (epub) book.note = "Текстовая копия с Internet Archive. Скан EPUB у этого издания читается хуже.";
      return book;
    }
    throw new Error("nofile");
  }

  async function downloadGutenberg(card, onStatus) {
    if (onStatus) onStatus("Ищу файл…");
    let record = null;
    try {
      record = await loadGutenbergRecord(card.pgId);
    } catch {
      record = null;
    }
    const direct = [];
    if (card.direct) {
      Object.keys(card.direct).forEach((mime) => {
        if (mime.indexOf("epub") >= 0) direct.push(card.direct[mime]);
      });
    }
    (record && record.epubs ? record.epubs : []).forEach((href) => direct.push(href));
    direct.push("https://www.gutenberg.org/ebooks/" + card.pgId + ".epub.noimages");
    const seen = {};
    for (const href of direct) {
      if (!href || seen[href]) continue;
      seen[href] = true;
      try {
        const host = new URL(href).hostname;
        if (/gutenberg\.org$/i.test(host)) continue;
        if (onStatus) onStatus("Скачиваю EPUB…");
        const buffer = await bufferOf(href, 45000);
        if (Knigi.extract.looksZip(buffer)) return preferMeta(await Knigi.extract.extractEpub(buffer), card);
      } catch {
        /* Gutenberg itself does not send CORS headers, so the archive copy is next. */
      }
    }
    const padded = String(card.pgId).padStart(5, "0");
    const query = "collection:gutenberg AND identifier:*" + padded + "gut";
    const search = "https://archive.org/advancedsearch.php?q=" + encodeURIComponent(query) + "&fl[]=identifier&fl[]=title&rows=8&output=json";
    try {
      if (onStatus) onStatus("Скачиваю EPUB…");
      const data = await (await fetchText(search, 20000)).json();
      const docs = (data.response && data.response.docs) || [];
      const match =
        docs.find((doc) => String(doc.identifier || "").endsWith(padded + "gut")) ||
        docs.find((doc) => String(doc.identifier || "").endsWith(String(card.pgId) + "gut")) ||
        docs[0];
      if (match && match.identifier) return await bookFromArchive(match.identifier, card);
    } catch {
      /* text mirror below */
    }
    if (onStatus) onStatus("Открываю текст…");
    const gh = "https://api.github.com/search/repositories?q=" + encodeURIComponent(card.pgId + " in:name org:GITenberg") + "&per_page=5";
    const repos = await (await fetchText(gh, 20000)).json();
    const repo = ((repos && repos.items) || []).find((item) => item.name === String(item.name) && (item.name.endsWith("_" + card.pgId) || item.name.indexOf(String(card.pgId)) >= 0));
    if (!repo) throw new Error("nofile");
    const bases = [
      "https://cdn.jsdelivr.net/gh/GITenberg/" + repo.name + "@master/" + card.pgId + "-0.txt",
      "https://cdn.jsdelivr.net/gh/GITenberg/" + repo.name + "@master/" + card.pgId + ".txt",
    ];
    let last;
    for (const url of bases) {
      try {
        const text = await textOf(url, 30000);
        if (text && text.length > 200 && text.indexOf("<!DOCTYPE") !== 0) {
          const book = preferMeta(Knigi.extract.extractTxt(text, card.title), card);
          book.format = "TXT";
          book.note = "Текст с зеркала GITenberg — той же публичной книги Project Gutenberg.";
          return book;
        }
      } catch (error) {
        last = error;
      }
    }
    throw last || new Error("nofile");
  }

  async function downloadStandard(card, onStatus) {
    if (onStatus) onStatus("Скачиваю EPUB…");
    const slug = card.path.replace(/^\/ebooks\//, "").replace(/\//g, "_");
    const tail = card.path.replace(/^\/ebooks\//, "");
    const page = "https://standardebooks.org/ebooks/" + tail + "/downloads/" + slug + ".epub";
    const html = await textOf(page, 20000);
    const candidates = [...html.matchAll(/url=([^"'>\s]+)/gi)].map((item) => item[1].replace(/&amp;/g, "&"));
    const picked = candidates.find((href) => href.indexOf("download-token") >= 0) || candidates.find((href) => href.indexOf(".epub") >= 0);
    if (!picked) throw new Error("se");
    let fileUrl = picked;
    if (fileUrl.startsWith("/")) fileUrl = "https://standardebooks.org" + fileUrl;
    const buffer = await bufferOf(fileUrl, 60000);
    if (!Knigi.extract.looksZip(buffer)) throw new Error("se");
    const book = preferMeta(await Knigi.extract.extractEpub(buffer), card);
    book.format = "EPUB";
    const cover = "https://cdn.jsdelivr.net/gh/standardebooks/" + slug + "@master/images/cover.jpg";
    try {
      const blob = await (await fetchText(cover, 15000)).blob();
      if (blob && blob.size > 1000 && blob.size < 700000) book.coverBlob = blob;
    } catch {
      /* the page thumbnail still works as an address */
    }
    return book;
  }

  async function downloadOpenLibrary(card, onStatus) {
    if (onStatus) onStatus("Ищу свободный файл…");
    const title = String(card.title || "").replace(/["\\]/g, " ").trim();
    const author = String(card.author || "").split(",")[0].replace(/["\\]/g, " ").trim();
    const queries = [];
    const lang = card.language && Knigi.translate.ISO3[card.language] ? " AND language:" + Knigi.translate.ISO3[card.language] : "";
    queries.push('mediatype:texts AND (collection:gutenberg OR collection:opensource) AND format:EPUB AND title:"' + title + '"' + (author ? ' AND creator:"' + author + '"' : "") + lang);
    queries.push('mediatype:texts AND (collection:gutenberg OR collection:opensource) AND format:EPUB AND title:"' + title + '"' + lang);
    if (!lang) queries.push('mediatype:texts AND (collection:gutenberg OR collection:opensource) AND title:"' + title + '"');
    let docs = [];
    for (const query of queries) {
      const url = "https://archive.org/advancedsearch.php?q=" + encodeURIComponent(query) + "&fl[]=identifier&fl[]=title&rows=6&output=json";
      const data = await (await fetchText(url, 20000)).json();
      docs = (data.response && data.response.docs) || [];
      if (docs.length) break;
    }
    if (!docs.length) throw new Error("nofile");
    let last;
    for (const doc of docs.slice(0, 4)) {
      try {
        if (onStatus) onStatus("Скачиваю…");
        return await bookFromArchive(doc.identifier, card);
      } catch (error) {
        last = error;
      }
    }
    throw last || new Error("nofile");
  }

  async function search(source, query, lang, pageUrl) {
    if (source === "gutenberg") return searchGutenberg(query, lang, pageUrl);
    if (source === "standardebooks") return searchStandard(query, lang, pageUrl);
    if (source === "openlibrary") return searchOpenLibrary(query, lang, pageUrl);
    const parts = await Promise.all([
      searchGutenberg(query, lang).catch(() => ({ results: [], error: true })),
      searchStandard(query, lang).catch(() => ({ results: [], error: true })),
      searchOpenLibrary(query, lang).catch(() => ({ results: [], error: true })),
    ]);
    const notes = parts.map((part) => part.note).filter(Boolean);
    return {
      results: parts.flatMap((part) => part.results || []).slice(0, 30),
      next: "",
      note: notes[0] || "",
      error: parts.every((part) => part.error),
    };
  }

  async function download(card, onStatus) {
    if (card.source === "gutenberg") return downloadGutenberg(card, onStatus);
    if (card.source === "standardebooks") return downloadStandard(card, onStatus);
    if (card.source === "openlibrary") return downloadOpenLibrary(card, onStatus);
    throw new Error("source");
  }

  Knigi.catalog = { search, download };
})();
