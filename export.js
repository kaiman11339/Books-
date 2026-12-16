(() => {
  "use strict";

  const Knigi = (window.Knigi = window.Knigi || {});

  function escapeXml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fileBase(title) {
    const clean = String(title || "Книга").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
    return clean || "Книга";
  }

  function chapterBody(chapter, lang) {
    const translated = chapter.translations && lang ? chapter.translations[lang] : null;
    if (translated && translated.paragraphs && translated.paragraphs.length && !translated.partial) {
      return { title: chapter.title, paragraphs: translated.paragraphs, translated: true };
    }
    if (translated && translated.paragraphs && translated.paragraphs.length) {
      return { title: chapter.title, paragraphs: translated.paragraphs, translated: true, partial: true };
    }
    return { title: chapter.title, paragraphs: chapter.paragraphs || [], translated: false };
  }

  function buildTxt(book, chapters, lang) {
    const lines = [book.title || "Книга", book.author || "", ""];
    if (lang) lines.push("Перевод: " + (Knigi.translate.langName(lang) || lang), "");
    chapters.forEach((chapter) => {
      const body = chapterBody(chapter, lang);
      lines.push(body.title || "Глава");
      lines.push("");
      body.paragraphs.forEach((paragraph) => {
        lines.push(paragraph);
        lines.push("");
      });
      if (body.partial) {
        lines.push("(Глава переведена не до конца.)");
        lines.push("");
      }
    });
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
      const rand = (Math.random() * 16) | 0;
      const value = char === "x" ? rand : (rand & 0x3) | 0x8;
      return value.toString(16);
    });
  }

  async function buildEpub(book, chapters, lang) {
    if (!window.JSZip) throw new Error("zip");
    const zip = new JSZip();
    const language = lang || Knigi.translate.normalizeLang(book.language) || "ru";
    const id = "urn:uuid:" + uuid();
    const modified = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const used = chapters.map((chapter, index) => ({ index, body: chapterBody(chapter, lang) }));
    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    zip.file(
      "META-INF/container.xml",
      '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    );
    const manifest = ['<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'];
    const spine = [];
    const nav = [];
    used.forEach((item) => {
      const name = "chap-" + item.index + ".xhtml";
      const title = item.body.title || "Глава " + (item.index + 1);
      const paragraphs = item.body.paragraphs.map((paragraph) => "<p>" + escapeXml(paragraph) + "</p>").join("\n");
      const xhtml =
        '<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="' +
        escapeXml(language) +
        '"><head><title>' +
        escapeXml(title) +
        '</title></head><body><h1>' +
        escapeXml(title) +
        "</h1>\n" +
        paragraphs +
        "</body></html>";
      zip.file("OEBPS/" + name, xhtml);
      manifest.push('<item id="c' + item.index + '" href="' + name + '" media-type="application/xhtml+xml"/>');
      spine.push('<itemref idref="c' + item.index + '"/>');
      nav.push('<li><a href="' + name + '">' + escapeXml(title) + "</a></li>");
    });
    const navDoc =
      '<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>' +
      escapeXml(book.title || "Книга") +
      '</title></head><body><nav epub:type="toc"><ol>' +
      nav.join("") +
      "</ol></nav></body></html>";
    zip.file("OEBPS/nav.xhtml", navDoc);
    const opf =
      '<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">' +
      escapeXml(id) +
      "</dc:identifier><dc:title>" +
      escapeXml(book.title || "Книга") +
      "</dc:title><dc:language>" +
      escapeXml(language) +
      "</dc:language><dc:creator>" +
      escapeXml(book.author || "") +
      '</dc:creator><meta property="dcterms:modified">' +
      modified +
      "</meta></metadata><manifest>" +
      manifest.join("") +
      "</manifest><spine>" +
      spine.join("") +
      "</spine></package>";
    zip.file("OEBPS/content.opf", opf);
    return zip.generateAsync({ type: "blob", mimeType: "application/epub+zip" });
  }

  async function saveBlob(blob, filename) {
    const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: filename });
        return "share";
      } catch (error) {
        if (error && error.name === "AbortError") return "abort";
      }
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return "download";
  }

  Knigi.exportBook = { buildTxt, buildEpub, saveBlob, fileBase, chapterBody };
})();
