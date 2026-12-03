const { adaptAnalyzeResponse } = require("./api-result-adapter");
const {
  createAnalysisSourceCoordinator,
} = require("./analysis-source-coordinator");
const { createLocalApiRouter } = require("./local-api-router");

const createLazyWindowLoader = (window, url) => {
  let loadPromise;

  return () => {
    if (!loadPromise) loadPromise = window.loadURL(url);
    return loadPromise;
  };
};

const createReaderAnalysisRouter = ({
  readerBox,
  fetchImpl,
  endpoint,
  adaptResponse = adaptAnalyzeResponse,
  diagnostics,
}) =>
  createLocalApiRouter({
    adaptResponse,
    diagnostics,
    endpoint,
    fetchImpl,
    onSuccess: ({ words, fullText }, context) => {
      const message = ["receiveParsedData", words, fullText];
      if (context) {
        message.push({
          provider: context.provider,
          requestId: context.requestId,
          text: context.text,
        });
      }
      readerBox.webContents.send(...message);
    },
    onFailure: (code) => {
      readerBox.webContents.send("apiAnalysisError", code);
    },
  });

const registerReaderClipboardAnalysis = (ipcMain, router) => {
  ipcMain.on("clipboardChanged", (event, text) => {
    router.analyze(text);
  });
};

const createReaderAnalysisCoordinator = ({
  apiRouter,
  readerBox,
  requestIchiAnalysis,
  useIchiranApi,
  useIchiMoeForShortText,
  diagnostics,
  createRequestId,
  now,
}) =>
  createAnalysisSourceCoordinator({
    apiRouter,
    onIchiFailure: () => {
      readerBox.webContents.send("ichiConnectionError");
    },
    onIchiInputTooLarge: () => {
      readerBox.webContents.send("tooManyCharacters");
    },
    onIchiSuccess: (words, fullText, context) => {
      const message = ["receiveParsedData", words, fullText];
      if (context) {
        message.push({
          provider: context.provider,
          requestId: context.requestId,
          text: context.text,
        });
      }
      readerBox.webContents.send(...message);
    },
    diagnostics,
    createRequestId,
    now,
    requestIchiAnalysis,
    useIchiranApi,
    useIchiMoeForShortText,
  });

const registerIchiAnalysisEvents = (ipcMain, coordinator) => {
  ipcMain.on("sendParsedData", (event, words, fullText, context, response) => {
    coordinator.receiveIchiResult(words, fullText, context, response);
  });
  ipcMain.on("ichiConnectionError", (event, fullText, context) => {
    coordinator.receiveIchiFailure(fullText, context);
  });
};

const registerReaderDictionaryDiagnosticEvents = (ipcMain, diagnostics) => {
  ipcMain.on("analysisWordSelected", (event, selectionContext, wordData) => {
    diagnostics.record({
      ...selectionContext,
      event: "word.selected",
      wordData,
    });
  });
  ipcMain.on("analysisDictionaryRendered", (event, selectionContext, html) => {
    diagnostics.record({
      ...selectionContext,
      event: "dictionary.rendered",
      html,
    });
  });
  ipcMain.on(
    "analysisDictionaryRenderFailed",
    (event, selectionContext, error) => {
      diagnostics.record({
        ...selectionContext,
        event: "dictionary.renderFailed",
        error,
      });
    },
  );
};

const createOptionalIchiMoeWindow = ({ BrowserWindow, enabled, tools }) => {
  if (!enabled) return undefined;

  const ichiBox = new BrowserWindow({
    icon: "images/logo/icon.png",
    show: false,
    width: 800,
    height: 600,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      enableRemoteModule: false,
      preload: tools.dirname_path("./boxes/ichi/script.js"),
      nodeIntegration: true,
    },
  });

  ichiBox.ensureLoaded = createLazyWindowLoader(
    ichiBox,
    "https://ichi.moe/cl/qr/?q=&r=kana",
  );
  ichiBox.on("close", (event) => {
    event.preventDefault();
    ichiBox.hide();
  });

  return ichiBox;
};

const registerDeepLClipboardDispatch = (ipcMain, deepLBox, ensureLoaded) => {
  let loadPromise;

  ipcMain.on("clipboardChanged", (event, text) => {
    if (!ensureLoaded) {
      deepLBox.webContents.send("translateWithDeepL", text);
      return;
    }

    if (!loadPromise) loadPromise = Promise.resolve(ensureLoaded());

    void loadPromise.then(() => {
      deepLBox.webContents.send("translateWithDeepL", text);
    });
  });
};

module.exports = {
  createOptionalIchiMoeWindow,
  createReaderAnalysisCoordinator,
  createReaderAnalysisRouter,
  registerDeepLClipboardDispatch,
  registerIchiAnalysisEvents,
  registerReaderDictionaryDiagnosticEvents,
  registerReaderClipboardAnalysis,
};
