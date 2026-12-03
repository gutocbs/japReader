const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");

const {
  createOptionalIchiMoeWindow,
  createReaderAnalysisCoordinator,
  createReaderAnalysisRouter,
  registerDeepLClipboardDispatch,
  registerIchiAnalysisEvents,
  registerReaderDictionaryDiagnosticEvents,
  registerReaderClipboardAnalysis,
} = require("../../src/analysis/electron-analysis-composition");

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
};

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("composes reader API callbacks and keeps DeepL clipboard dispatch independent", async () => {
  const ipcMain = new EventEmitter();
  const readerMessages = [];
  const deepLMessages = [];
  const deepLLoad = deferred();
  let deepLLoadCalls = 0;
  const requests = [];
  const readerBox = {
    webContents: {
      send: (...args) => readerMessages.push(args),
    },
  };
  const deepLBox = {
    webContents: {
      send: (...args) => deepLMessages.push(args),
    },
  };
  const router = createReaderAnalysisRouter({
    adaptResponse: (body, text) => ({ words: body.words, fullText: text }),
    endpoint: "http://api.example.test:19090/analyze",
    fetchImpl: (url) => {
      assert.equal(url, "http://api.example.test:19090/analyze");
      const request = deferred();
      requests.push(request);
      return request.promise;
    },
    readerBox,
  });

  registerReaderClipboardAnalysis(ipcMain, router);
  registerDeepLClipboardDispatch(ipcMain, deepLBox, () => {
    deepLLoadCalls += 1;
    return deepLLoad.promise;
  });

  ipcMain.emit("clipboardChanged", {}, "猫です");
  assert.equal(deepLLoadCalls, 1);
  deepLLoad.resolve();
  requests[0].resolve({
    status: 200,
    json: async () => ({ words: ["猫"] }),
  });
  await flush();
  await flush();

  assert.deepEqual(readerMessages, [["receiveParsedData", ["猫"], "猫です"]]);
  assert.deepEqual(deepLMessages, [["translateWithDeepL", "猫です"]]);

  ipcMain.emit("clipboardChanged", {}, "犬です");
  requests[1].resolve({ status: 503 });
  await flush();

  assert.deepEqual(readerMessages.at(-1), [
    "apiAnalysisError",
    "temporarilyUnavailable",
  ]);
  assert.deepEqual(deepLMessages.at(-1), ["translateWithDeepL", "犬です"]);
});

test("DeepL dispatch loads its external page once and waits before sending", async () => {
  const ipcMain = new EventEmitter();
  const messages = [];
  const load = deferred();
  let loadCalls = 0;
  const deepLBox = {
    webContents: { send: (...args) => messages.push(args) },
  };

  registerDeepLClipboardDispatch(ipcMain, deepLBox, () => {
    loadCalls += 1;
    return load.promise;
  });

  ipcMain.emit("clipboardChanged", {}, "猫です");
  ipcMain.emit("clipboardChanged", {}, "犬です");
  assert.equal(loadCalls, 1);
  assert.deepEqual(messages, []);

  load.resolve();
  await flush();

  assert.deepEqual(messages, [
    ["translateWithDeepL", "猫です"],
    ["translateWithDeepL", "犬です"],
  ]);
});

test("forwards API correlation metadata only with a successful reader result", async () => {
  const messages = [];
  const request = deferred();
  const router = createReaderAnalysisRouter({
    adaptResponse: (body, text) => ({ words: body.words, fullText: text }),
    fetchImpl: () => request.promise,
    readerBox: { webContents: { send: (...args) => messages.push(args) } },
  });
  const context = { provider: "api", requestId: "request-1", text: "猫" };

  router.analyze("猫", context);
  request.resolve({ status: 200, json: async () => ({ words: ["猫"] }) });
  await flush();
  await flush();

  assert.deepEqual(messages, [["receiveParsedData", ["猫"], "猫", context]]);
});

test("records selected words, final dictionary HTML, and rendering errors through dedicated IPC", () => {
  const ipcMain = new EventEmitter();
  const entries = [];
  const context = {
    provider: "api",
    requestId: "request-1",
    text: "育った",
    wordIndex: 0,
  };
  const wordData = { definitions: "<div>definition</div>", word: "育った" };

  registerReaderDictionaryDiagnosticEvents(ipcMain, {
    record: (entry) => entries.push(entry),
  });
  ipcMain.emit("analysisWordSelected", {}, context, wordData);
  ipcMain.emit("analysisDictionaryRendered", {}, context, wordData.definitions);
  ipcMain.emit("analysisDictionaryRenderFailed", {}, context, {
    name: "TypeError",
    message: "Cannot read properties of null",
  });

  assert.deepEqual(entries, [
    { ...context, event: "word.selected", wordData },
    { ...context, event: "dictionary.rendered", html: wordData.definitions },
    {
      ...context,
      event: "dictionary.renderFailed",
      error: {
        name: "TypeError",
        message: "Cannot read properties of null",
      },
    },
  ]);
});

