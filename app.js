(() => {
  "use strict";

  const Knigi = (window.Knigi = window.Knigi || {});
  const $ = (id) => document.getElementById(id);

  const state = {
    settings: null,
    results: [],
    next: "",
    searchNote: "",
    searchError: "",
    searching: false,
    query: "",
    source: "all",
    lang: "",
    running: false,
    pause: false,
    job: null,
    reader: null,
    forceKey: "",
    renderToken: 0,
    covers: new Map(),
  };

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function route() {
    const raw = (location.hash || "#/").replace(/^#/, "");
    if (raw.startsWith("/read/")) return { name: "read", id: decodeURIComponent(raw.slice("/read/".length)) };
    if (raw.startsWith("/search")) return { name: "search" };
    if (raw.startsWith("/settings")) return { name: "settings" };
    return { name: "shelf" };
  }

  function go(name, id) {
    if (name === "read") location.hash = "#/read/" + encodeURIComponent(id);
    else if (name === "search") location.hash = "#/search";
    else if (name === "settings") location.hash = "#/settings";
    else location.hash = "#/";
  }

  function themeDark(settings) {
    if (settings.theme === "dark") return true;
    if (settings.theme === "light") return false;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  function applySettings() {
    const settings = state.settings;
    document.documentElement.dataset.theme = settings.theme || "auto";
    document.documentElement.style.setProperty("--read-size", (settings.fontSize || 20) + "px");
    const color = $("theme-color");
    if (color) color.setAttribute("content", themeDark(settings) ? "#111111" : "#F6F5F2");
  }

  async function saveSettings() {
    applySettings();
    try {
      await Knigi.db.putSettings(state.settings);
    } catch {
      /* the controls still work for this visit */
    }
  }

  function coverSrc(id, cover) {
    if (!cover) return "";
    if (typeof cover === "string") return cover;
    if (state.covers.has(id)) return state.covers.get(id);
    const url = URL.createObjectURL(cover);
    state.covers.set(id, url);
    return url;
  }

  function failText(error) {
    const code = error && (error.message || error.name);
    if (code === "big") return "Файл слишком большой для этого телефона.";
    if (code === "empty") return "В файле не нашлось текста.";
    if (code === "nofile" || code === "se" || code === "restricted") {
      return "Не удалось забрать файл в библиотеку. Откройте страницу книги, сохраните её и выберите «Открыть файл».";
    }
    if (code === "AbortError") return "Сайт не ответил. Проверьте интернет.";
    if (error && error.status === 404) return "Файл не найден.";
    return "Не получилось. Проверьте интернет и попробуйте ещё раз.";
  }

  function translateFail(error) {
    if (error && error.paused) return "";
    if (error && error.hard) return "Движок не принял запрос. Проверьте ключ в разделе «Ещё». Готовое сохранено.";
    if (error && (error.quota || error.message === "quota")) {
      return "Бесплатный запасной перевод на сегодня закончился. Готовое уже на телефоне — продолжите позже.";
    }
    return "Перевод остановился. Готовое сохранено, можно продолжить.";
  }

  function shell() {
    $("app").innerHTML =
      '<header class="top" id="top"><h1>Книги</h1><p class="lede" id="lede">Бесплатные книги на этом телефоне: найти, читать, перевести.</p></header>' +
      '<main id="main"></main>' +
      '<nav class="nav" id="nav">' +
      '<button type="button" data-go="shelf">Полка</button>' +
      '<button type="button" data-go="search">Найти</button>' +
      '<button type="button" data-go="settings">Ещё</button>' +
      "</nav>";
  }

  function paintNav(name) {
    const nav = $("nav");
    const reading = route().name === "read";
    nav.hidden = reading;
    document.body.classList.toggle("in-reader", reading);
    [...nav.querySelectorAll("button")].forEach((button) => {
      const on = button.dataset.go === name;
      button.classList.toggle("on", on);
      button.setAttribute("aria-pressed", String(on));
    });
  }

  async function show() {
    const where = route();
    const top = $("top");
    top.hidden = where.name === "read";
    paintNav(where.name);
    if (where.name === "shelf") await renderShelf();
    else if (where.name === "search") renderSearch();
    else if (where.name === "settings") renderSettings();
    else await renderReader(where.id);
  }

  async function renderShelf() {
    const main = $("main");
    let books = [];
    try {
      books = await Knigi.db.listBooks();
    } catch {
      main.innerHTML = '<p class="error">Этот браузер не сохраняет книги. Откройте страницу в Safari.</p>';
      return;
    }
    const cards = books
      .map((book) => {
        const src = coverSrc(book.id, book.cover);
        const bits = [];
        if (book.author) bits.push(book.author);
        if (book.language) bits.push(Knigi.translate.langName(book.language).toLowerCase());
        if (book.chapterCount) bits.push("глава " + (((book.position && book.position.chapter) || 0) + 1) + " из " + book.chapterCount);
        if (book.translatedCount) bits.push("перевод " + book.translatedCount + " из " + book.chapterCount);
        return (
          '<article class="book">' +
          (src ? '<img class="cover" alt="" src="' + esc(src) + '" onerror="this.hidden=true">' : '<div class="cover cover-empty" aria-hidden="true">' + esc((book.title || "?").slice(0, 1)) + "</div>") +
          '<div class="book-main"><button type="button" class="book-open" data-action="open" data-id="' +
          esc(book.id) +
          '"><span class="book-title">' +
          esc(book.title) +
          '</span><span class="hint">' +
          esc(bits.join(" · ")) +
          "</span></button>" +
          '<div class="book-tools"><span class="hint">' +
          esc(book.sourceLabel || "Файл") +
          '</span><button type="button" class="btn btn-danger" data-action="delete" data-id="' +
          esc(book.id) +
          '">Удалить</button></div></div></article>'
        );
      })
      .join("");
    main.innerHTML =
      '<div class="row"><button type="button" class="btn btn-primary" data-action="pick">Открыть файл</button></div>' +
      '<input id="file-input" type="file" hidden accept=".epub,.pdf,.txt,.text,.fb2,.zip,.docx,.html,.htm,application/epub+zip,application/pdf,text/plain,text/html">' +
      '<p class="hint">EPUB, PDF, TXT, FB2, DOCX и HTML. Файл остаётся на телефоне.</p>' +
      '<p id="file-error" class="error" hidden></p>' +
      (books.length ? '<div class="shelf">' + cards + "</div>" : '<p class="empty">Полка пустая. Найдите бесплатную книгу или откройте свой файл.</p>') +
      '<p class="hint">Значок на экран Домой: Safari → Поделиться → На экран «Домой».</p>';
  }

  function renderSearch() {
    const langs = ['<option value="">Любой</option>']
      .concat(Knigi.translate.LANGS.map((item) => '<option value="' + item[0] + '">' + esc(item[1]) + "</option>"))
      .join("");
    $("main").innerHTML =
      '<form id="search-form">' +
      '<label class="field"><span>Название или автор</span><input id="q" type="search" enterkeyhint="search" value="' +
      esc(state.query) +
      '" placeholder="Например: Остин"></label>' +
      '<label class="field"><span>Язык книги</span><select id="search-lang">' +
      langs +
      "</select></label>" +
      '<div class="seg" role="tablist" aria-label="Источник">' +
      seg("all", "Все") +
      seg("gutenberg", "Gutenberg") +
      seg("standardebooks", "Standard") +
      seg("openlibrary", "Open Library") +
      "</div>" +
      '<button type="submit" class="btn btn-primary" id="search-go">Найти</button>' +
      '<p id="search-note" class="hint"></p>' +
      '<div id="results"></div></form>';
    $("search-lang").value = state.lang;
    paintResults();
  }

  function seg(id, label) {
    const on = state.source === id ? " on" : "";
    return '<button type="button" class="seg-btn' + on + '" data-action="source" data-source="' + id + '" aria-pressed="' + (state.source === id) + '">' + label + "</button>";
  }

  function paintResults() {
    const note = $("search-note");
    const box = $("results");
    if (!note || !box) return;
    const lines = [];
    if (state.searching) lines.push("Ищу…");
    if (state.searchNote) lines.push(state.searchNote);
    if (state.searchError) lines.push(state.searchError);
    note.textContent = lines.join(" ");
    if (!state.results.length) {
      box.innerHTML = state.searching ? "" : state.query ? '<p class="empty">Ничего не нашлось.</p>' : "";
      return;
    }
    box.innerHTML = state.results
      .map((card, index) => {
        const src = card.coverUrl
          ? '<img class="cover" alt="" src="' + esc(card.coverUrl) + '" onerror="this.hidden=true">'
          : '<div class="cover cover-empty" aria-hidden="true">' + esc((card.title || "?").slice(0, 1)) + "</div>";
        const meta = [card.author, card.language ? Knigi.translate.langName(card.language).toLowerCase() : "", (card.formats || []).join(", ")]
          .filter(Boolean)
          .join(" · ");
        return (
          '<article class="book">' +
          src +
          '<div class="book-main"><h2 class="book-title">' +
          esc(card.title) +
          '</h2><p class="hint">' +
          esc(meta) +
          '</p><p class="hint">' +
          esc(card.sourceLabel) +
          (card.pgId ? " · № " + esc(card.pgId) : "") +
          '</p><div class="row"><button type="button" class="btn btn-primary" data-action="download" data-index="' +
          index +
          '">В библиотеку</button><a class="btn" href="' +
          esc(card.pageUrl) +
          '" target="_blank" rel="noopener">На сайте</a></div><p id="err-' +
          index +
          '" class="error" hidden></p></div></article>'
        );
      })
      .join("") +
      (state.next ? '<button type="button" class="btn" data-action="more">Ещё</button>' : "");
  }

  function renderSettings() {
    const settings = state.settings;
    const langs = Knigi.translate.LANGS.map((item) => '<option value="' + item[0] + '">' + esc(item[1]) + "</option>").join("");
    $("main").innerHTML =
      '<section class="card"><h2>Чтение</h2>' +
      '<label class="field"><span>Переводить на</span><select id="set-target">' +
      langs +
      "</select></label>" +
      '<label class="field"><span>Тема</span><select id="set-theme"><option value="auto">Как в системе</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select></label>' +
      '<label class="field"><span>Листание</span><select id="set-paging"><option value="pages">Страницы</option><option value="scroll">Прокрутка</option></select></label>' +
      '<div class="row"><button type="button" class="btn" data-action="font" data-delta="-2">А−</button><button type="button" class="btn" data-action="font" data-delta="2">А+</button></div>' +
      '<p class="hint" id="font-label"></p></section>' +
      '<section class="card"><h2>Перевод</h2>' +
      '<label class="field"><span>Движок</span><select id="set-engine">' +
      Knigi.translate.ENGINES.map((item) => '<option value="' + item[0] + '">' + esc(item[1]) + "</option>").join("") +
      '</select></label>' +
      '<p id="engine-help" class="hint"></p>' +
      '<label class="field" id="key-field"><span>Ключ</span><input id="set-key" type="password" autocomplete="off"></label></section>' +
      '<section class="card"><h2>Откуда книги</h2>' +
      "<p>Только свободные источники: Project Gutenberg, Standard Ebooks и публичные книги Open Library / Internet Archive. Свой файл никуда не отправляется, пока вы сами не нажмёте перевод — тогда уходят короткие куски текста.</p></section>";
    $("set-target").value = settings.target;
    $("set-theme").value = settings.theme;
    $("set-paging").value = settings.paging === "scroll" ? "scroll" : "pages";
    $("set-engine").value = Knigi.translate.engineOf(settings);
    paintEngineFields();
    $("font-label").textContent = "Размер текста: " + settings.fontSize;
  }

  function paintEngineFields() {
    const engine = Knigi.translate.engineOf(state.settings);
    const help = $("engine-help");
    const field = $("key-field");
    const input = $("set-key");
    if (help) help.textContent = Knigi.translate.engineHelp(engine);
    const needsKey = engine === "gemini" || engine === "openrouter";
    if (field) field.hidden = !needsKey;
    if (input && needsKey) input.value = engine === "gemini" ? state.settings.geminiKey || "" : state.settings.openrouterKey || "";
  }

  async function renderReader(id) {
    const token = ++state.renderToken;
    const main = $("main");
    main.innerHTML = '<p class="hint">Открываю…</p>';
    const book = await Knigi.db.getBook(id);
    if (token !== state.renderToken) return;
    if (!book) {
      go("shelf");
      return;
    }
    const chapters = await Knigi.db.chaptersOf(id);
    if (token !== state.renderToken) return;
    const saved = book.position || { chapter: 0, paragraph: 0, ratio: 0 };
    const index = Math.min(saved.chapter || 0, Math.max(0, chapters.length - 1));
    state.reader = {
      book,
      chapters,
      index,
      panel: "",
      anchor: {
        chapter: index,
        paragraph: saved.chapter === index ? saved.paragraph || 0 : 0,
        ratio: saved.chapter === index ? saved.ratio || 0 : 0,
      },
    };
    state.job = await Knigi.db.getJob(id);
    paintReader();
  }

  function themeLabel() {
    if (state.settings.theme === "dark") return "Тема: тёмная";
    if (state.settings.theme === "light") return "Тема: светлая";
    return "Тема: авто";
  }

  function pagingMode() {
    return state.settings && state.settings.paging === "scroll" ? "scroll" : "pages";
  }

  const COVE_KEY = "knigi-cove";

  function readCove() {
    const base = { on: false, bright: 0.18, hue: 0.33, width: 16 };
    try {
      return Object.assign(base, JSON.parse(localStorage.getItem(COVE_KEY) || "null") || {});
    } catch {
      return base;
    }
  }

  function coveMix(hue) {
    const stops = [
      { t: 0, main: [255, 132, 48], soft: [255, 186, 110] },
      { t: 0.33, main: [255, 176, 96], soft: [255, 214, 166] },
      { t: 0.66, main: [255, 236, 220], soft: [255, 246, 236] },
      { t: 1, main: [168, 198, 238], soft: [210, 224, 248] },
    ];
    const value = Math.max(0, Math.min(1, Number(hue) || 0));
    let index = 0;
    while (index < stops.length - 2 && value > stops[index + 1].t) index += 1;
    const from = stops[index];
    const to = stops[index + 1];
    const span = to.t - from.t || 1;
    const t = (value - from.t) / span;
    const mix = (a, b) => a.map((channel, i) => Math.round(channel + (b[i] - channel) * t));
    return { main: mix(from.main, to.main), soft: mix(from.soft, to.soft) };
  }

  function applyCove(cove) {
    const root = document.documentElement;
    const on = !!cove.on;
    root.dataset.coveState = on ? "on" : "off";
    const bright = Math.max(0.08, Math.min(0.4, Number(cove.bright) || 0.18));
    const width = Math.max(4, Math.min(60, Number(cove.width) || 16));
    const color = coveMix(cove.hue);
    root.style.setProperty("--cove-bright", String(bright));
    root.style.setProperty("--cove-width", width + "px");
    root.style.setProperty("--cove-rgb", color.main.join(", "));
    root.style.setProperty("--cove-soft", color.soft.join(", "));
    const inset = on ? Math.max(0, width - 22) : 0;
    root.style.setProperty("--cove-pad-x", inset + "px");
    root.style.setProperty("--cove-pad-y", inset + "px");
    const layer = $("cove");
    if (layer) layer.hidden = !on;
  }

  function ensureCove() {
    if ($("cove")) return;
    const layer = document.createElement("div");
    layer.id = "cove";
    layer.className = "cove";
    layer.hidden = true;
    layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer);
  }

  function setCove(patch, rebuild) {
    const prev = readCove();
    const next = Object.assign({}, prev, patch);
    const prevInset = prev.on ? Math.max(0, Number(prev.width) - 22) : 0;
    const nextInset = next.on ? Math.max(0, Number(next.width) - 22) : 0;
    applyCove(next);
    try {
      localStorage.setItem(COVE_KEY, JSON.stringify(next));
    } catch {
      /* the switch still changes the light for this visit */
    }
    if (rebuild && state.reader && state.reader.panel === "settings") paintSheet();
    if (prevInset !== nextInset && state.reader && $("chapter")) revealPlace(currentPlace(), false);
  }

  let coveToggleAt = 0;
  let coveFromTouch = false;

  function coveSwitchTarget(target) {
    if (!target || !target.closest) return false;
    if (target.id === "cove-on") return true;
    const label = target.closest("label.check");
    return !!(label && label.contains($("cove-on")));
  }

  function toggleCoveSwitch(event) {
    if (!coveSwitchTarget(event.target)) return false;
    event.preventDefault();
    event.stopPropagation();
    const input = $("cove-on");
    if (!input) return true;
    if (event.type !== "touchend" && coveFromTouch) {
      coveFromTouch = false;
      input.checked = !!readCove().on;
      return true;
    }
    if (Date.now() - coveToggleAt < 450) {
      input.checked = !!readCove().on;
      return true;
    }
    if (event.type === "touchend") coveFromTouch = true;
    coveToggleAt = Date.now();
    const nextOn = !readCove().on;
    setCove({ on: nextOn }, false);
    input.checked = nextOn;
    return true;
  }

  function covePreset(name) {
    if (name === "candle") return { on: true, hue: 0.04, bright: 0.16, width: 12 };
    if (name === "moon") return { on: true, hue: 1, bright: 0.18, width: 16 };
    return { on: true, hue: 0.33, bright: 0.18, width: 16 };
  }

  function coveControls() {
    const cove = readCove();
    const on = (name) => {
      const preset = covePreset(name);
      return Math.abs((cove.hue || 0) - preset.hue) < 0.04 ? " on" : "";
    };
    return (
      '<section class="card cove-card"><h2>Ночная подсветка</h2>' +
      '<label class="check"><input id="cove-on" type="checkbox"' +
      (cove.on ? " checked" : "") +
      "> <span>Включить</span></label>" +
      '<label class="field"><span>Яркость</span><input id="cove-bright" type="range" min="0.08" max="0.4" step="0.01" value="' +
      cove.bright +
      '"></label>' +
      '<label class="field"><span>Цвет света</span><input id="cove-hue" type="range" min="0" max="1" step="0.01" value="' +
      cove.hue +
      '"></label>' +
      '<div class="seg">' +
      '<button type="button" class="seg-btn' +
      on("warm") +
      '" data-cove="warm">Тёплый</button>' +
      '<button type="button" class="seg-btn' +
      on("candle") +
      '" data-cove="candle">Свеча</button>' +
      '<button type="button" class="seg-btn' +
      on("moon") +
      '" data-cove="moon">Лунный</button>' +
      "</div>" +
      '<label class="field"><span>Ширина свечения</span><input id="cove-width" type="range" min="4" max="60" step="1" value="' +
      cove.width +
      '"></label></section>'
    );
  }

  function paintReader() {
    const reader = state.reader;
    if (!reader) return;
    const book = reader.book;
    const paging = pagingMode() === "pages";
    $("main").innerHTML =
      '<div class="reader">' +
      '<div id="scroller" class="read-stage' +
      (paging ? " is-pages" : "") +
      '"><div id="spread" class="spread"><article id="chapter"></article></div>' +
      '<button type="button" id="dog-ear" class="dog-ear" data-action="dog-ear" aria-label="Загнуть уголок" aria-pressed="false"><span class="fold" aria-hidden="true"><i></i><b></b></span></button></div>' +
      '<div id="curl" class="curl" hidden><div class="curl-reveal"></div><div id="curl-leaf" class="curl-leaf"><div class="curl-clip"><div id="curl-front" class="curl-front"></div></div><div class="curl-shade"></div></div></div>' +
      '<p id="reader-note" class="reader-toast" hidden></p>' +
      '<div id="chrome" class="read-chrome" hidden>' +
      '<div class="read-bar"><button type="button" class="btn" data-action="back">Полка</button><div class="read-title">' +
      esc(book.title) +
      '</div></div>' +
      '<button type="button" class="chrome-scrim" data-action="toggle-chrome" aria-label="Закрыть меню"></button>' +
      '<div class="read-dock">' +
      '<button type="button" class="btn return-place" id="return-place" data-action="return-place" hidden>К последнему месту</button>' +
      '<div class="dock-row">' +
      '<button type="button" class="btn dock-btn" data-action="toc">Содержание</button>' +
      '<button type="button" class="btn dock-btn" data-action="bookmarks">Закладки</button>' +
      '<button type="button" class="btn dock-btn" data-action="read-settings" aria-label="Вид текста">Аа</button>' +
      '<div class="dock-meta"><span id="page-label"></span><span id="progress-label"></span></div>' +
      "</div></div></div>" +
      '<div id="sheet" class="sheet" hidden><div class="sheet-bar"><h2 id="sheet-title">Содержание</h2><button type="button" class="btn" data-action="close-sheet">Закрыть</button></div><div id="sheet-body" class="sheet-body"></div></div></div>';
    const engineNow = $("engine-now");
    if (engineNow) engineNow.textContent = "Движок: " + Knigi.translate.engineLabel(Knigi.translate.engineOf(state.settings));
    paintChapter(true);
    paintJob();
    const place = reader.anchor || { chapter: reader.index, paragraph: 0, ratio: 0 };
    const showMark = (place.chapter || 0) > 0 || (place.paragraph || 0) > 0 || (place.ratio || 0) > 0.02;
    revealPlace(place, showMark, () => {
      paintReturn();
      paintPageLabel();
    });
  }

  function viewBtn(id, label) {
    const on = state.settings.view === id;
    return '<button type="button" class="seg-btn' + (on ? " on" : "") + '" data-action="view" data-view="' + id + '" aria-pressed="' + on + '">' + label + "</button>";
  }

  function translationOf(chapter) {
    const lang = state.settings.target;
    return chapter.translations && chapter.translations[lang] ? chapter.translations[lang] : null;
  }

  function paintChapter(scrollReset) {
    const reader = state.reader;
    const box = $("chapter");
    if (!reader || !box) return;
    const chapter = reader.chapters[reader.index];
    box.replaceChildren();
    if (!chapter) {
      box.append(Object.assign(document.createElement("p"), { className: "empty", textContent: "В книге нет текста." }));
      return;
    }
    const view = state.settings.view;
    const translated = translationOf(chapter);
    const lang = translated ? state.settings.target : reader.book.language || "";
    box.lang = view === "original" ? reader.book.language || "" : lang || "";
    const title = document.createElement("h2");
    title.textContent = chapter.title || "Глава " + (reader.index + 1);
    box.append(title);
    if (view === "translation" && (!translated || !translated.paragraphs || !translated.paragraphs.length)) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "Эта глава ещё без перевода.";
      box.append(empty);
    } else if (view === "both") {
      const original = chapter.paragraphs || [];
      const other = translated && translated.paragraphs ? translated.paragraphs : [];
      if (!translated) {
        const wait = document.createElement("p");
        wait.className = "hint";
        wait.textContent = "Перевода пока нет.";
        box.append(wait);
      }
      const rows = Math.max(original.length, other.length);
      for (let i = 0; i < rows; i += 1) {
        if (!original[i] && !other[i]) continue;
        const pair = document.createElement("div");
        pair.className = "both";
        pair.dataset.p = String(i);
        pair.append(column("Оригинал", original[i] || ""));
        pair.append(column("Перевод", other[i] || ""));
        box.append(pair);
      }
    } else {
      const list = view === "translation" ? translated.paragraphs : chapter.paragraphs;
      (list || []).forEach((paragraph, index) => {
        const p = document.createElement("p");
        p.dataset.p = String(index);
        p.textContent = paragraph;
        box.append(p);
      });
    }
    if (translated && translated.fallback && view !== "original") {
      const machine = document.createElement("p");
      machine.className = "hint";
      machine.textContent = "Это запасной машинный перевод Google. Главу можно перевести заново другой моделью.";
      box.append(machine);
    }
    if (translated && translated.partial && view !== "original") {
      const note = document.createElement("p");
      note.className = "hint";
      note.textContent = "Глава переведена не до конца.";
      box.append(note);
    }
    if (!scrollReset) {
      /* caller keeps the scroll */
    }
  }

  function column(label, text) {
    const wrap = document.createElement("div");
    const name = document.createElement("div");
    name.className = "col-label";
    name.textContent = label;
    const p = document.createElement("p");
    p.textContent = text || "";
    wrap.append(name, p);
    return wrap;
  }

  function paintJob() {
    const bar = $("jobbar");
    if (!bar) return;
    const job = state.job;
    const reader = state.reader;
    if (!job || !reader || job.bookId !== reader.book.id || job.status === "idle") {
      bar.hidden = true;
      bar.innerHTML = "";
      return;
    }
    bar.hidden = false;
    const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
    const who = job.engineLabel ? " · " + job.engineLabel : "";
    const waiting = job.wait ? " Жду " + job.wait + " с." : "";
    const label =
      job.status === "done"
        ? "Перевод сохранён" + who
        : job.status === "paused"
          ? "Пауза. Фрагмент " + job.done + " из " + job.total + who
          : job.status === "error"
            ? job.error || "Перевод остановился"
            : "Фрагмент " + job.done + " из " + job.total + who + waiting;
    const action =
      job.status === "running"
        ? '<button type="button" class="btn" data-action="pause">Пауза</button>'
        : job.status === "paused" || job.status === "error"
          ? '<button type="button" class="btn btn-primary" data-action="resume">Продолжить</button>'
          : "";
    bar.innerHTML =
      '<p class="status">' +
      esc(label) +
      '</p><div class="track" aria-hidden="true"><div class="fill" style="width:' +
      pct +
      '%"></div></div>' +
      action;
  }

  let toastTimer = 0;

  function readerNote(message) {
    const node = $("reader-note");
    if (!node) return;
    clearTimeout(toastTimer);
    if (!message) {
      node.classList.add("out");
      toastTimer = setTimeout(() => {
        node.hidden = true;
        node.classList.remove("out");
        node.textContent = "";
      }, 280);
      return;
    }
    node.hidden = false;
    node.classList.remove("out");
    node.textContent = message;
    toastTimer = setTimeout(() => readerNote(""), 1500);
  }

  let scrollTimer = 0;
  let markTimer = 0;

  function stageBox() {
    const stage = $("scroller");
    if (!stage) return { width: 1, height: 1, padTop: 0, padBottom: 0 };
    const style = getComputedStyle(stage);
    const padTop = parseFloat(style.paddingTop) || 0;
    const padBottom = parseFloat(style.paddingBottom) || 0;
    return {
      width: Math.max(1, stage.clientWidth),
      height: Math.max(1, stage.clientHeight - padTop - padBottom),
      padTop,
      padBottom,
    };
  }

  function layoutPages() {
    const reader = state.reader;
    const stage = $("scroller");
    const spread = $("spread");
    if (!reader || !stage || !spread) return;
    if (pagingMode() !== "pages") {
      stage.classList.remove("is-pages");
      spread.style.cssText = "";
      reader.pageCount = 1;
      reader.pageIndex = 0;
      reader.pageStride = stage.clientWidth || 1;
      return;
    }
    stage.classList.add("is-pages");
    const box = stageBox();
    spread.style.position = "absolute";
    spread.style.top = box.padTop + "px";
    spread.style.left = "0";
    spread.style.height = box.height + "px";
    spread.style.width = "auto";
    spread.style.columnWidth = box.width + "px";
    spread.style.columnGap = "0px";
    spread.style.columnFill = "auto";
    spread.style.transform = "none";
    spread.style.transition = "none";
    const origin = spread.getBoundingClientRect().left;
    const xs = [];
    spread.querySelectorAll("[data-p], h2").forEach((node) => {
      xs.push(Math.round(node.getBoundingClientRect().left - origin));
    });
    const unique = [...new Set(xs)].filter((value) => value >= 0).sort((a, b) => a - b);
    let stride = box.width;
    if (unique.length > 1) {
      const gaps = [];
      for (let i = 1; i < unique.length; i += 1) gaps.push(unique[i] - unique[i - 1]);
      gaps.sort((a, b) => a - b);
      const mid = gaps[Math.floor(gaps.length / 2)];
      if (mid > box.width * 0.75 && mid < box.width * 1.25) stride = mid;
    }
    reader.pageStride = stride;
    reader.pageCount = Math.max(1, Math.round(spread.scrollWidth / stride));
    if (reader.pageIndex == null || reader.pageIndex < 0) reader.pageIndex = 0;
    if (reader.pageIndex > reader.pageCount - 1) reader.pageIndex = reader.pageCount - 1;
    indexPages();
  }

  function indexPages() {
    const reader = state.reader;
    const spread = $("spread");
    if (!reader || !spread) return;
    const stride = reader.pageStride || 1;
    const origin = spread.getBoundingClientRect().left;
    const map = [];
    document.querySelectorAll("#chapter [data-p]").forEach((node) => {
      const x = node.getBoundingClientRect().left - origin;
      const page = Math.max(0, Math.min((reader.pageCount || 1) - 1, Math.floor(x / stride + 0.02)));
      if (!map[page]) map[page] = [];
      map[page].push(Number(node.dataset.p) || 0);
    });
    reader.pageMap = map;
  }

  function applyPage(animate) {
    const reader = state.reader;
    const spread = $("spread");
    if (!reader || !spread || pagingMode() !== "pages") return;
    const stride = reader.pageStride || stageBox().width;
    spread.style.transition = animate ? "transform 0.28s ease" : "none";
    spread.style.transform = "translateX(" + -((reader.pageIndex || 0) * stride) + "px)";
  }

  function pageOfNode(node) {
    const reader = state.reader;
    const spread = $("spread");
    if (!node || !reader || !spread) return 0;
    const stride = reader.pageStride || stageBox().width;
    const x = node.getBoundingClientRect().left - spread.getBoundingClientRect().left;
    const page = Math.floor(x / stride + 0.02);
    return Math.max(0, Math.min((reader.pageCount || 1) - 1, page));
  }

  function pageOfParagraph(index) {
    const map = state.reader && state.reader.pageMap;
    if (map) {
      for (let page = 0; page < map.length; page += 1) {
        if ((map[page] || []).indexOf(index) >= 0) return page;
      }
    }
    const node = document.querySelector('#chapter [data-p="' + index + '"]');
    return node ? pageOfNode(node) : 0;
  }

  function firstParagraphOnPage(page) {
    const map = state.reader && state.reader.pageMap;
    if (map && map[page] && map[page].length) return map[page][0];
    return 0;
  }

  function paragraphOnCurrentPage(index) {
    if (pagingMode() !== "pages" || !state.reader) return false;
    return pageOfParagraph(index || 0) === (state.reader.pageIndex || 0);
  }

  function paintPageLabel() {
    const reader = state.reader;
    if (!reader) return;
    const label = $("page-label");
    const progress = $("progress-label");
    const here = currentPlace();
    if (label) {
      if (pagingMode() === "pages") {
        label.hidden = false;
        label.textContent = "Страница " + ((reader.pageIndex || 0) + 1) + " из " + (reader.pageCount || 1);
      } else {
        label.hidden = true;
        label.textContent = "";
      }
    }
    if (progress) progress.textContent = "Прочитано " + progressPercent(reader.chapters, here.chapter, here.paragraph) + "%";
  }

  function hideChrome() {
    const chrome = $("chrome");
    if (chrome) chrome.hidden = true;
  }

  function toggleChrome() {
    const chrome = $("chrome");
    if (!chrome) return;
    chrome.hidden = !chrome.hidden;
    if (!chrome.hidden) {
      paintPageLabel();
      paintReturn();
    }
  }

  function currentPlace() {
    const reader = state.reader;
    const scroller = $("scroller");
    if (!reader || !scroller) return { chapter: 0, paragraph: 0, ratio: 0 };
    if (pagingMode() === "pages" && reader.pageCount) {
      const paragraph = firstParagraphOnPage(reader.pageIndex || 0);
      const ratio = reader.pageCount > 1 ? (reader.pageIndex || 0) / (reader.pageCount - 1) : 0;
      return { chapter: reader.index, paragraph, ratio };
    }
    const height = scroller.scrollHeight - scroller.clientHeight;
    const ratio = height > 0 ? scroller.scrollTop / height : 0;
    const nodes = [...scroller.querySelectorAll("[data-p]")];
    const edge = scroller.getBoundingClientRect().top + 16;
    let paragraph = 0;
    for (const node of nodes) {
      if (node.getBoundingClientRect().bottom > edge + 8) {
        paragraph = Number(node.dataset.p) || 0;
        break;
      }
    }
    return { chapter: reader.index, paragraph, ratio };
  }

  function isAhead(here, anchor) {
    if (!anchor) return true;
    if ((here.chapter || 0) !== (anchor.chapter || 0)) return (here.chapter || 0) > (anchor.chapter || 0);
    if ((here.paragraph || 0) !== (anchor.paragraph || 0)) return (here.paragraph || 0) > (anchor.paragraph || 0);
    return (here.ratio || 0) > (anchor.ratio || 0) + 0.02;
  }

  function sameParagraph(here, anchor) {
    return !!here && !!anchor && (here.chapter || 0) === (anchor.chapter || 0) && (here.paragraph || 0) === (anchor.paragraph || 0);
  }

  function leftThePlace(here, anchor) {
    if (!anchor || !here) return false;
    if ((here.chapter || 0) !== (anchor.chapter || 0)) return (here.chapter || 0) < (anchor.chapter || 0);
    if (pagingMode() === "pages") {
      if ((here.paragraph || 0) >= (anchor.paragraph || 0)) return false;
      return !paragraphOnCurrentPage(anchor.paragraph || 0);
    }
    if ((here.paragraph || 0) !== (anchor.paragraph || 0)) return (here.paragraph || 0) < (anchor.paragraph || 0);
    return (anchor.ratio || 0) - (here.ratio || 0) > 0.06;
  }

  function progressPercent(chapters, chapterIndex, paragraph) {
    let total = 0;
    let done = 0;
    chapters.forEach((chapter, index) => {
      const count = Math.max(1, (chapter.paragraphs || []).length);
      total += count;
      if (index < chapterIndex) done += count;
      else if (index === chapterIndex) done += Math.min(paragraph || 0, count);
    });
    if (!total) return 0;
    return Math.min(100, Math.max(0, Math.round((done / total) * 100)));
  }

  function clearStopMark() {
    clearTimeout(markTimer);
    const mark = $("stop-mark");
    if (mark) mark.remove();
    document.querySelectorAll(".stop-paragraph").forEach((node) => node.classList.remove("stop-paragraph"));
  }

  function insertStopMark(node) {
    clearStopMark();
    const mark = document.createElement("span");
    mark.id = "stop-mark";
    mark.className = "stop-mark";
    mark.textContent = "Вы остановились здесь";
    node.prepend(mark);
    node.classList.add("stop-paragraph");
    markTimer = setTimeout(() => {
      mark.classList.add("out");
      node.classList.remove("stop-paragraph");
      setTimeout(() => {
        if (mark.parentNode) mark.remove();
      }, 700);
    }, 5200);
  }

  function revealPlace(place, showMark, done) {
    const scroller = $("scroller");
    if (!scroller || !place) return;
    const index = place.paragraph || 0;
    const node = scroller.querySelector('[data-p="' + index + '"]');
    if (showMark && node) insertStopMark(node);
    if (pagingMode() === "pages") {
      requestAnimationFrame(() => {
        layoutPages();
        state.reader.pageIndex = pageOfParagraph(index);
        applyPage(false);
        paintPageLabel();
        paintDogEar();
        if (done) done();
        else paintReturn();
      });
      return;
    }
    const align = () => {
      const target = node;
      if (!target) {
        const height = scroller.scrollHeight - scroller.clientHeight;
        if (place.ratio && height > 0) scroller.scrollTop = place.ratio * height;
      } else {
        const delta = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        scroller.scrollTop += delta - 6;
      }
      paintDogEar();
      if (done) done();
      else paintReturn();
    };
    requestAnimationFrame(() => requestAnimationFrame(align));
  }

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function turnTarget(dir) {
    const reader = state.reader;
    if (!reader) return null;
    const next = (reader.pageIndex || 0) + dir;
    if (next >= 0 && next < (reader.pageCount || 1)) return { type: "page", index: next };
    if (dir > 0 && reader.index < reader.chapters.length - 1) return { type: "chapter", index: reader.index + 1 };
    if (dir < 0 && reader.index > 0) return { type: "chapter", index: reader.index - 1 };
    return null;
  }

  function fillPageFace(container, pageIndex) {
    container.replaceChildren();
    const article = document.createElement("article");
    article.className = "curl-article";
    if (pageIndex === 0) {
      const title = document.querySelector("#chapter h2");
      if (title) article.appendChild(title.cloneNode(true));
    }
    const indexes = (state.reader.pageMap && state.reader.pageMap[pageIndex]) || [];
    indexes.forEach((index) => {
      const node = document.querySelector('#chapter [data-p="' + index + '"]');
      if (!node) return;
      const copy = node.cloneNode(true);
      copy.querySelectorAll("button, .stop-mark").forEach((child) => child.remove());
      copy.classList.remove("stop-paragraph");
      article.appendChild(copy);
    });
    container.appendChild(article);
  }

  function startCurl(dir) {
    const reader = state.reader;
    const curl = $("curl");
    const front = $("curl-front");
    const leaf = $("curl-leaf");
    const target = turnTarget(dir);
    if (!reader || !curl || !front || !leaf || !target || reader.curl) return false;
    const from = reader.pageIndex || 0;
    fillPageFace(front, from);
    reader.curl = { dir, from, edge: target.type === "chapter", progress: 0, done: false };
    if (target.type === "page") {
      reader.pageIndex = target.index;
      applyPage(false);
    }
    curl.hidden = false;
    curl.classList.toggle("back", dir < 0);
    leaf.style.transition = "none";
    leaf.style.transform = "rotateY(0deg)";
    const ear = $("dog-ear");
    if (ear) ear.style.visibility = "hidden";
    return true;
  }

  function setCurlProgress(progress, animate) {
    const reader = state.reader;
    const leaf = $("curl-leaf");
    const curl = $("curl");
    if (!reader || !reader.curl || !leaf || !curl) return;
    const amount = Math.max(0, Math.min(1, progress));
    reader.curl.progress = amount;
    const sign = reader.curl.dir < 0 ? 1 : -1;
    leaf.style.transition = animate && !reducedMotion() ? "transform 0.36s ease" : "none";
    leaf.style.transform = "rotateY(" + sign * amount * 178 + "deg)";
    curl.style.setProperty("--shade", String(0.12 + amount * 0.5));
  }

  function finishCurl(commit) {
    const reader = state.reader;
    const info = reader && reader.curl;
    if (!info || info.done) return;
    info.done = true;
    const leaf = $("curl-leaf");
    const apply = () => {
      if (!reader.curl || reader.curl !== info) return;
      reader.curl = null;
      const curl = $("curl");
      if (curl) curl.hidden = true;
      const front = $("curl-front");
      if (front) front.replaceChildren();
      const ear = $("dog-ear");
      if (ear) ear.style.visibility = "";
      if (!commit) {
        reader.pageIndex = info.from;
        applyPage(false);
        paintDogEar();
        paintPageLabel();
        return;
      }
      if (info.edge) {
        if (info.dir > 0) {
          reader.index += 1;
          reader.pageIndex = 0;
          paintChapter(true);
          requestAnimationFrame(() => {
            layoutPages();
            reader.pageIndex = 0;
            applyPage(false);
            paintPageLabel();
            paintDogEar();
            remember(false).catch(() => {});
          });
        } else {
          reader.index -= 1;
          paintChapter(true);
          requestAnimationFrame(() => {
            layoutPages();
            reader.pageIndex = Math.max(0, (reader.pageCount || 1) - 1);
            applyPage(false);
            paintPageLabel();
            paintDogEar();
            paintReturn();
          });
        }
        return;
      }
      paintPageLabel();
      paintDogEar();
      remember(false).catch(() => {});
    };
    if (!leaf || reducedMotion()) {
      apply();
      return;
    }
    const sign = info.dir < 0 ? 1 : -1;
    leaf.style.transition = "transform 0.36s ease";
    const onEnd = (event) => {
      if (event.propertyName !== "transform") return;
      leaf.removeEventListener("transitionend", onEnd);
      apply();
    };
    leaf.addEventListener("transitionend", onEnd);
    requestAnimationFrame(() => {
      leaf.style.transform = "rotateY(" + sign * (commit ? 178 : 0) + "deg)";
    });
    setTimeout(apply, 480);
  }

  function turnPage(delta) {
    const reader = state.reader;
    if (!reader || pagingMode() !== "pages" || reader.curl) return;
    hideChrome();
    if (!turnTarget(delta)) return;
    if (reducedMotion() || !startCurl(delta)) {
      commitTurn(delta);
      return;
    }
    requestAnimationFrame(() => finishCurl(true));
  }

  function commitTurn(delta) {
    const reader = state.reader;
    if (!reader) return;
    const next = (reader.pageIndex || 0) + delta;
    if (next >= 0 && next < (reader.pageCount || 1)) {
      reader.pageIndex = next;
      applyPage(false);
      paintPageLabel();
      paintDogEar();
      remember(false).catch(() => {});
      return;
    }
    if (delta > 0 && reader.index < reader.chapters.length - 1) {
      reader.index += 1;
      reader.pageIndex = 0;
      paintChapter(true);
      requestAnimationFrame(() => {
        layoutPages();
        reader.pageIndex = 0;
        applyPage(false);
        paintPageLabel();
        paintDogEar();
        remember(false).catch(() => {});
      });
      return;
    }
    if (delta < 0 && reader.index > 0) {
      reader.index -= 1;
      paintChapter(true);
      requestAnimationFrame(() => {
        layoutPages();
        reader.pageIndex = Math.max(0, (reader.pageCount || 1) - 1);
        applyPage(false);
        paintPageLabel();
        paintDogEar();
        paintReturn();
      });
    }
  }

  function pointInDogEar(clientX, clientY) {
    const ear = $("dog-ear");
    if (!ear || ear.hidden) return false;
    const rect = ear.getBoundingClientRect();
    return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  }

  function paintDogEar() {
    const button = $("dog-ear");
    const reader = state.reader;
    markInlineDogEars();
    if (!button || !reader) return;
    if (pagingMode() !== "pages") {
      button.hidden = true;
      button.classList.remove("on");
      return;
    }
    button.hidden = false;
    const paragraph = firstParagraphOnPage(reader.pageIndex || 0);
    const folded = (reader.book.bookmarks || []).some((item) => item.chapter === reader.index && item.paragraph === paragraph);
    button.classList.toggle("on", folded);
    button.setAttribute("aria-pressed", folded ? "true" : "false");
    button.setAttribute("aria-label", folded ? "Разогнуть уголок" : "Загнуть уголок");
  }

  function markInlineDogEars() {
    document.querySelectorAll("#chapter .inline-dogear").forEach((node) => node.remove());
    document.querySelectorAll("#chapter [data-p]").forEach((node) => node.classList.remove("has-dogear"));
    const reader = state.reader;
    if (!reader || pagingMode() === "pages") return;
    (reader.book.bookmarks || []).forEach((item) => {
      if (item.chapter !== reader.index) return;
      const node = document.querySelector('#chapter [data-p="' + item.paragraph + '"]');
      if (!node) return;
      node.classList.add("has-dogear");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "inline-dogear";
      button.dataset.action = "dog-ear-off";
      button.dataset.id = item.id;
      button.setAttribute("aria-label", "Разогнуть уголок");
      node.append(button);
    });
  }

  async function toggleDogEar() {
    const reader = state.reader;
    if (!reader || pagingMode() !== "pages") return;
    const paragraph = firstParagraphOnPage(reader.pageIndex || 0);
    const existing = (reader.book.bookmarks || []).find((item) => item.chapter === reader.index && item.paragraph === paragraph);
    if (existing) {
      await deleteBookmark(existing.id);
      return;
    }
    await addBookmark(true);
  }

  let gesture = null;

  function onPointerDown(event) {
    if (!$("scroller") || !event.target.closest("#scroller")) return;
    if (event.target.closest("a, button, input, select, label")) return;
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
    if (event.currentTarget.setPointerCapture) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* the gesture still ends on pointerup */
      }
    }
  }

  function onPointerMove(event) {
    if (!gesture || gesture.id !== event.pointerId || pagingMode() !== "pages") return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (gesture.curling && state.reader && state.reader.curl) {
      event.preventDefault();
      const width = stageBox().width;
      const raw = state.reader.curl.dir === 1 ? -dx / width : dx / width;
      setCurlProgress(raw, false);
      return;
    }
    if (Math.abs(dx) < 14 || Math.abs(dx) < Math.abs(dy)) return;
    const dir = dx < 0 ? 1 : -1;
    if (!turnTarget(dir) || pointInDogEar(gesture.x, gesture.y)) return;
    event.preventDefault();
    hideChrome();
    if (reducedMotion()) {
      gesture.flick = dir;
      return;
    }
    if (startCurl(dir)) {
      gesture.curling = true;
      const width = stageBox().width;
      const raw = dir === 1 ? -dx / width : dx / width;
      setCurlProgress(raw, false);
    }
  }

  function onPointerUp(event) {
    if (!gesture || gesture.id !== event.pointerId) return;
    const start = gesture;
    gesture = null;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const stage = $("scroller");
    if (!stage) return;
    if (start.curling && state.reader && state.reader.curl) {
      finishCurl((state.reader.curl.progress || 0) > 0.32);
      return;
    }
    if (start.flick) {
      commitTurn(start.flick);
      return;
    }
    const rect = stage.getBoundingClientRect();
    const x = event.clientX - rect.left;
    if (pointInDogEar(event.clientX, event.clientY)) return;
    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) return;
    if (pagingMode() === "pages") {
      const ratio = rect.width ? x / rect.width : 0.5;
      if (ratio < 0.3) turnPage(-1);
      else if (ratio > 0.7) turnPage(1);
      else toggleChrome();
      return;
    }
    const ratio = rect.width ? x / rect.width : 0.5;
    if (ratio > 0.3 && ratio < 0.7) toggleChrome();
  }

  function paintReturn() {
    const button = $("return-place");
    const reader = state.reader;
    if (!button || !reader) return;
    button.hidden = !reader.anchor || !leftThePlace(currentPlace(), reader.anchor);
  }

  async function remember(adoptHere) {
    const reader = state.reader;
    if (!reader || !$("scroller")) return;
    const here = currentPlace();
    if (!reader.anchor) reader.anchor = Object.assign({ chapter: reader.index, paragraph: 0, ratio: 0 }, reader.book.position || {});
    const movingOn = isAhead(here, reader.anchor) || (sameParagraph(here, reader.anchor) && (here.ratio || 0) + 0.01 >= (reader.anchor.ratio || 0));
    if (adoptHere || movingOn) {
      reader.anchor = here;
      reader.book.position = here;
      reader.book.lastReadAt = Date.now();
      try {
        await Knigi.db.putBook(reader.book);
      } catch {
        /* the next pause will try again */
      }
    }
    paintReturn();
  }

  function flushReading() {
    clearTimeout(scrollTimer);
    remember(false).catch(() => {});
  }

  function onScroll() {
    clearTimeout(scrollTimer);
    paintReturn();
    scrollTimer = setTimeout(() => {
      remember(false).catch(() => {});
    }, 350);
  }

  function snippetOf(chapter, paragraph) {
    const text = String(((chapter && chapter.paragraphs) || [])[paragraph] || "").replace(/\s+/g, " ").trim();
    if (!text) return "Без текста";
    return text.length > 90 ? text.slice(0, 87) + "…" : text;
  }

  function paintSheet() {
    const sheet = $("sheet");
    const reader = state.reader;
    if (!sheet || !reader) return;
    if (!reader.panel) {
      sheet.hidden = true;
      return;
    }
    sheet.hidden = false;
    const title = $("sheet-title");
    const body = $("sheet-body");
    if (reader.panel === "settings") {
      if (title) title.textContent = "Вид";
      const settings = state.settings;
      body.innerHTML =
        coveControls() +
        '<div class="row"><button type="button" class="btn" data-action="font" data-delta="-2" aria-label="Мельче">А−</button><button type="button" class="btn" data-action="font" data-delta="2" aria-label="Крупнее">А+</button></div>' +
        '<p class="hint" id="font-label">Размер текста: ' +
        (settings.fontSize || 20) +
        "</p>" +
        '<label class="field"><span>Тема</span><select id="set-theme"><option value="auto">Как в системе</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select></label>' +
        '<div class="seg">' +
        viewBtn("original", "Оригинал") +
        viewBtn("translation", "Перевод") +
        viewBtn("both", "Оба") +
        "</div>" +
        '<label class="field"><span>Движок</span><select id="set-engine">' +
        Knigi.translate.ENGINES.map((item) => '<option value="' + item[0] + '">' + esc(item[1]) + "</option>").join("") +
        '</select></label><p id="engine-help" class="hint"></p><p class="hint" id="engine-now"></p>' +
        '<div class="row"><button type="button" class="btn" data-action="bookmark">Закладка</button><button type="button" class="btn btn-primary" data-action="tr-chapter">Перевести главу</button></div>' +
        '<div class="row"><button type="button" class="btn" data-action="re-chapter">Заново</button></div>' +
        '<div class="row"><button type="button" class="btn" data-action="tr-book">Всю книгу</button></div>' +
        '<div class="row"><button type="button" class="btn" data-action="export-txt">Скачать TXT</button><button type="button" class="btn" data-action="export-epub">Скачать EPUB</button></div>' +
        (reader.book.pageUrl ? '<p class="hint"><a href="' + esc(reader.book.pageUrl) + '" target="_blank" rel="noopener">Страница источника</a></p>' : "") +
        '<div id="jobbar"></div>';
      $("set-theme").value = settings.theme || "auto";
      $("set-engine").value = Knigi.translate.engineOf(settings);
      paintEngineFields();
      const engineNow = $("engine-now");
      if (engineNow) engineNow.textContent = "Движок: " + Knigi.translate.engineLabel(Knigi.translate.engineOf(settings));
      paintJob();
      return;
    }
    if (reader.panel === "toc") {
      if (title) title.textContent = "Содержание";
      const here = currentPlace();
      const pct = progressPercent(reader.chapters, here.chapter, here.paragraph);
      const rows = reader.chapters
        .map((chapter, index) => {
          const on = index === reader.index ? " on" : "";
          return (
            '<button type="button" class="sheet-row' +
            on +
            '" data-action="toc-go" data-index="' +
            index +
            '"><span>' +
            esc(chapter.title || "Глава " + (index + 1)) +
            "</span>" +
            (index === reader.index ? '<span class="sheet-now">сейчас</span>' : "") +
            "</button>"
          );
        })
        .join("");
      body.innerHTML =
        '<p class="progress-line">Прочитано ' +
        pct +
        '%</p><div class="track sheet-track" aria-hidden="true"><div class="fill" style="width:' +
        pct +
        '%"></div></div>' +
        rows;
      return;
    }
    if (title) title.textContent = "Закладки";
    const items = Array.isArray(reader.book.bookmarks) ? reader.book.bookmarks : [];
    if (!items.length) {
      body.innerHTML = '<p class="empty">Закладок пока нет. Нажмите «Закладка» или загните уголок страницы.</p>';
      return;
    }
    body.innerHTML = items
      .map(
        (item) =>
          '<article class="sheet-card"><button type="button" class="sheet-row" data-action="bookmark-go" data-id="' +
          esc(item.id) +
          '"><span class="sheet-chapter">' +
          esc(item.chapterTitle || "Глава") +
          '</span><span class="hint">' +
          esc(item.snippet || "") +
          '</span></button><button type="button" class="btn btn-danger" data-action="bookmark-del" data-id="' +
          esc(item.id) +
          '">Удалить</button></article>'
      )
      .join("");
  }

  function openSheet(panel) {
    if (!state.reader) return;
    hideChrome();
    state.reader.panel = panel;
    paintSheet();
  }

  function closeSheet() {
    if (!state.reader) return;
    state.reader.panel = "";
    paintSheet();
  }

  function jumpInBook(place, showMark) {
    const reader = state.reader;
    if (!reader || !place) return;
    closeSheet();
    const next = Math.min(Math.max(0, place.chapter || 0), Math.max(0, reader.chapters.length - 1));
    if (reader.index !== next) {
      reader.index = next;
      paintChapter(true);
      const select = $("chapter-select");
      if (select) select.value = String(next);
    }
    revealPlace({ chapter: next, paragraph: place.paragraph || 0, ratio: place.ratio || 0 }, showMark);
    setTimeout(paintReturn, 80);
  }

  async function addBookmark(silent) {
    const reader = state.reader;
    if (!reader) return;
    const here = currentPlace();
    const chapter = reader.chapters[here.chapter] || {};
    const bookmarks = Array.isArray(reader.book.bookmarks) ? reader.book.bookmarks.slice() : [];
    if (bookmarks.some((item) => item.chapter === here.chapter && item.paragraph === here.paragraph)) {
      readerNote("Такая закладка уже есть.");
      return;
    }
    bookmarks.unshift({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      chapter: here.chapter,
      paragraph: here.paragraph,
      chapterTitle: chapter.title || "Глава " + (here.chapter + 1),
      snippet: snippetOf(chapter, here.paragraph),
      createdAt: Date.now(),
    });
    reader.book.bookmarks = bookmarks;
    try {
      await Knigi.db.putBook(reader.book);
      if (!silent) readerNote("Закладка сохранена.");
    } catch {
      readerNote("Не удалось сохранить закладку.");
    }
    paintDogEar();
    if (reader.panel === "bookmarks") paintSheet();
  }

  async function deleteBookmark(id) {
    const reader = state.reader;
    if (!reader) return;
    reader.book.bookmarks = (reader.book.bookmarks || []).filter((item) => item.id !== id);
    try {
      await Knigi.db.putBook(reader.book);
    } catch {
      readerNote("Не удалось удалить закладку.");
    }
    paintDogEar();
    paintSheet();
  }

  async function openLocal(file) {
    const errorNode = $("file-error");
    if (errorNode) {
      errorNode.hidden = true;
      errorNode.textContent = "";
    }
    try {
      const buffer = await file.arrayBuffer();
      const slice = buffer.byteLength > 200000 ? buffer.slice(0, 200000) : buffer;
      const digest = await crypto.subtle.digest("SHA-256", slice);
      const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 16);
      const id = "file-" + hex + "-" + buffer.byteLength;
      const existing = await Knigi.db.getBook(id);
      if (existing) {
        go("read", id);
        return;
      }
      const extracted = await Knigi.extract.extractFile(new File([buffer], file.name || "book", { type: file.type || "" }));
      await storeBook(
        {
          id,
          source: "file",
          sourceLabel: "Файл",
          title: extracted.title,
          author: extracted.author,
          language: Knigi.translate.normalizeLang(extracted.language),
          pageUrl: "",
          coverUrl: "",
        },
        extracted
      );
    } catch (error) {
      if (errorNode) {
        errorNode.hidden = false;
        errorNode.textContent = error && error.message === "empty" ? "В файле не нашлось текста." : "Не получилось прочитать файл. Подойдут EPUB, PDF, TXT, FB2, DOCX и HTML.";
      }
    }
  }

  async function storeBook(card, extracted) {
    const existing = await Knigi.db.getBook(card.id);
    if (existing) {
      go("read", card.id);
      return;
    }
    const language = Knigi.translate.normalizeLang(extracted.language) || card.language || "";
    const book = {
      id: card.id,
      title: extracted.title || card.title || "Книга",
      author: extracted.author || card.author || "",
      language,
      source: card.source,
      sourceLabel: card.sourceLabel || "",
      pageUrl: card.pageUrl || "",
      cover: extracted.coverBlob || card.coverUrl || "",
      format: extracted.format || (card.formats && card.formats[0]) || "",
      note: extracted.note || "",
      addedAt: Date.now(),
      position: { chapter: 0, ratio: 0 },
      chapterCount: extracted.chapters.length,
      translatedCount: 0,
      translatedLang: "",
    };
    await Knigi.db.putBook(book);
    await Knigi.db.putChapters(card.id, extracted.chapters);
    go("read", card.id);
  }

  async function onDownload(index) {
    const card = state.results[index];
    if (!card) return;
    const button = document.querySelector('[data-action="download"][data-index="' + index + '"]');
    const err = $("err-" + index);
    if (button) {
      button.disabled = true;
      button.textContent = "Скачиваю…";
    }
    if (err) err.hidden = true;
    try {
      const existing = await Knigi.db.getBook(card.id);
      if (existing) {
        go("read", card.id);
        return;
      }
      const extracted = await Knigi.catalog.download(card, (message) => {
        if (button) button.textContent = message;
      });
      await storeBook(card, extracted);
    } catch (error) {
      if (button) {
        button.disabled = false;
        button.textContent = "В библиотеку";
      }
      if (err) {
        err.hidden = false;
        err.textContent = failText(error);
      }
    }
  }

  function packTranslation(chapter, lang, chunkParts, max) {
    const chunks = Knigi.translate.chunkParagraphs(chapter.paragraphs || [], max);
    const ready = chunks.map((_, index) => chunkParts[index]).filter(Boolean);
    const partial = ready.length !== chunks.length;
    let aligned = !partial;
    const flat = [];
    chunks.forEach((chunk, index) => {
      const parts = chunkParts[index];
      if (!parts) {
        aligned = false;
        return;
      }
      if (parts.length !== chunk.length) aligned = false;
      flat.push(...parts);
    });
    if (flat.length !== (chapter.paragraphs || []).length) aligned = false;
    return {
      paragraphs: aligned ? flat : ready.map((parts) => parts.join("\n\n")),
      aligned,
      partial,
    };
  }

  function mergeGlossary(book, lang, names) {
    if (!names || !Object.keys(names).length) return;
    book.glossaries = book.glossaries || {};
    const current = Object.assign({}, book.glossaries[lang] || {});
    Object.keys(names).forEach((key) => {
      if (!current[key] && names[key]) current[key] = names[key];
    });
    book.glossaries[lang] = current;
  }

  async function saveTranslation(chapter, lang, chunkParts, book, max, meta) {
    chapter.translations = chapter.translations || {};
    const packed = packTranslation(chapter, lang, chunkParts, max);
    packed.engine = meta && meta.engine;
    packed.engineLabel = meta && meta.engineLabel;
    packed.fallback = Boolean(meta && meta.fallback);
    chapter.translations[lang] = packed;
    await Knigi.db.putChapter(chapter);
    const chapters = state.reader && state.reader.book.id === book.id ? state.reader.chapters : await Knigi.db.chaptersOf(book.id);
    const count = chapters.filter((item) => {
      const itemTranslation = item.translations && item.translations[lang];
      return itemTranslation && itemTranslation.paragraphs && itemTranslation.paragraphs.length && !itemTranslation.partial;
    }).length;
    book.translatedCount = count;
    book.translatedLang = lang;
    await Knigi.db.putBook(book);
  }

  function refreshReader(bookId, chapter) {
    const where = route();
    if (where.name === "read" && state.reader && state.reader.book.id === bookId) {
      if (chapter) {
        const found = state.reader.chapters.findIndex((item) => item.index === chapter.index);
        if (found >= 0) state.reader.chapters[found] = chapter;
      }
      state.reader.book.translatedCount = state.reader.book.translatedCount;
      const scroller = $("scroller");
      const top = scroller ? scroller.scrollTop : 0;
      const keep = currentPlace();
      paintChapter(false);
      paintJob();
      if (pagingMode() === "pages") revealPlace(keep, false);
      else if (scroller) scroller.scrollTop = top;
      const themeButton = document.querySelector('[data-action="cycle-theme"]');
      if (themeButton) themeButton.textContent = themeLabel();
    }
  }

  async function runJob(bookId, mode, onlyIndex, redo) {
    if (state.running) {
      readerNote("Сначала поставьте текущий перевод на паузу.");
      return;
    }
    const picked = Knigi.translate.engineOf(state.settings);
    if (picked === "gemini" && !state.settings.geminiKey) {
      readerNote("Для Gemini вставьте бесплатный ключ в разделе «Ещё».");
      return;
    }
    if (picked === "openrouter" && !state.settings.openrouterKey) {
      readerNote("Для OpenRouter вставьте бесплатный ключ в разделе «Ещё».");
      return;
    }
    state.running = true;
    state.pause = false;
    const settings = state.settings;
    const lang = settings.target;
    const book = (state.reader && state.reader.book.id === bookId && state.reader.book) || (await Knigi.db.getBook(bookId));
    const chapters = state.reader && state.reader.book.id === bookId ? state.reader.chapters : await Knigi.db.chaptersOf(bookId);
    const max = Knigi.translate.chunkLimit(settings);
    const from = mode === "chapter" ? onlyIndex : 0;
    const to = mode === "chapter" ? onlyIndex : chapters.length - 1;
    if (redo && mode === "chapter") {
      await Knigi.db.deleteChapterChunks(bookId, lang, onlyIndex);
      const chapter = chapters[onlyIndex];
      if (chapter && chapter.translations) {
        delete chapter.translations[lang];
        await Knigi.db.putChapter(chapter);
      }
    }
    const plan = [];
    for (let index = from; index <= to; index += 1) {
      const chunks = Knigi.translate.chunkParagraphs(chapters[index].paragraphs || [], max);
      chunks.forEach((parts, chunk) => plan.push({ index, chunk, parts, totalChunks: chunks.length }));
    }
    const job = {
      bookId,
      lang,
      status: "running",
      done: 0,
      total: Math.max(1, plan.length),
      mode,
      chapterIndex: from,
      error: "",
      engine: picked,
      engineLabel: Knigi.translate.engineLabel(picked),
      wait: 0,
    };
    state.job = job;
    await Knigi.db.putJob(job);
    paintJob();
    let source = book.language || "auto";
    const acc = {};
    let context = "";
    const meta = { engine: picked, engineLabel: job.engineLabel, fallback: false };
    try {
      if (!book.language) {
        const sample = chapters.slice(0, 2).flatMap((chapter) => chapter.paragraphs || []).join("\n").slice(0, 700);
        const detected = await Knigi.translate.detectLanguage(sample);
        if (detected) {
          book.language = detected;
          source = detected;
          await Knigi.db.putBook(book);
        }
      }
      for (const step of plan) {
        if (state.pause) {
          job.status = "paused";
          break;
        }
        job.chapterIndex = step.index;
        job.wait = 0;
        const key = bookId + "|" + lang + "|" + picked + "|" + step.index + "|" + step.chunk;
        const hash = await Knigi.translate.sha(step.parts.join("\n\n"));
        const cached = redo ? null : await Knigi.db.getChunk(key);
        let parts;
        if (cached && cached.hash === hash && Array.isArray(cached.paragraphs) && cached.paragraphs.length && !(cached.fallback && picked !== "google")) {
          parts = cached.paragraphs;
          if (cached.fallback) meta.fallback = true;
        } else {
          const glossary = (book.glossaries && book.glossaries[lang]) || {};
          const result = await Knigi.translate.translateText(step.parts.join("\n\n"), source, lang, settings, {
            context,
            glossary,
            paused: () => state.pause,
            onWait: (seconds) => {
              job.wait = seconds;
              state.job = job;
              paintJob();
            },
          });
          if (result.detected && !book.language) {
            book.language = result.detected;
            source = result.detected;
          }
          mergeGlossary(book, lang, result.names);
          parts = Knigi.translate.splitTranslated(result.text, step.parts.length);
          await Knigi.db.putChunk({ key, hash, paragraphs: parts, fallback: Boolean(result.fallback) });
          job.engine = result.engine || job.engine;
          job.engineLabel = result.engineLabel || job.engineLabel;
          meta.engine = job.engine;
          meta.engineLabel = job.engineLabel;
          if (result.fallback) meta.fallback = true;
          await Knigi.db.putBook(book);
        }
        context = parts.join("\n\n").slice(-700);
        if (!acc[step.index]) acc[step.index] = [];
        acc[step.index][step.chunk] = parts;
        job.done += 1;
        job.wait = 0;
        const chapter = chapters[step.index];
        await saveTranslation(chapter, lang, acc[step.index], book, max, meta);
        if (state.reader && state.reader.book.id === bookId) state.reader.book = book;
        await Knigi.db.putJob(job);
        state.job = job;
        refreshReader(bookId, chapter);
        if (state.pause) {
          job.status = "paused";
          break;
        }
      }
      if (job.status === "running" && job.done >= plan.length) job.status = "done";
    } catch (error) {
      if (error && error.paused) job.status = "paused";
      else {
        job.status = "error";
        job.error = translateFail(error);
      }
    }
    job.wait = 0;
    await Knigi.db.putJob(job);
    state.job = job;
    state.running = false;
    refreshReader(bookId);
  }

  async function beginTranslate(mode) {
    const reader = state.reader;
    if (!reader) return;
    if (state.running) {
      readerNote("Сначала поставьте текущий перевод на паузу.");
      return;
    }
    readerNote("");
    const book = reader.book;
    if (!book.language) {
      const sample = reader.chapters.slice(0, 2).flatMap((chapter) => chapter.paragraphs || []).join("\n").slice(0, 700);
      book.language = await Knigi.translate.detectLanguage(sample);
      if (book.language) await Knigi.db.putBook(book);
    }
    const key = book.id + ":" + mode;
    if (book.language && book.language === state.settings.target && state.forceKey !== key) {
      state.forceKey = key;
      readerNote("Похоже, книга уже на этом языке. Нажмите перевод ещё раз, если он всё равно нужен.");
      return;
    }
    await runJob(book.id, mode, reader.index, false);
  }

  async function exportAs(kind) {
    const reader = state.reader;
    if (!reader) return;
    const lang = state.settings.target;
    const base = Knigi.exportBook.fileBase(reader.book.title);
    const chapters = await Knigi.db.chaptersOf(reader.book.id);
    try {
      if (kind === "txt") {
        const text = Knigi.exportBook.buildTxt(reader.book, chapters, lang);
        await Knigi.exportBook.saveBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), base + ".txt");
      } else {
        const blob = await Knigi.exportBook.buildEpub(reader.book, chapters, lang);
        await Knigi.exportBook.saveBlob(blob, base + ".epub");
      }
      readerNote("Файл готов. На iPhone он откроется через «Поделиться» или «Файлы».");
    } catch (error) {
      if (error && error.name === "AbortError") return;
      readerNote("Не удалось сохранить файл.");
    }
  }

  async function changeFont(delta) {
    const keep = state.reader ? currentPlace() : null;
    const next = Math.max(16, Math.min(32, (state.settings.fontSize || 20) + delta));
    state.settings.fontSize = next;
    await saveSettings();
    const label = $("font-label");
    if (label) label.textContent = "Размер текста: " + next;
    if (keep && $("chapter")) revealPlace(keep, false);
  }

  async function onClick(event) {
    const button = event.target.closest("[data-action], [data-go], [data-cove]");
    if (!button) return;
    if (button.dataset.go) {
      go(button.dataset.go);
      return;
    }
    const action = button.dataset.action;
    if (action === "pick") $("file-input").click();
    else if (action === "open") go("read", button.dataset.id);
    else if (action === "back") go("shelf");
    else if (action === "toc") openSheet("toc");
    else if (action === "bookmarks") openSheet("bookmarks");
    else if (action === "close-sheet") closeSheet();
    else if (action === "bookmark") await addBookmark();
    else if (action === "dog-ear") await toggleDogEar();
    else if (action === "dog-ear-off") await deleteBookmark(button.dataset.id);
    else if (action === "toggle-chrome") toggleChrome();
    else if (action === "read-settings") openSheet("settings");
    else if (button.dataset.cove === "warm" || button.dataset.cove === "candle" || button.dataset.cove === "moon") {
      setCove(covePreset(button.dataset.cove), true);
    }
    else if (action === "toc-go") jumpInBook({ chapter: Number(button.dataset.index) || 0, paragraph: 0, ratio: 0 }, false);
    else if (action === "bookmark-go") {
      const item = (state.reader && state.reader.book.bookmarks || []).find((mark) => mark.id === button.dataset.id);
      if (item) jumpInBook(item, false);
    } else if (action === "bookmark-del") await deleteBookmark(button.dataset.id);
    else if (action === "return-place") {
      if (state.reader && state.reader.anchor) {
        jumpInBook(state.reader.anchor, true);
        setTimeout(() => {
          remember(true).catch(() => {});
        }, 250);
      }
    }
    else if (action === "delete") await onDelete(button);
    else if (action === "source") {
      const typed = $("q");
      if (typed) state.query = typed.value;
      if ($("search-lang")) state.lang = $("search-lang").value;
      state.source = button.dataset.source;
      renderSearch();
    } else if (action === "download") await onDownload(Number(button.dataset.index));
    else if (action === "more") await runSearch(true);
    else if (action === "font") await changeFont(Number(button.dataset.delta) || 0);
    else if (action === "view") {
      state.settings.view = button.dataset.view;
      if (state.reader && $("chapter")) {
        document.querySelectorAll("[data-action='view']").forEach((item) => {
          const on = item.dataset.view === state.settings.view;
          item.classList.toggle("on", on);
          item.setAttribute("aria-pressed", String(on));
        });
        const keep = currentPlace();
        paintChapter(false);
        revealPlace(keep, false);
      }
      await saveSettings();
    } else if (action === "cycle-theme") {
      const order = ["auto", "dark", "light"];
      const index = order.indexOf(state.settings.theme);
      state.settings.theme = order[(index + 1) % order.length];
      button.textContent = themeLabel();
      await saveSettings();
      const theme = $("set-theme");
      if (theme) theme.value = state.settings.theme;
    }     else if (action === "prev" || action === "next") {
      if (pagingMode() === "pages") turnPage(action === "next" ? 1 : -1);
      else await stepChapter(action === "next" ? 1 : -1);
    } else if (action === "tr-chapter") await beginTranslate("chapter");
    else if (action === "re-chapter") await runJob(state.reader && state.reader.book.id, "chapter", state.reader ? state.reader.index : 0, true);
    else if (action === "tr-book") await beginTranslate("book");
    else if (action === "pause") {
      state.pause = true;
      button.disabled = true;
      button.textContent = "Останавливаю…";
    } else if (action === "resume") {
      const job = state.job;
      if (job) await runJob(job.bookId, job.mode || "book", job.chapterIndex || 0);
    } else if (action === "export-txt") await exportAs("txt");
    else if (action === "export-epub") await exportAs("epub");
  }

  async function stepChapter(delta) {
    const reader = state.reader;
    if (!reader) return;
    const next = reader.index + delta;
    if (next < 0 || next >= reader.chapters.length) return;
    reader.index = next;
    const select = $("chapter-select");
    if (select) select.value = String(next);
    paintChapter(true);
    const scroller = $("scroller");
    if (scroller) scroller.scrollTop = 0;
    if (delta > 0) await remember(true);
    else paintReturn();
  }

  async function onDelete(button) {
    if (button.dataset.armed !== "1") {
      button.dataset.armed = "1";
      button.textContent = "Точно удалить?";
      setTimeout(() => {
        if (button.dataset.armed === "1") {
          button.dataset.armed = "";
          button.textContent = "Удалить";
        }
      }, 2500);
      return;
    }
    const id = button.dataset.id;
    await Knigi.db.deleteBook(id);
    if (state.covers.has(id)) {
      URL.revokeObjectURL(state.covers.get(id));
      state.covers.delete(id);
    }
    await renderShelf();
  }

  async function runSearch(more) {
    const input = $("q");
    state.query = input ? input.value.trim() : state.query;
    state.lang = $("search-lang") ? $("search-lang").value : state.lang;
    if (!state.query) {
      state.searchError = "Напишите название или автора.";
      state.results = [];
      paintResults();
      return;
    }
    state.searching = true;
    state.searchError = "";
    if (!more) {
      state.results = [];
      state.next = "";
      state.searchNote = "";
    }
    paintResults();
    const goButton = $("search-go");
    if (goButton) goButton.disabled = true;
    try {
      const page = more ? state.next : "";
      const found = await Knigi.catalog.search(state.source, state.query, state.lang, page);
      if (found.error && !(found.results || []).length) state.searchError = "Источники не ответили. Проверьте интернет.";
      state.searchNote = found.note || "";
      if (more) state.results = state.results.concat(found.results || []);
      else state.results = found.results || [];
      state.next = found.next || "";
    } catch (error) {
      state.searchError = failText(error);
    } finally {
      state.searching = false;
      if (goButton) goButton.disabled = false;
      paintResults();
    }
  }

  function onChange(event) {
    const target = event.target;
    if (target.id === "chapter-select" && state.reader) {
      state.reader.index = Number(target.value) || 0;
      paintChapter(true);
      const scroller = $("scroller");
      if (scroller) scroller.scrollTop = 0;
      paintReturn();
      return;
    }
    if (target.id === "set-target") state.settings.target = target.value;
    else if (target.id === "set-paging") state.settings.paging = target.value === "scroll" ? "scroll" : "pages";
    else if (target.id === "set-theme") state.settings.theme = target.value;
    else if (target.id === "set-engine") {
      state.settings.engine = target.value;
      paintEngineFields();
    } else if (target.id === "set-key") {
      const engine = Knigi.translate.engineOf(state.settings);
      if (engine === "gemini") state.settings.geminiKey = target.value.trim();
      else if (engine === "openrouter") state.settings.openrouterKey = target.value.trim();
    } else if (target.id === "cove-on" || target.id === "cove-bright" || target.id === "cove-hue" || target.id === "cove-width") {
      if (target.id === "cove-on") return;
      const patch = {};
      if (target.id === "cove-bright") patch.bright = Number(target.value);
      if (target.id === "cove-hue") patch.hue = Number(target.value);
      if (target.id === "cove-width") patch.width = Number(target.value);
      setCove(patch, false);
      return;
    } else return;
    saveSettings();
  }

  function onSubmit(event) {
    if (event.target.id !== "search-form") return;
    event.preventDefault();
    runSearch(false);
  }

  async function init() {
    shell();
    try {
      state.settings = await Knigi.db.getSettings();
    } catch {
      state.settings = Object.assign({}, Knigi.db.DEFAULT_SETTINGS);
    }
    applySettings();
    ensureCove();
    applyCove(readCove());
    try {
      const jobs = await Knigi.db.listJobs();
      for (const job of jobs) {
        if (job.status === "running") {
          job.status = "paused";
          await Knigi.db.putJob(job);
        }
      }
    } catch {
      /* jobs are optional until the first translation */
    }
    $("app").addEventListener("touchend", (event) => {
      toggleCoveSwitch(event);
    }, { passive: false });
    $("app").addEventListener("click", (event) => {
      if (toggleCoveSwitch(event)) return;
      onClick(event).catch(() => {});
    });
    $("app").addEventListener("change", onChange);
    $("app").addEventListener("input", onChange);
    $("app").addEventListener("submit", onSubmit);
    $("app").addEventListener("scroll", onScroll, true);
    $("app").addEventListener("pointerdown", onPointerDown);
    $("app").addEventListener("pointermove", onPointerMove, { passive: false });
    $("app").addEventListener("pointerup", onPointerUp);
    $("app").addEventListener("pointercancel", () => {
      gesture = null;
    });
    window.addEventListener("resize", () => {
      if (!state.reader || pagingMode() !== "pages" || !$("chapter")) return;
      clearTimeout(scrollTimer);
      const keep = currentPlace();
      scrollTimer = setTimeout(() => revealPlace(keep, false), 90);
    });
    window.addEventListener("hashchange", () => {
      show().catch(() => {});
    });
    document.addEventListener("change", (event) => {
      if (event.target && event.target.id === "file-input" && event.target.files && event.target.files[0]) {
        const file = event.target.files[0];
        event.target.value = "";
        openLocal(file);
      }
    });
    window.addEventListener("pagehide", flushReading);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushReading();
    });
    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
        if (state.settings.theme === "auto") applySettings();
      });
    }
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/Books-/sw.js", { scope: "/Books-/" }).catch(() => {});
    }
    await show();
  }

  init();
})();
