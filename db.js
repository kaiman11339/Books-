(() => {
  "use strict";

  const Knigi = (window.Knigi = window.Knigi || {});
  const DB_NAME = "knigi";
  const DB_VERSION = 1;

  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("no-idb"));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("books")) db.createObjectStore("books", { keyPath: "id" });
        if (!db.objectStoreNames.contains("chapters")) {
          const store = db.createObjectStore("chapters", { keyPath: "id" });
          store.createIndex("bookId", "bookId", { unique: false });
        }
        if (!db.objectStoreNames.contains("chunks")) db.createObjectStore("chunks", { keyPath: "key" });
        if (!db.objectStoreNames.contains("jobs")) db.createObjectStore("jobs", { keyPath: "bookId" });
        if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("idb"));
    });
    return dbPromise;
  }

  function reqToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("idb"));
    });
  }

  async function txDone(tx) {
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error("idb"));
      tx.onerror = () => reject(tx.error || new Error("idb"));
    });
  }

  async function getStore(name, mode) {
    const db = await open();
    return db.transaction(name, mode).objectStore(name);
  }

  const DEFAULT_SETTINGS = {
    target: "ru",
    theme: "auto",
    fontSize: 20,
    view: "original",
    paging: "pages",
    engine: "free",
    geminiKey: "",
    openrouterKey: "",
  };

  async function getSettings() {
    try {
      const store = await getStore("settings", "readonly");
      const saved = await reqToPromise(store.get("app"));
      return Object.assign({}, DEFAULT_SETTINGS, saved || {});
    } catch {
      return Object.assign({}, DEFAULT_SETTINGS);
    }
  }

  async function putSettings(settings) {
    const db = await open();
    const tx = db.transaction("settings", "readwrite");
    tx.objectStore("settings").put(settings, "app");
    await txDone(tx);
  }

  async function listBooks() {
    const store = await getStore("books", "readonly");
    const all = await reqToPromise(store.getAll());
    return (all || []).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  }

  async function getBook(id) {
    const store = await getStore("books", "readonly");
    return reqToPromise(store.get(id));
  }

  async function putBook(book) {
    const db = await open();
    const tx = db.transaction("books", "readwrite");
    tx.objectStore("books").put(book);
    await txDone(tx);
  }

  async function chaptersOf(bookId) {
    const db = await open();
    const tx = db.transaction("chapters", "readonly");
    const index = tx.objectStore("chapters").index("bookId");
    const all = await reqToPromise(index.getAll(bookId));
    return (all || []).sort((a, b) => a.index - b.index);
  }

  async function getChapter(bookId, index) {
    const store = await getStore("chapters", "readonly");
    return reqToPromise(store.get(bookId + "::" + index));
  }

  async function putChapter(chapter) {
    const db = await open();
    const tx = db.transaction("chapters", "readwrite");
    tx.objectStore("chapters").put(chapter);
    await txDone(tx);
  }

  async function putChapters(bookId, chapters) {
    const db = await open();
    const tx = db.transaction("chapters", "readwrite");
    const store = tx.objectStore("chapters");
    chapters.forEach((chapter, index) => {
      store.put({
        id: bookId + "::" + index,
        bookId,
        index,
        title: chapter.title || "Глава " + (index + 1),
        paragraphs: chapter.paragraphs || [],
        translations: chapter.translations || {},
      });
    });
    await txDone(tx);
  }

  async function getChunk(key) {
    const store = await getStore("chunks", "readonly");
    return reqToPromise(store.get(key));
  }

  async function putChunk(record) {
    const db = await open();
    const tx = db.transaction("chunks", "readwrite");
    tx.objectStore("chunks").put(record);
    await txDone(tx);
  }

  async function getJob(bookId) {
    const store = await getStore("jobs", "readonly");
    return reqToPromise(store.get(bookId));
  }

  async function putJob(job) {
    const db = await open();
    const tx = db.transaction("jobs", "readwrite");
    tx.objectStore("jobs").put(job);
    await txDone(tx);
  }

  async function listJobs() {
    const store = await getStore("jobs", "readonly");
    return (await reqToPromise(store.getAll())) || [];
  }

  async function deleteChapterChunks(bookId, lang, index) {
    const db = await open();
    const tx = db.transaction("chunks", "readwrite");
    const store = tx.objectStore("chunks");
    const keys = await reqToPromise(store.getAllKeys());
    (keys || []).forEach((key) => {
      const parts = String(key).split("|");
      if (parts.length >= 5 && parts[0] === bookId && parts[1] === lang && parts[3] === String(index)) {
        store.delete(key);
      }
    });
    await txDone(tx);
  }

  async function deleteBook(bookId) {
    const db = await open();
    const tx = db.transaction(["books", "chapters", "chunks", "jobs"], "readwrite");
    tx.objectStore("books").delete(bookId);
    tx.objectStore("jobs").delete(bookId);
    const index = tx.objectStore("chapters").index("bookId");
    const keys = await reqToPromise(index.getAllKeys(bookId));
    (keys || []).forEach((key) => tx.objectStore("chapters").delete(key));
    const chunkStore = tx.objectStore("chunks");
    const range = IDBKeyRange.bound(bookId + "|", bookId + "|\uffff");
    await reqToPromise(chunkStore.delete(range));
    await txDone(tx);
  }

  Knigi.db = {
    open,
    getSettings,
    putSettings,
    listBooks,
    getBook,
    putBook,
    chaptersOf,
    getChapter,
    putChapter,
    putChapters,
    getChunk,
    putChunk,
    getJob,
    putJob,
    listJobs,
    deleteChapterChunks,
    deleteBook,
    DEFAULT_SETTINGS,
  };
})();