test("API-only composition creates no ichi.moe window and routes clipboard analysis locally", () => {
  const ipcMain = new EventEmitter();
  const messages = [];
  const deepLMessages = [];
  const apiTexts = [];
  const readerBox = { webContents: { send: (...args) => messages.push(args) } };
  const deepLBox = {
    webContents: { send: (...args) => deepLMessages.push(args) },
  };
  const apiRouter = {
    analyze: (text) => apiTexts.push(text),
    cancel: () => {},
  };
  let browserWindows = 0;

  const ichiBox = createOptionalIchiMoeWindow({
    BrowserWindow: class {
      constructor() {
        browserWindows += 1;
      }
    },
    enabled: false,
    tools: { dirname_path: () => "unused" },
  });
  const coordinator = createReaderAnalysisCoordinator({
    apiRouter,
    readerBox,
    useIchiranApi: true,
    useIchiMoeForShortText: false,
  });

  registerReaderClipboardAnalysis(ipcMain, coordinator);
  registerDeepLClipboardDispatch(ipcMain, deepLBox);
  ipcMain.emit("clipboardChanged", {}, "short");

  assert.equal(ichiBox, undefined);
  assert.equal(browserWindows, 0);
  assert.deepEqual(apiTexts, ["short"]);
  assert.deepEqual(messages, []);
  assert.deepEqual(deepLMessages, [["translateWithDeepL", "short"]]);
});

test("composition routes ichi IPC through the latest-only coordinator", () => {
  const ipcMain = new EventEmitter();
  const messages = [];
  const readerBox = { webContents: { send: (...args) => messages.push(args) } };
  const ichiRequests = [];
  const coordinator = createReaderAnalysisCoordinator({
    apiRouter: { analyze: () => {}, cancel: () => {} },
    readerBox,
    requestIchiAnalysis: (text) => ichiRequests.push(text),
    useIchiranApi: true,
    useIchiMoeForShortText: true,
  });

  registerReaderClipboardAnalysis(ipcMain, coordinator);
  registerIchiAnalysisEvents(ipcMain, coordinator);
  ipcMain.emit("clipboardChanged", {}, "short");
  ipcMain.emit("clipboardChanged", {}, "a".repeat(90));
  ipcMain.emit("sendParsedData", {}, ["stale"], "short");
  ipcMain.emit("ichiConnectionError", {}, "short");

  assert.deepEqual(ichiRequests, ["short"]);
  assert.deepEqual(messages, []);
});

test("ichi-only composition reports long text to Reader while DeepL receives it", () => {
  const ipcMain = new EventEmitter();
  const readerMessages = [];
  const deepLMessages = [];
  const apiTexts = [];
  const coordinator = createReaderAnalysisCoordinator({
    apiRouter: { analyze: (text) => apiTexts.push(text), cancel: () => {} },
    readerBox: {
      webContents: { send: (...args) => readerMessages.push(args) },
    },
    useIchiranApi: false,
    useIchiMoeForShortText: false,
  });

  registerReaderClipboardAnalysis(ipcMain, coordinator);
  registerDeepLClipboardDispatch(ipcMain, {
    webContents: { send: (...args) => deepLMessages.push(args) },
  });
  ipcMain.emit("clipboardChanged", {}, "a".repeat(90));

  assert.deepEqual(readerMessages, [["tooManyCharacters"]]);
  assert.deepEqual(deepLMessages, [["translateWithDeepL", "a".repeat(90)]]);
  assert.deepEqual(apiTexts, []);
});

test("ichi-only mode creates the hidden ichi.moe window", () => {
  let browserWindows = 0;
  let loadCalls = 0;
  const load = deferred();
  const ichiBox = createOptionalIchiMoeWindow({
    BrowserWindow: class {
      constructor() {
        browserWindows += 1;
        this.webContents = {};
      }

      loadURL() {
        loadCalls += 1;
        return load.promise;
      }

      on() {}
    },
    enabled: true,
    tools: { dirname_path: () => "unused" },
  });

  assert.equal(browserWindows, 1);
  assert.ok(ichiBox);
  assert.equal(loadCalls, 0);

  const firstLoad = ichiBox.ensureLoaded();
  const secondLoad = ichiBox.ensureLoaded();
  assert.equal(loadCalls, 1);
  assert.equal(firstLoad, secondLoad);

  load.resolve();
});
