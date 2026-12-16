(() => {
  "use strict";

  const Knigi = (window.Knigi = window.Knigi || {});

  const LANGS = [
    ["ru", "Русский"],
    ["en", "Английский"],
    ["uk", "Украинский"],
    ["de", "Немецкий"],
    ["fr", "Французский"],
    ["es", "Испанский"],
    ["it", "Итальянский"],
    ["pt", "Португальский"],
    ["pl", "Польский"],
    ["nl", "Нидерландский"],
    ["sv", "Шведский"],
    ["cs", "Чешский"],
    ["tr", "Турецкий"],
    ["ro", "Румынский"],
    ["fi", "Финский"],
    ["el", "Греческий"],
    ["hu", "Венгерский"],
    ["zh", "Китайский"],
    ["ja", "Японский"],
    ["ko", "Корейский"],
    ["ar", "Арабский"],
    ["he", "Иврит"],
  ];

  const LANG_EN = {
    ru: "Russian",
    en: "English",
    uk: "Ukrainian",
    de: "German",
    fr: "French",
    es: "Spanish",
    it: "Italian",
    pt: "Portuguese",
    pl: "Polish",
    nl: "Dutch",
    sv: "Swedish",
    cs: "Czech",
    tr: "Turkish",
    ro: "Romanian",
    fi: "Finnish",
    el: "Greek",
    hu: "Hungarian",
    zh: "Chinese",
    ja: "Japanese",
    ko: "Korean",
    ar: "Arabic",
    he: "Hebrew",
  };

  const ISO3 = {
    ru: "rus",
    en: "eng",
    uk: "ukr",
    de: "ger",
    fr: "fre",
    es: "spa",
    it: "ita",
    pt: "por",
    pl: "pol",
    nl: "dut",
    sv: "swe",
    cs: "cze",
    tr: "tur",
    ro: "rum",
    fi: "fin",
    el: "gre",
    hu: "hun",
    zh: "chi",
    ja: "jpn",
    ko: "kor",
    ar: "ara",
    he: "heb",
    la: "lat",
  };

  const FROM3 = {};
  Object.keys(ISO3).forEach((key) => {
    FROM3[ISO3[key]] = key;
  });

  const FROM_NAME = {
    english: "en",
    russian: "ru",
    french: "fr",
    german: "de",
    spanish: "es",
    italian: "it",
    portuguese: "pt",
    polish: "pl",
    dutch: "nl",
    swedish: "sv",
    czech: "cs",
    ukrainian: "uk",
    chinese: "zh",
    japanese: "ja",
    korean: "ko",
    arabic: "ar",
    greek: "el",
    latin: "la",
    finnish: "fi",
    hungarian: "hu",
    romanian: "ro",
    turkish: "tr",
    hebrew: "he",
  };

  function langName(code) {
    const found = LANGS.find((item) => item[0] === code);
    return found ? found[1] : code || "";
  }

  function normalizeLang(value) {
    if (!value) return "";
    const raw = String(Array.isArray(value) ? value[0] : value).trim().toLowerCase();
    if (!raw) return "";
    if (FROM_NAME[raw]) return FROM_NAME[raw];
    if (FROM3[raw]) return FROM3[raw];
    const two = raw.slice(0, 2);
    if (LANGS.some((item) => item[0] === two)) return two;
    if (/^[a-z]{2}$/.test(raw)) return raw;
    return "";
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function fetchJson(url, ms, options) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms || 15000);
    try {
      const res = await fetch(url, Object.assign({ signal: ctrl.signal }, options || {}));
      const text = await res.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
      if (!res.ok) {
        const error = new Error("http " + res.status);
        error.status = res.status;
        error.data = data;
        error.body = text.slice(0, 180);
        throw error;
      }
      if (data == null) {
        const error = new Error("not-json");
        error.body = text.slice(0, 120);
        throw error;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async function withBackoff(fn, tries) {
    let wait = 900;
    let last;
    for (let i = 0; i < (tries || 4); i += 1) {
      try {
        return await fn();
      } catch (error) {
        last = error;
        if (error && (error.quota || error.hard)) throw error;
        if (i === (tries || 4) - 1) break;
        await sleep(wait);
        wait = Math.min(wait * 2, 12000);
      }
    }
    throw last || new Error("translate");
  }

  function googleUrl(client, text, source, target) {
    const url = new URL("https://translate.googleapis.com/translate_a/single");
    if (client === "dict") {
      const dict = new URL("https://clients5.google.com/translate_a/t");
      dict.searchParams.set("client", "dict-chrome-ex");
      dict.searchParams.set("sl", source || "auto");
      dict.searchParams.set("tl", target);
      dict.searchParams.set("q", text);
      return dict;
    }
    url.searchParams.set("client", "gtx");
    url.searchParams.set("sl", source || "auto");
    url.searchParams.set("tl", target);
    url.searchParams.set("dt", "t");
    url.searchParams.set("q", text);
    return url;
  }

  function readGtx(data) {
    if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
    const text = data[0].map((part) => (Array.isArray(part) ? part[0] || "" : "")).join("").trim();
    const detected = typeof data[2] === "string" ? normalizeLang(data[2]) : "";
    if (!text) return null;
    return { text, detected };
  }

  function readDict(data) {
    if (typeof data === "string" && data.trim()) return data.trim();
    if (!Array.isArray(data)) return "";
    const text = data
      .map((part) => {
        if (typeof part === "string") return part;
        if (Array.isArray(part)) return readDict(part);
        return "";
      })
      .join("")
      .trim();
    return text;
  }

  async function translateGoogle(text, source, target, client) {
    return withBackoff(async () => {
      const data = await fetchJson(googleUrl(client, text, source, target).toString(), 20000);
      if (client === "dict") {
        const out = readDict(data);
        if (!out) throw new Error("empty");
        return { text: out, detected: "" };
      }
      const parsed = readGtx(data);
      if (!parsed) throw new Error("empty");
      return parsed;
    }, 4);
  }

  function splitBytes(text, max) {
    const parts = [];
    let current = "";
    let size = 0;
    for (const char of text) {
      const bytes = new TextEncoder().encode(char).length;
      if (current && size + bytes > max) {
        parts.push(current);
        current = char;
        size = bytes;
      } else {
        current += char;
        size += bytes;
      }
    }
    if (current) parts.push(current);
    return parts;
  }

  let memoryBlocked = false;

  async function translateMemory(text, source, target) {
    if (memoryBlocked) {
      const error = new Error("quota");
      error.quota = true;
      throw error;
    }
    const sl = !source || source === "auto" ? "en" : source;
    const pieces = splitBytes(text, 450);
    const out = [];
    for (const piece of pieces) {
      const url = new URL("https://api.mymemory.translated.net/get");
      url.searchParams.set("q", piece);
      url.searchParams.set("langpair", sl + "|" + target);
      const data = await withBackoff(async () => {
        try {
          return await fetchJson(url.toString(), 15000);
        } catch (error) {
          if (error.status === 429) {
            const quota = new Error("quota");
            quota.quota = true;
            throw quota;
          }
          throw error;
        }
      }, 3);
      const translated = data && data.responseData ? String(data.responseData.translatedText || "") : "";
      if (!translated || data.responseStatus === 429 || /MYMEMORY WARNING/i.test(translated) || data.quotaFinished) {
        memoryBlocked = true;
        const quota = new Error("quota");
        quota.quota = true;
        throw quota;
      }
      out.push(translated.trim());
    }
    return { text: out.join("").trim(), detected: "", engine: "memory" };
  }

  const ENGINES = [
    ["free", "Бесплатная модель"],
    ["gemini", "Gemini"],
    ["openrouter", "OpenRouter"],
    ["google", "Google (машинный)"],
  ];
  const MARK = "<<<GLOSSARY>>>";
  const FREE_URLS = ["https://api.apiaifree.com/v1/chat/completions", "https://api.apillmfree.com/v1/chat/completions"];
  let freeNextAt = 0;

  function engineOf(settings) {
    const id = settings && settings.engine;
    return ENGINES.some((item) => item[0] === id) ? id : "free";
  }

  function engineLabel(id) {
    const found = ENGINES.find((item) => item[0] === (id || "free"));
    return found ? found[1] : "Бесплатная модель";
  }

  function chunkLimit(settings) {
    return engineOf(settings) === "google" ? 1500 : 5200;
  }

  function engineHelp(id) {
    if (id === "gemini") {
      return "Бесплатный ключ: откройте aistudio.google.com, войдите в аккаунт Google и нажмите Get API key (создать ключ). Вставьте ключ сюда. Он остаётся только на этом телефоне. Запросы идут в модель gemini-2.5-flash. Сколько можно перевести бесплатно, решает Google.";
    }
    if (id === "openrouter") {
      return "Бесплатный ключ: откройте openrouter.ai, зарегистрируйтесь, откройте раздел Keys и создайте ключ. Вставьте его сюда. Он остаётся только на этом телефоне. Берётся бесплатная модель. У таких моделей небольшой дневной предел, обычно десятки запросов.";
    }
    if (id === "google") {
      return "Машинный перевод Google. Он быстрее, а фразы чаще выходят сухими. Это запасной вариант.";
    }
    return "Без ключа. С одного адреса можно отправить около одного запроса в секунду и до 10 000 запросов в сутки. Куски длинные, готовое сразу пишется на телефон. Если бесплатная модель молчит, глава дочитывается машинным переводом Google, и это будет подписано.";
  }

  async function waitMs(ms, hooks) {
    let left = Math.max(0, ms);
    while (left > 0) {
      if (hooks && hooks.paused && hooks.paused()) {
        const error = new Error("paused");
        error.paused = true;
        throw error;
      }
      if (hooks && hooks.onWait) hooks.onWait(Math.ceil(left / 1000));
      const slice = Math.min(400, left);
      await sleep(slice);
      left -= slice;
    }
    if (hooks && hooks.onWait) hooks.onWait(0);
  }

  function retrySeconds(value, fallback) {
    const match = String(value || "").match(/retry(?:_after)?[^\d]{0,20}(\d+)/i) || String(value || "").match(/(\d+)\s*seconds/i);
    const seconds = match ? Number(match[1]) : fallback;
    if (!seconds || seconds < 1) return fallback;
    return Math.min(seconds, 90);
  }

  function buildMessages(passage, target, context, glossary) {
    const lang = LANG_EN[target] || target;
    const quotes = target === "ru" ? " For spoken words in Russian, use « »." : "";
    const system = [
      "You are a literary translator working through a book.",
      "Translate the PASSAGE into " + lang + ".",
      "Write natural, fluent prose. Preserve the meaning, the tone, the irony, and the narrator's voice.",
      "Keep each speech in its own paragraph." + quotes,
      "Keep the same paragraph breaks: a blank line between paragraphs, and the same number of paragraphs.",
      "Do not add a title, notes, or commentary.",
      "If a name is already in the glossary, use that translation exactly. For a new person or place, choose one natural form and keep it.",
      "CONTEXT is already translated. Do not repeat it. Use it only so this passage continues smoothly.",
      "After the translation, on its own line, write " + MARK + ".",
      "Then one line per new person or place: Original = Translation.",
      "If there are no new names, write " + MARK + " and nothing after it.",
    ].join(" ");
    const keys = Object.keys(glossary || {});
    const glossaryBlock = keys.length ? keys.map((key) => key + " = " + glossary[key]).join("\n") : "none";
    const user = "GLOSSARY\n" + glossaryBlock + "\n\nCONTEXT\n" + (context || "none") + "\n\nPASSAGE\n" + passage;
    return [
      { role: "system", content: system },
      { role: "user", content: user },
    ];
  }

  function parseMarked(raw) {
    let body = String(raw || "").trim().replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/, "").trim();
    const at = body.lastIndexOf(MARK);
    if (at < 0) return { text: body, names: {} };
    const names = {};
    body.slice(at + MARK.length).split("\n").forEach((line) => {
      const match = line.trim().match(/^(.{1,70}?)\s*(?:=|—|–|:|\|)\s*(.{1,90})$/);
      if (!match) return;
      const source = match[1].trim();
      const translated = match[2].trim();
      if (!source || !translated || /^none$/i.test(source)) return;
      names[source] = translated;
    });
    return { text: body.slice(0, at).trim(), names };
  }

  async function postJson(url, headers, body, hooks) {
    let delay = 2000;
    let last;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (hooks && hooks.paused && hooks.paused()) {
        const error = new Error("paused");
        error.paused = true;
        throw error;
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 70000);
      try {
        const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: ctrl.signal });
        const raw = await res.text();
        let data = null;
        try {
          data = JSON.parse(raw);
        } catch {
          data = null;
        }
        if (res.status === 429 || res.status === 402 || res.status === 503) {
          await waitMs(retrySeconds(raw, Math.ceil(delay / 1000)) * 1000, hooks);
          delay = Math.min(delay * 2, 20000);
          continue;
        }
        if (!res.ok) {
          const message = data && data.error ? data.error.message || data.error.status || "" : "";
          const error = new Error(message || "llm " + res.status);
          error.status = res.status;
          error.hard = res.status >= 400 && res.status < 500;
          throw error;
        }
        if (!data) throw new Error("not-json");
        return data;
      } catch (error) {
        if (error.hard || error.paused) throw error;
        last = error;
        if (attempt === 3) break;
        await waitMs(delay, hooks);
        delay = Math.min(delay * 2, 20000);
      } finally {
        clearTimeout(timer);
      }
    }
    throw last || new Error("llm");
  }

  function messageText(data) {
    const choice = data && data.choices && data.choices[0] && data.choices[0].message;
    return choice && choice.content ? String(choice.content) : "";
  }

  async function translateFree(messages, hooks) {
    let last;
    for (const url of FREE_URLS) {
      const gap = freeNextAt - Date.now();
      if (gap > 0) await waitMs(gap, hooks);
      freeNextAt = Date.now() + 1100;
      try {
        const data = await postJson(url, { "Content-Type": "application/json" }, {
          model: "free-ai",
          temperature: 0.4,
          messages,
        }, hooks);
        const out = messageText(data);
        if (!out.trim()) throw new Error("empty");
        return out;
      } catch (error) {
        if (error.paused) throw error;
        last = error;
      }
    }
    throw last || new Error("free");
  }

  async function translateGemini(messages, key, hooks) {
    const data = await postJson(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      { "Content-Type": "application/json", "x-goog-api-key": key },
      {
        systemInstruction: { parts: [{ text: messages[0].content }] },
        contents: [{ role: "user", parts: [{ text: messages[1].content }] }],
        generationConfig: { temperature: 0.4 },
      },
      hooks
    );
    const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    const out = (parts || []).map((part) => part.text || "").join("").trim();
    if (!out) throw new Error("empty");
    return out;
  }

  async function translateOpenRouter(messages, key, hooks) {
    const data = await postJson(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
        "HTTP-Referer": location.origin,
        "X-Title": "Knigi",
      },
      { model: "openrouter/free", temperature: 0.4, messages },
      hooks
    );
    const out = messageText(data);
    if (!out.trim()) throw new Error("empty");
    return out;
  }

  async function translateWithLlm(passage, target, settings, hooks) {
    const engine = engineOf(settings);
    const messages = buildMessages(passage, target, hooks && hooks.context, hooks && hooks.glossary);
    let raw = "";
    if (engine === "gemini") raw = await translateGemini(messages, settings.geminiKey || "", hooks);
    else if (engine === "openrouter") raw = await translateOpenRouter(messages, settings.openrouterKey || "", hooks);
    else raw = await translateFree(messages, hooks);
    return parseMarked(raw);
  }

  function scriptLang(text) {
    const samples = {
      uk: (text.match(/[ІіЇїЄєҐґ]/g) || []).length,
      ru: (text.match(/[А-Яа-яЁё]/g) || []).length,
      el: (text.match(/[\u0370-\u03FF]/g) || []).length,
      he: (text.match(/[\u0590-\u05FF]/g) || []).length,
      ar: (text.match(/[\u0600-\u06FF]/g) || []).length,
      ja: (text.match(/[\u3040-\u30FF]/g) || []).length,
      ko: (text.match(/[\uAC00-\uD7AF]/g) || []).length,
      zh: (text.match(/[\u4E00-\u9FFF]/g) || []).length,
      en: (text.match(/[A-Za-z]/g) || []).length,
    };
    if (samples.uk >= 2) return "uk";
    let best = "";
    let count = 0;
    Object.keys(samples).forEach((key) => {
      if (samples[key] > count) {
        best = key;
        count = samples[key];
      }
    });
    return count > 8 ? best : "";
  }

  async function detectLanguage(text) {
    const sample = String(text || "").slice(0, 700).trim();
    if (!sample) return "";
    try {
      const result = await translateGoogle(sample.slice(0, 400), "auto", "en", "gtx");
      if (result.detected) return result.detected;
    } catch {
      /* script fallback below */
    }
    return scriptLang(sample);
  }

  function chunkParagraphs(paragraphs, max) {
    const limit = max || 1600;
    const chunks = [];
    let current = [];
    let size = 0;
    function pushLong(paragraph) {
      const sentences = paragraph.split(/(?<=[.!?…])\s+/);
      let piece = "";
      sentences.forEach((sentence) => {
        if ((piece + " " + sentence).trim().length > limit && piece) {
          chunks.push([piece.trim()]);
          piece = sentence;
        } else {
          piece = (piece + " " + sentence).trim();
        }
      });
      if (piece) chunks.push([piece]);
    }
    paragraphs.forEach((paragraph) => {
      const text = String(paragraph || "").trim();
      if (!text) return;
      if (text.length > limit) {
        if (current.length) chunks.push(current);
        current = [];
        size = 0;
        pushLong(text);
        return;
      }
      if (current.length && size + text.length + 2 > limit) {
        chunks.push(current);
        current = [text];
        size = text.length;
        return;
      }
      current.push(text);
      size += text.length + 2;
    });
    if (current.length) chunks.push(current);
    return chunks;
  }

  function splitTranslated(text, count) {
    const trimmed = String(text || "").trim();
    if (count <= 1) return [trimmed];
    const blocks = trimmed.split(/\n{2,}/).map((part) => part.trim());
    if (blocks.length === count && blocks.every(Boolean)) return blocks;
    const lines = trimmed.split(/\n+/).map((part) => part.trim()).filter(Boolean);
    if (lines.length === count) return lines;
    return [trimmed];
  }

  let googleDownUntil = 0;

  async function translateMachine(text, source, target) {
    const sl = source || "auto";
    if (Date.now() >= googleDownUntil) {
      try {
        const result = await translateGoogle(text, sl, target, "gtx");
        result.engine = "google";
        result.engineLabel = "Google (машинный)";
        result.names = {};
        result.fallback = true;
        return result;
      } catch (error) {
        googleDownUntil = Date.now() + 20000;
      }
    }
    try {
      const result = await translateGoogle(text, sl, target, "dict");
      result.engine = "google";
      result.engineLabel = "Google (машинный)";
      result.names = {};
      result.fallback = true;
      googleDownUntil = 0;
      return result;
    } catch (error) {
      /* MyMemory is the last machine fallback */
    }
    const memory = await translateMemory(text, sl === "auto" ? scriptLang(text) || "en" : sl, target);
    return { text: memory.text, engine: "google", engineLabel: "Google (машинный)", names: {}, fallback: true };
  }

  async function translateText(text, source, target, settings, hooks) {
    const engine = engineOf(settings);
    if (engine === "google") {
      const machine = await translateMachine(text, source, target);
      machine.fallback = false;
      return machine;
    }
    try {
      const literary = await translateWithLlm(text, target, settings, hooks || {});
      return {
        text: literary.text,
        names: literary.names || {},
        engine,
        engineLabel: engineLabel(engine),
        fallback: false,
        detected: "",
      };
    } catch (error) {
      if (error && (error.paused || error.hard)) throw error;
      const machine = await translateMachine(text, source, target);
      machine.fallback = true;
      machine.engineLabel = "Google (машинный, запасной)";
      return machine;
    }
  }

  async function sha(text) {
    const data = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 20);
  }

  Knigi.translate = {
    LANGS,
    ENGINES,
    LANG_EN,
    ISO3,
    langName,
    normalizeLang,
    engineOf,
    engineLabel,
    engineHelp,
    chunkLimit,
    sleep,
    chunkParagraphs,
    splitTranslated,
    detectLanguage,
    translateText,
    sha,
    scriptLang,
  };
})();
