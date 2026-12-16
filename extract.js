(() => {
  "use strict";

  const Knigi = (window.Knigi = window.Knigi || {});
  const SKIP_TITLE =
    /^(contents|table of contents|оглавление|содержание|title page|titlepage|imprint|colophon|uncopyright|copyright|half[- ]title|cover)$/i;

  function clean(value) {
    return String(value || "")
      .replace(/\u00ad/g, "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }

  function textNS(node, local) {
    if (!node) return "";
    const found = node.getElementsByTagNameNS("*", local)[0];
    return found ? clean(found.textContent) : "";
  }

  function decodeXml(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(buffer);
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be").decode(buffer);
    }
    const head = new TextDecoder("latin1").decode(bytes.slice(0, 180));
    const match = head.match(/encoding=["']([A-Za-z0-9._-]+)["']/i);
    const label = match ? match[1].toLowerCase().replace("cp", "windows-") : "utf-8";
    try {
      return new TextDecoder(label).decode(buffer);
    } catch {
      return new TextDecoder("utf-8").decode(buffer);
    }
  }

  function decodeText(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(buffer);
    }
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return new TextDecoder("utf-8").decode(buffer);
    }
    const utf = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
    const bad = (utf.match(/\uFFFD/g) || []).length;
    if (bad > 6) {
      try {
        return new TextDecoder("windows-1251").decode(buffer);
      } catch {
        return utf;
      }
    }
    return utf;
  }

  function stripGutenberg(text) {
    let body = String(text || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const start = body.search(/\*\*\*\s*START OF (THE |THIS )?PROJECT GUTENBERG[\s\S]{0,240}?\*\*\*/i);
    if (start >= 0) {
      const endOfMark = body.indexOf("\n", start);
      body = body.slice(endOfMark >= 0 ? endOfMark + 1 : start);
    }
    const end = body.search(/\*\*\*\s*END OF (THE |THIS )?PROJECT GUTENBERG/i);
    if (end >= 0) body = body.slice(0, end);
    return body.trim();
  }

  function splitLarge(chapters) {
    const out = [];
    chapters.forEach((chapter) => {
      const paragraphs = (chapter.paragraphs || []).map(clean).filter((p) => p.length > 0);
      if (paragraphs.length <= 100) {
        if (paragraphs.length) out.push({ title: chapter.title, paragraphs });
        return;
      }
      for (let i = 0; i < paragraphs.length; i += 40) {
        const slice = paragraphs.slice(i, i + 40);
        const part = Math.floor(i / 40) + 1;
        const total = Math.ceil(paragraphs.length / 40);
        out.push({
          title: total > 1 ? chapter.title + " · " + part : chapter.title,
          paragraphs: slice,
        });
      }
    });
    return out;
  }

  function groupPageChapters(chapters) {
    if (chapters.length < 24) return chapters;
    const average = chapters.reduce((sum, chapter) => sum + (chapter.paragraphs || []).length, 0) / chapters.length;
    if (average > 8) return chapters;
    const grouped = [];
    const size = 8;
    for (let i = 0; i < chapters.length; i += size) {
      const slice = chapters.slice(i, i + size);
      const paragraphs = [];
      slice.forEach((chapter) => {
        (chapter.paragraphs || []).forEach((paragraph) => paragraphs.push(paragraph));
      });
      if (paragraphs.length) {
        grouped.push({
          title: "Страницы " + (i + 1) + "–" + (i + slice.length),
          paragraphs,
        });
      }
    }
    return grouped.length ? grouped : chapters;
  }

  function keepChapter(chapter) {
    const text = chapter.paragraphs.join(" ");
    const title = String(chapter.title || "").trim();
    if (text.length < 12) return false;
    if (/^(imprint|colophon|uncopyright|copyright|titlepage|title page|half[- ]title|cover)$/i.test(title)) return false;
    if (SKIP_TITLE.test(title) && text.length < 1200) return false;
    return true;
  }

  const CHAPTER_LINE =
    /^(?:chapter|глава|part|часть|book|книга|letter|письмо|stave|volume|том|prologue|prolog|эпилог|epilogue|предисловие|introduction)\b[^\n]{0,90}$/i;
  const ROMAN_LINE = /^(?:[IVXLCDM]{1,8}|[0-9]{1,3})\.?$/;

  function extractTxt(text, fallbackTitle) {
    const body = stripGutenberg(text);
    const lines = body.split("\n");
    const chapters = [];
    let current = { title: fallbackTitle || "Начало", paragraphs: [] };
    let bucket = [];

    function flush() {
      const paragraph = clean(bucket.join(" "));
      bucket = [];
      if (paragraph) current.paragraphs.push(paragraph);
    }

    function pushChapter() {
      flush();
      if (current.paragraphs.length) chapters.push(current);
    }

    lines.forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        flush();
        return;
      }
      const heading =
        trimmed.length < 90 && (CHAPTER_LINE.test(trimmed) || (ROMAN_LINE.test(trimmed) && current.paragraphs.length > 0));
      if (heading) {
        pushChapter();
        current = { title: trimmed, paragraphs: [] };
        return;
      }
      bucket.push(trimmed);
    });
    pushChapter();
    const ready = splitLarge(chapters).filter(keepChapter);
    if (!ready.length && clean(body)) {
      return { title: fallbackTitle || "Книга", author: "", language: "", chapters: splitLarge([{ title: fallbackTitle || "Текст", paragraphs: [clean(body)] }]) };
    }
    return { title: fallbackTitle || ready[0].title || "Книга", author: "", language: "", chapters: ready };
  }

  function blocksOf(root) {
    if (!root) return [];
    const nodes = [...root.querySelectorAll("h1,h2,h3,h4,p,li,blockquote")];
    return nodes.filter((el) => {
      let parent = el.parentElement;
      while (parent && parent !== root) {
        if (/^(P|LI|BLOCKQUOTE|H[1-4])$/.test(parent.tagName)) return false;
        parent = parent.parentElement;
      }
      return true;
    });
  }

  function htmlToChapters(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script,style,noscript,svg").forEach((node) => node.remove());
    const root = doc.body || doc.documentElement;
    const blocks = blocksOf(root);
    const headings = blocks.filter((el) => el.tagName === "H1" || el.tagName === "H2");
    if (headings.length < 2) {
      const paragraphs = [];
      let title = "";
      blocks.forEach((el) => {
        const text = clean(el.textContent);
        if (!text) return;
        if (!title && /^H[1-3]$/.test(el.tagName)) title = text;
        else paragraphs.push(text);
      });
      if (!paragraphs.length) {
        const plain = clean(root ? root.textContent : "");
        if (plain) paragraphs.push(...plain.split(/\n{2,}/).map(clean).filter(Boolean));
      }
      return title || paragraphs.length ? [{ title: title || "Глава", paragraphs }] : [];
    }
    const chapters = [];
    let current = { title: "Начало", paragraphs: [] };
    blocks.forEach((el) => {
      const text = clean(el.textContent);
      if (!text) return;
      if (el.tagName === "H1" || el.tagName === "H2") {
        if (current.paragraphs.length || (current.title && current.title !== "Начало")) chapters.push(current);
        current = { title: text, paragraphs: [] };
        return;
      }
      current.paragraphs.push(text);
    });
    if (current.paragraphs.length || current.title !== "Начало") chapters.push(current);
    return chapters;
  }

  function resolveZipPath(base, href) {
    try {
      const url = new URL(href, "http://local/" + base);
      return decodeURIComponent(url.pathname.replace(/^\/+/, ""));
    } catch {
      return (base + href).replace(/^\.?\//, "");
    }
  }

  function zipFile(zip, path) {
    return zip.file(path) || zip.file(decodeURIComponent(path)) || zip.file(path.replace(/^\/+/, ""));
  }

  async function extractEpub(buffer) {
    if (!window.JSZip) throw new Error("zip");
    const zip = await JSZip.loadAsync(buffer);
    const containerFile = zip.file("META-INF/container.xml");
    if (!containerFile) throw new Error("epub");
    const container = await containerFile.async("string");
    const opfMatch = container.match(/full-path\s*=\s*"([^"]+)"/i);
    if (!opfMatch) throw new Error("epub");
    const opfPath = decodeURIComponent(opfMatch[1]);
    const opfFile = zipFile(zip, opfPath);
    if (!opfFile) throw new Error("epub");
    const opfXml = await opfFile.async("string");
    const doc = new DOMParser().parseFromString(opfXml, "application/xml");
    const title = textNS(doc, "title") || "Книга";
    const author = textNS(doc, "creator");
    const language = (textNS(doc, "language") || "").toLowerCase();
    const base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
    const manifest = {};
    [...doc.getElementsByTagName("item")].forEach((item) => {
      manifest[item.getAttribute("id")] = {
        href: item.getAttribute("href") || "",
        type: (item.getAttribute("media-type") || "").toLowerCase(),
      };
    });
    const spine = [...doc.getElementsByTagName("itemref")].map((item) => item.getAttribute("idref"));
    const chapters = [];
    for (const id of spine) {
      const item = manifest[id];
      if (!item) continue;
      const htmlLike = item.type.includes("html") || /\.x?html?$/i.test(item.href);
      if (!htmlLike) continue;
      const file = zipFile(zip, resolveZipPath(base, item.href));
      if (!file) continue;
      const html = await file.async("string");
      htmlToChapters(html).forEach((chapter) => chapters.push(chapter));
    }
    const notice = chapters.some((chapter) => {
      const blob = ((chapter.title || "") + " " + (chapter.paragraphs || []).slice(0, 2).join(" ")).toLowerCase();
      return blob.includes("produced in epub format by the internet archive") || blob.includes("optical character recognition");
    });
    const withoutNotice = chapters.filter((chapter) => {
      const blob = ((chapter.title || "") + " " + (chapter.paragraphs || []).slice(0, 2).join(" ")).toLowerCase();
      return !blob.includes("produced in epub format by the internet archive") && !blob.includes("optical character recognition");
    });
    const grouped = groupPageChapters(withoutNotice.length ? withoutNotice : chapters);
    const ready = splitLarge(grouped).filter(keepChapter);
    if (!ready.length) throw new Error("empty");
    return {
      title,
      author,
      language,
      chapters: ready,
      format: "EPUB",
      note: notice ? "Скан: в тексте бывают ошибки распознавания." : "",
    };
  }

  function personName(node) {
    if (!node) return "";
    const parts = [textNS(node, "first-name"), textNS(node, "middle-name"), textNS(node, "last-name")].filter(Boolean);
    return parts.join(" ") || textNS(node, "nickname");
  }

  function sectionTitle(section) {
    const title = [...section.children].find((node) => node.localName === "title");
    return title ? clean(title.textContent) : "";
  }

  function directPieces(section) {
    const nodes = [...section.children].filter((node) => ["p", "poem", "cite", "subtitle", "epigraph"].includes(node.localName));
    const paragraphs = [];
    nodes.forEach((node) => {
      if (node.localName === "poem" || node.localName === "cite" || node.localName === "epigraph") {
        const lines = [...node.getElementsByTagNameNS("*", "v")].map((line) => clean(line.textContent)).filter(Boolean);
        if (lines.length) paragraphs.push(lines.join("\n"));
        else {
          const text = clean(node.textContent);
          if (text) paragraphs.push(text);
        }
        return;
      }
      const text = clean(node.textContent);
      if (text) paragraphs.push(text);
    });
    return paragraphs;
  }

  function walkSection(section, fallback) {
    const title = sectionTitle(section) || fallback || "Глава";
    const children = [...section.children].filter((node) => node.localName === "section");
    const own = directPieces(section);
    const chapters = [];
    if (own.length) chapters.push({ title, paragraphs: own });
    children.forEach((child, index) => {
      chapters.push(...walkSection(child, title !== "Глава" ? title : "Глава " + (index + 1)));
    });
    return chapters;
  }

  function extractFb2(xml) {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("fb2");
    const info = doc.getElementsByTagNameNS("*", "title-info")[0];
    const title = (info && textNS(info, "book-title")) || "Книга";
    const author = personName(info && info.getElementsByTagNameNS("*", "author")[0]);
    const language = ((info && textNS(info, "lang")) || "").toLowerCase();
    const bodies = [...doc.getElementsByTagNameNS("*", "body")];
    const main = bodies.find((body) => !body.getAttribute("name")) || bodies[0];
    if (!main) throw new Error("empty");
    const top = [...main.children].filter((node) => node.localName === "section");
    let chapters = [];
    if (top.length) top.forEach((section) => chapters.push(...walkSection(section)));
    else chapters = walkSection(main, title);
    const ready = splitLarge(chapters).filter(keepChapter);
    if (!ready.length) throw new Error("empty");
    return { title, author, language, chapters: ready, format: "FB2" };
  }

  function extractHtml(html, fallbackTitle) {
    const chapters = splitLarge(htmlToChapters(html)).filter(keepChapter);
    if (!chapters.length) throw new Error("empty");
    return { title: fallbackTitle || chapters[0].title || "Книга", author: "", language: "", chapters, format: "HTML" };
  }

  async function extractDocx(buffer) {
    if (!window.mammoth) throw new Error("docx");
    const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
    const book = extractHtml(result.value || "");
    book.format = "DOCX";
    return book;
  }

  function pageLines(textContent) {
    const lines = [];
    let current = [];
    let lastY = null;
    (textContent.items || []).forEach((item) => {
      const text = item.str || "";
      const y = item.transform ? item.transform[5] : 0;
      if (lastY != null && Math.abs(y - lastY) > 3) {
        const gap = lastY - y;
        const line = clean(current.join(""));
        if (line) lines.push({ text: line, gap });
        current = [];
      }
      current.push(text);
      lastY = y;
    });
    const tail = clean(current.join(""));
    if (tail) lines.push({ text: tail, gap: 0 });
    const paragraphs = [];
    let bucket = [];
    lines.forEach((line) => {
      if (line.gap > 16 && bucket.length) {
        paragraphs.push(clean(bucket.join(" ")));
        bucket = [];
      }
      bucket.push(line.text);
    });
    if (bucket.length) paragraphs.push(clean(bucket.join(" ")));
    return paragraphs.filter(Boolean);
  }

  async function extractPdf(buffer) {
    if (!window.pdfjsLib) throw new Error("pdf");
    pdfjsLib.GlobalWorkerOptions.workerSrc = "/Books-/vendor/pdf.worker.min.js";
    const data = new Uint8Array(buffer);
    let pdf;
    try {
      pdf = await pdfjsLib.getDocument({ data }).promise;
    } catch {
      pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer), disableWorker: true }).promise;
    }
    const total = pdf.numPages || 0;
    const limit = Math.min(total, 250);
    const pageParas = [];
    for (let i = 1; i <= limit; i += 1) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      pageParas.push(pageLines(content));
    }
    const chapters = [];
    const size = 8;
    for (let i = 0; i < pageParas.length; i += size) {
      const slice = pageParas.slice(i, i + size);
      const paragraphs = slice.flat().filter(Boolean);
      if (!paragraphs.length) continue;
      const from = i + 1;
      const to = i + slice.length;
      chapters.push({ title: from === to ? "Страница " + from : "Страницы " + from + "–" + to, paragraphs });
    }
    const ready = splitLarge(chapters).filter(keepChapter);
    if (!ready.length) throw new Error("empty");
    return {
      title: "PDF",
      author: "",
      language: "",
      chapters: ready,
      format: "PDF",
      note: total > limit ? "В библиотеку вошли первые " + limit + " страниц из " + total + "." : "",
    };
  }

  function looksZip(buffer) {
    const bytes = new Uint8Array(buffer);
    return bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  }

  async function extractFile(file) {
    const buffer = await file.arrayBuffer();
    const name = file.name || "book";
    const lower = name.toLowerCase();
    const fallback = name.replace(/\.[^.]+$/i, "").replace(/[_]+/g, " ").trim() || "Книга";
    const zip = looksZip(buffer);
    if (lower.endsWith(".pdf") || (new Uint8Array(buffer)[0] === 0x25 && new Uint8Array(buffer)[1] === 0x50)) {
      const book = await extractPdf(buffer);
      if (!book.title || book.title === "PDF") book.title = fallback;
      return book;
    }
    if (zip) {
      const archive = await JSZip.loadAsync(buffer);
      const mimetype = archive.file("mimetype");
      if (mimetype && (await mimetype.async("string")).includes("epub")) {
        const book = await extractEpub(buffer);
        if (!book.title) book.title = fallback;
        return book;
      }
      if (archive.file("META-INF/container.xml")) {
        const book = await extractEpub(buffer);
        if (!book.title) book.title = fallback;
        return book;
      }
      if (archive.file("word/document.xml") || lower.endsWith(".docx")) {
        const book = await extractDocx(buffer);
        book.title = fallback;
        return book;
      }
      const fb2Name = Object.keys(archive.files).find((item) => item.toLowerCase().endsWith(".fb2"));
      if (fb2Name) {
        const book = extractFb2(await archive.file(fb2Name).async("string"));
        if (!book.title) book.title = fallback;
        return book;
      }
    }
    if (lower.endsWith(".docx")) {
      const book = await extractDocx(buffer);
      book.title = fallback;
      return book;
    }
    const text = lower.endsWith(".fb2") ? decodeXml(buffer) : decodeText(buffer);
    if (lower.endsWith(".fb2") || /<FictionBook[\s>]/i.test(text.slice(0, 500))) {
      const book = extractFb2(text);
      if (!book.title) book.title = fallback;
      return book;
    }
    if (lower.endsWith(".html") || lower.endsWith(".htm") || /<html[\s>]/i.test(text.slice(0, 400)) || /<!doctype html/i.test(text.slice(0, 400))) {
      const book = extractHtml(text, fallback);
      book.title = book.title && book.title !== "Глава" ? book.title : fallback;
      return book;
    }
    const book = extractTxt(text, fallback);
    book.format = "TXT";
    if (!book.title || book.title === "Начало") book.title = fallback;
    return book;
  }

  Knigi.extract = {
    clean,
    extractTxt,
    extractEpub,
    extractFb2,
    extractHtml,
    extractDocx,
    extractPdf,
    extractFile,
    looksZip,
    htmlToChapters,
  };
})();
