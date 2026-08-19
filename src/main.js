const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  screen,
  nativeImage,
  Notification,
  safeStorage,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const i18n = require("./i18n");
const { ProductivityService } = require("./productivity-service");
const { ProductivityStore } = require("./productivity-store");
const { formatClock } = require("./productivity-format");

const BASE_SIZE = { width: 192, height: 208 };
const BUBBLE_HEIGHT = 132;
const MIN_BUBBLE_WIDTH = 320;
const DEFAULT_CHARACTER_ID = "default";
const CHARACTERS_DIR = path.join(__dirname, "..", "assets", "characters");
const SIZE_PRESETS = [0.75, 1, 1.25, 1.5, 1.75, 2];
const DEFAULT_SETTINGS = {
  characterId: DEFAULT_CHARACTER_ID,
  expressionMode: "automatic",
  scale: 1,
  alwaysOnTop: true,
  assistant: {
    baseUrl: "",
    model: "",
    apiKey: "",
    temperature: 0.7,
    maxHistory: 12,
  },
  tts: {
    enabled: false,
    provider: "none",
    voiceName: "",
    rate: 1,
    pitch: 1,
    endpoint: "",
    apiKey: "",
    requestMode: "json",
    textLanguage: "zh",
    promptLanguage: "zh",
    promptText: "",
    referenceAudioPath: "",
    textSplitMethod: "cut5",
    mediaType: "wav",
    customBodyTemplate: "{\"text\":\"{{text}}\"}",
  },
  persona: {
    setupDone: false,
    name: "",
    personality: "",
    speakingStyle: "",
    background: "",
    extraRules: "",
  },
};

let mainWindow;
let chatWindow;
let quickChatWindow;
let companionSettingsWindow;
let productivityWindow;
let settings = { ...DEFAULT_SETTINGS };
let dragSnapshot = null;
let chatHistory = [];
let productivityService;
let productivityTicker;

function isSafeAssetName(value) {
  return (
    typeof value === "string"
    && value.length > 0
    && !path.isAbsolute(value)
    && !/[\\/]/.test(value)
    && !value.split(/[\\/]/).includes("..")
  );
}

function publicAssetPath(...segments) {
  return ["..", "assets", ...segments].map(encodeURIComponent).join("/");
}

function normalizeCharacterPack(rawPack, folderName) {
  const id = typeof rawPack.id === "string" && rawPack.id.trim() ? rawPack.id.trim() : folderName;
  const name = typeof rawPack.name === "string" && rawPack.name.trim() ? rawPack.name.trim() : id;
  const description = typeof rawPack.description === "string" ? rawPack.description : "";
  const sprite = isSafeAssetName(rawPack.sprite) ? rawPack.sprite : "sprite.png";
  const preview = isSafeAssetName(rawPack.preview) ? rawPack.preview : "preview.png";
  const frame = {
    width: Number(rawPack.frame?.width) || 768,
    height: Number(rawPack.frame?.height) || 832,
  };
  const columns = Number(rawPack.columns) || 8;
  const states = rawPack.states && typeof rawPack.states === "object" ? rawPack.states : {};
  const automaticActions = Array.isArray(rawPack.automaticActions)
    ? rawPack.automaticActions.filter((stateName) => states[stateName])
    : [];
  const clickActions = Array.isArray(rawPack.clickActions)
    ? rawPack.clickActions.filter((stateName) => states[stateName])
    : [];
  const staticExpressions = Array.isArray(rawPack.staticExpressions)
    ? rawPack.staticExpressions.filter((expression) => expression && states[expression.state])
    : [];

  return {
    id,
    name,
    description,
    frame,
    columns,
    states,
    automaticActions,
    clickActions,
    staticExpressions,
    spritePath: publicAssetPath("characters", folderName, sprite),
    previewPath: publicAssetPath("characters", folderName, preview),
    absoluteSpritePath: path.join(CHARACTERS_DIR, folderName, sprite),
  };
}

function readCharacterPack(folderName) {
  if (!isSafeAssetName(folderName)) return null;
  const manifestPath = path.join(CHARACTERS_DIR, folderName, "character.json");
  try {
    const rawPack = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const pack = normalizeCharacterPack(rawPack, folderName);
    if (!pack.states.idle) return null;
    return pack;
  } catch {
    return null;
  }
}

function listCharacterPacks() {
  try {
    return fs.readdirSync(CHARACTERS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => readCharacterPack(entry.name))
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

function getCharacterPack(characterId = settings.characterId) {
  const packs = listCharacterPacks();
  return packs.find((pack) => pack.id === characterId) || packs[0] || null;
}

function publicSettings() {
  const { apiKey, ...assistant } = settings.assistant || DEFAULT_SETTINGS.assistant;
  const { apiKey: ttsApiKey, ...tts } = settings.tts || DEFAULT_SETTINGS.tts;
  return {
    ...settings,
    assistant: {
      ...assistant,
      hasApiKey: Boolean(apiKey),
    },
    tts: {
      ...tts,
      hasApiKey: Boolean(ttsApiKey),
    },
  };
}

function appState() {
  return {
    resolvedLanguage: "zh-CN",
    settings: publicSettings(),
    characters: listCharacterPacks().map(({ absoluteSpritePath, ...pack }) => pack),
    activeCharacter: (() => {
      const pack = getCharacterPack();
      if (!pack) return null;
      const { absoluteSpritePath, ...publicPack } = pack;
      return publicPack;
    })(),
  };
}

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

function readSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
    parsed.assistant = {
      ...(parsed.assistant || {}),
      apiKey: readStoredApiKey(parsed.assistant || {}),
    };
    parsed.tts = {
      ...(parsed.tts || {}),
      apiKey: readStoredApiKey(parsed.tts || {}),
    };
    settings = normalizeSettings(parsed);
  } catch {
    settings = normalizeSettings(DEFAULT_SETTINGS);
  }
}

function writeSettings() {
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(settingsForStorage(), null, 2));
}

function readStoredApiKey(rawAssistant) {
  if (typeof rawAssistant.apiKeyEnc === "string" && rawAssistant.apiKeyEnc) {
    try {
      return safeStorage.decryptString(Buffer.from(rawAssistant.apiKeyEnc, "base64")).trim();
    } catch {
      return "";
    }
  }
  return typeof rawAssistant.apiKey === "string" ? rawAssistant.apiKey.trim() : "";
}

function settingsForStorage() {
  const stored = JSON.parse(JSON.stringify(settings));
  encryptStoredApiKey(stored.assistant);
  encryptStoredApiKey(stored.tts);
  return stored;
}

function encryptStoredApiKey(section) {
  if (!section) return;
  const apiKey = section.apiKey;
  delete section.apiKey;
  delete section.apiKeyEnc;
  if (apiKey && safeStorage.isEncryptionAvailable()) {
    section.apiKeyEnc = safeStorage.encryptString(apiKey).toString("base64");
  }
}

function normalizeSettings(nextSettings) {
  nextSettings = nextSettings || {};
  const assistant = normalizeAssistantSettings(nextSettings?.assistant);
  const tts = normalizeTtsSettings(nextSettings?.tts);
  const persona = normalizePersonaSettings(nextSettings?.persona);
  const requestedCharacterId = (
    typeof nextSettings.characterId === "string" && nextSettings.characterId.trim()
      ? nextSettings.characterId.trim()
      : DEFAULT_CHARACTER_ID
  );
  const characterId = getCharacterPack(requestedCharacterId)?.id || DEFAULT_CHARACTER_ID;
  const expressionMode = nextSettings.expressionMode === "clickOnly" ? "clickOnly" : "automatic";
  const scale = nearestScale(Number(nextSettings.scale) || 1);
  const alwaysOnTop = nextSettings.alwaysOnTop !== false;
  return {
    characterId,
    expressionMode,
    scale,
    alwaysOnTop,
    assistant,
    tts,
    persona,
  };
}

function activeLanguage() {
  return "zh-CN";
}

function t(key, variables = {}, nextSettings = settings) {
  return i18n.t(key, variables, activeLanguage(nextSettings));
}

function normalizeAssistantSettings(rawAssistant = {}) {
  const raw = { ...DEFAULT_SETTINGS.assistant, ...(rawAssistant || {}) };
  const baseUrl = normalizeBaseUrl(raw.baseUrl);
  const model = normalizeCompactText(raw.model, 100);
  const apiKey = typeof raw.apiKey === "string" ? raw.apiKey.trim() : "";
  const temperature = clampNumber(raw.temperature, 0, 2, DEFAULT_SETTINGS.assistant.temperature);
  const maxHistory = Math.round(clampNumber(raw.maxHistory, 2, 30, DEFAULT_SETTINGS.assistant.maxHistory));
  return { baseUrl, model, apiKey, temperature, maxHistory };
}

function normalizeTtsSettings(rawTts = {}) {
  const raw = { ...DEFAULT_SETTINGS.tts, ...(rawTts || {}) };
  const provider = ["none", "system", "gptsovits", "custom"].includes(raw.provider)
    ? raw.provider
    : (raw.enabled === true ? "system" : "none");
  const endpoint = normalizeOptionalUrl(raw.endpoint);
  const apiKey = typeof raw.apiKey === "string" ? raw.apiKey.trim() : "";
  const requestMode = raw.requestMode === "query" ? "query" : "json";
  const textLanguage = normalizeCompactText(raw.textLanguage, 16) || DEFAULT_SETTINGS.tts.textLanguage;
  const promptLanguage = normalizeCompactText(raw.promptLanguage, 16) || DEFAULT_SETTINGS.tts.promptLanguage;
  const promptText = normalizeLongText(raw.promptText, 1000);
  const referenceAudioPath = normalizeLongText(raw.referenceAudioPath, 1000);
  const textSplitMethod = normalizeCompactText(raw.textSplitMethod, 32) || DEFAULT_SETTINGS.tts.textSplitMethod;
  const mediaType = ["wav", "ogg", "aac", "raw", "mp3"].includes(raw.mediaType)
    ? raw.mediaType
    : DEFAULT_SETTINGS.tts.mediaType;
  const customBodyTemplate = normalizeLongText(
    raw.customBodyTemplate,
    4000,
  ) || DEFAULT_SETTINGS.tts.customBodyTemplate;
  return {
    enabled: provider !== "none" && raw.enabled !== false,
    provider,
    voiceName: normalizeCompactText(raw.voiceName, 160),
    rate: clampNumber(raw.rate, 0.5, 1.8, DEFAULT_SETTINGS.tts.rate),
    pitch: clampNumber(raw.pitch, 0.5, 1.8, DEFAULT_SETTINGS.tts.pitch),
    endpoint,
    apiKey,
    requestMode,
    textLanguage,
    promptLanguage,
    promptText,
    referenceAudioPath,
    textSplitMethod,
    mediaType,
    customBodyTemplate,
  };
}

function normalizePersonaSettings(rawPersona = {}) {
  const raw = { ...DEFAULT_SETTINGS.persona, ...(rawPersona || {}) };
  return {
    setupDone: raw.setupDone === true,
    name: normalizeCompactText(raw.name, 80),
    personality: normalizeLongText(raw.personality, 1200),
    speakingStyle: normalizeLongText(raw.speakingStyle, 1200),
    background: normalizeLongText(raw.background, 1600),
    extraRules: normalizeLongText(raw.extraRules, 1600),
  };
}

function normalizeBaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

function normalizeOptionalUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return url.toString();
  } catch {
    return "";
  }
}

function normalizeCompactText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function normalizeLongText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

function clampNumber(value, min, max, fallback) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return clamp(numeric, min, max);
}

function nearestScale(scale) {
  return SIZE_PRESETS.reduce((best, value) => (
    Math.abs(value - scale) < Math.abs(best - scale) ? value : best
  ), 1);
}

function displaySize(scale = settings.scale) {
  return {
    width: Math.max(MIN_BUBBLE_WIDTH, Math.round(BASE_SIZE.width * scale)),
    height: Math.round(BASE_SIZE.height * scale) + BUBBLE_HEIGHT,
  };
}

function applyWindowSize(keepCenter = true) {
  if (!mainWindow) return;
  const nextSize = displaySize();
  const bounds = mainWindow.getBounds();
  const x = keepCenter ? Math.round(bounds.x + bounds.width / 2 - nextSize.width / 2) : bounds.x;
  const y = bounds.y;
  mainWindow.setBounds({ x, y, ...nextSize }, true);
}

function createWindow() {
  readSettings();
  const size = displaySize();
  const primary = screen.getPrimaryDisplay().workArea;
  mainWindow = new BrowserWindow({
    width: size.width,
    height: size.height,
    x: Math.round(primary.x + primary.width - size.width - 72),
    y: Math.round(primary.y + primary.height - size.height - 72),
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    skipTaskbar: true,
    show: false,
    backgroundColor: "#00000000",
    alwaysOnTop: settings.alwaysOnTop,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.loadFile(path.join(__dirname, "index.html"));
  mainWindow.once("ready-to-show", () => mainWindow.showInactive());
}

function createChatWindow() {
  if (chatWindow && !chatWindow.isDestroyed()) {
    chatWindow.show();
    chatWindow.focus();
    return;
  }

  const primary = screen.getPrimaryDisplay().workArea;
  chatWindow = new BrowserWindow({
    width: 360,
    height: 460,
    minWidth: 320,
    minHeight: 360,
    x: Math.round(primary.x + primary.width - 420),
    y: Math.round(primary.y + primary.height - 560),
    title: t("window.chatTitle"),
    show: false,
    backgroundColor: "#f6f7f9",
    alwaysOnTop: settings.alwaysOnTop,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  chatWindow.loadFile(path.join(__dirname, "chat.html"));
  chatWindow.once("ready-to-show", () => chatWindow.show());
  chatWindow.on("closed", () => {
    chatWindow = null;
  });
}

function createQuickChatWindow() {
  if (quickChatWindow && !quickChatWindow.isDestroyed()) {
    quickChatWindow.show();
    quickChatWindow.focus();
    return;
  }

  const primary = screen.getPrimaryDisplay().workArea;
  quickChatWindow = new BrowserWindow({
    width: 380,
    height: 86,
    minWidth: 320,
    minHeight: 76,
    x: Math.round(primary.x + primary.width - 452),
    y: Math.round(primary.y + primary.height - 186),
    title: t("window.quickChatTitle"),
    frame: false,
    resizable: false,
    show: false,
    backgroundColor: "#00000000",
    transparent: true,
    alwaysOnTop: settings.alwaysOnTop,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  quickChatWindow.loadFile(path.join(__dirname, "quick-chat.html"));
  quickChatWindow.once("ready-to-show", () => quickChatWindow.show());
  quickChatWindow.on("closed", () => {
    quickChatWindow = null;
  });
}

function createCompanionSettingsWindow() {
  if (companionSettingsWindow && !companionSettingsWindow.isDestroyed()) {
    companionSettingsWindow.show();
    companionSettingsWindow.focus();
    return;
  }

  companionSettingsWindow = new BrowserWindow({
    width: 620,
    height: 720,
    minWidth: 560,
    minHeight: 620,
    title: t("window.settingsTitle"),
    show: false,
    backgroundColor: "#f6f7f9",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  companionSettingsWindow.loadFile(path.join(__dirname, "settings.html"));
  companionSettingsWindow.once("ready-to-show", () => companionSettingsWindow.show());
  companionSettingsWindow.on("closed", () => {
    companionSettingsWindow = null;
  });
}

function createProductivityWindow() {
  if (productivityWindow && !productivityWindow.isDestroyed()) {
    productivityWindow.show();
    productivityWindow.focus();
    return;
  }

  const primary = screen.getPrimaryDisplay().workArea;
  productivityWindow = new BrowserWindow({
    width: 500,
    height: 680,
    minWidth: 460,
    minHeight: 620,
    x: Math.max(primary.x + 16, Math.round(primary.x + primary.width - 560)),
    y: Math.max(primary.y + 16, Math.round(primary.y + primary.height - 740)),
    title: "专注与提醒",
    show: false,
    backgroundColor: "#f5f1ea",
    alwaysOnTop: settings.alwaysOnTop,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const documentUrl = pathToFileURL(path.join(__dirname, "productivity.html")).href;
  productivityWindow.webContents.on("will-navigate", (event, nextUrl) => {
    if (nextUrl !== documentUrl) event.preventDefault();
  });
  productivityWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  productivityWindow.loadURL(documentUrl);
  productivityWindow.once("ready-to-show", () => productivityWindow.show());
  productivityWindow.on("closed", () => {
    productivityWindow = null;
  });
}

function productivityPath() {
  return path.join(app.getPath("userData"), "productivity.json");
}

function productivitySnapshot() {
  return productivityService.snapshot();
}

function sendProductivityState() {
  if (!productivityWindow || productivityWindow.isDestroyed()) return;
  productivityWindow.webContents.send("productivity-state-updated", productivitySnapshot());
}

function initializeProductivity() {
  productivityService = new ProductivityService(new ProductivityStore(productivityPath()));
}

function checkAlarmCompletion() {
  try {
    const result = productivityService.checkAlarmCompletion();
    if (!result.completed) return false;
    sendProductivityState();
    notify("倒计时结束", "时间到了。", "waving");
    return true;
  } catch (error) {
    console.error("倒计时完成状态保存失败：", error);
    return false;
  }
}

function startProductivityTicker() {
  clearInterval(productivityTicker);
  const start = () => {
    checkAlarmCompletion();
    productivityTicker = setInterval(() => {
      checkAlarmCompletion();
      sendProductivityState();
    }, 500);
  };
  if (mainWindow.webContents.isLoadingMainFrame()) {
    mainWindow.webContents.once("did-finish-load", start);
  } else {
    start();
  }
}

function assertProductivitySender(event) {
  const senderUrl = event.senderFrame?.url || event.sender?.getURL?.() || "";
  const expectedUrl = pathToFileURL(path.join(__dirname, "productivity.html")).href;
  const isExpectedWindow = (
    productivityWindow
    && !productivityWindow.isDestroyed()
    && event.sender === productivityWindow.webContents
    && senderUrl === expectedUrl
  );
  if (isExpectedWindow) return;
  throw new Error("此操作只能从“专注与提醒”窗口发起");
}

function handleProductivityAction(event, action, payload = {}) {
  assertProductivitySender(event);
  if (action === "test-notification") {
    const systemNotificationSent = notify("通知测试", "桌宠通知工作正常。", "waving");
    return { ...productivitySnapshot(), systemNotificationSent };
  }

  const result = productivityService.dispatch(action, payload);
  sendProductivityState();
  if (result.effects.focusFinishedMs > 0) {
    notify(
      "专注已记录",
      `本次专注 ${formatClock(result.effects.focusFinishedMs)}，已加入累计时间。`,
      "waving",
    );
  }
  return result.snapshot;
}

function maybeShowInitialPersonaSettings() {
  if (settings.persona?.setupDone) return;
  setTimeout(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    createCompanionSettingsWindow();
  }, 900);
}

function updateSettings(patch) {
  const nextSettings = {
    ...settings,
    ...(patch || {}),
    assistant: {
      ...(settings.assistant || DEFAULT_SETTINGS.assistant),
      ...((patch && patch.assistant) || {}),
    },
    tts: {
      ...(settings.tts || DEFAULT_SETTINGS.tts),
      ...((patch && patch.tts) || {}),
    },
    persona: {
      ...(settings.persona || DEFAULT_SETTINGS.persona),
      ...((patch && patch.persona) || {}),
    },
  };
  settings = normalizeSettings(nextSettings);
  writeSettings();
  if (mainWindow) {
    mainWindow.setAlwaysOnTop(settings.alwaysOnTop);
    applyWindowSize();
    mainWindow.webContents.send("app-state-updated", appState());
  }
  if (chatWindow && !chatWindow.isDestroyed()) {
    chatWindow.setAlwaysOnTop(settings.alwaysOnTop);
    chatWindow.setTitle(t("window.chatTitle"));
    chatWindow.webContents.send("chat-state-updated", chatState());
  }
  if (quickChatWindow && !quickChatWindow.isDestroyed()) {
    quickChatWindow.setAlwaysOnTop(settings.alwaysOnTop);
    quickChatWindow.setTitle(t("window.quickChatTitle"));
    quickChatWindow.webContents.send("chat-state-updated", chatState());
  }
  if (companionSettingsWindow && !companionSettingsWindow.isDestroyed()) {
    companionSettingsWindow.setTitle(t("window.settingsTitle"));
    companionSettingsWindow.webContents.send("chat-state-updated", chatState());
  }
  if (productivityWindow && !productivityWindow.isDestroyed()) {
    productivityWindow.setAlwaysOnTop(settings.alwaysOnTop);
  }
  setApplicationMenu();
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function sendPetMessage(text, action = "waving", options = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("pet-message", { text, action, ...options });
}

function notify(title, body, action) {
  sendPetMessage(body || title, action);
  if (!Notification.isSupported()) return false;
  try {
    new Notification({ title, body, silent: true }).show();
    return true;
  } catch {
    return false;
  }
}

function publicChatConfig() {
  const { apiKey, ...assistant } = settings.assistant || DEFAULT_SETTINGS.assistant;
  const { apiKey: ttsApiKey, ...tts } = settings.tts || DEFAULT_SETTINGS.tts;
  return {
    characterId: settings.characterId,
    resolvedLanguage: "zh-CN",
    assistant: {
      ...assistant,
      hasApiKey: Boolean(apiKey),
      canPersistApiKey: safeStorage.isEncryptionAvailable(),
    },
    tts: {
      ...tts,
      hasApiKey: Boolean(ttsApiKey),
      canPersistApiKey: safeStorage.isEncryptionAvailable(),
    },
    persona: { ...(settings.persona || DEFAULT_SETTINGS.persona) },
  };
}

function publicChatHistory() {
  return chatHistory.map((message) => ({ ...message }));
}

function applyChatConfigPatch(patch = {}) {
  const assistantPatch = { ...(patch.assistant || {}) };
  if (assistantPatch.apiKey === undefined) {
    delete assistantPatch.apiKey;
  }
  const ttsPatch = { ...(patch.tts || {}) };
  if (ttsPatch.apiKey === undefined) {
    delete ttsPatch.apiKey;
  }
  if (ttsPatch.provider && ttsPatch.enabled === undefined) {
    ttsPatch.enabled = ttsPatch.provider !== "none";
  }
  const settingsPatch = {
    ...(patch.characterId !== undefined ? { characterId: patch.characterId } : {}),
    assistant: assistantPatch,
    tts: ttsPatch,
    persona: { ...(patch.persona || {}), setupDone: true },
  };
  updateSettings(settingsPatch);
  return publicChatConfig();
}

function settingsFromChatConfigPatch(patch = {}) {
  const assistantPatch = { ...(patch.assistant || {}) };
  if (assistantPatch.apiKey === undefined) delete assistantPatch.apiKey;
  const ttsPatch = { ...(patch.tts || {}) };
  if (ttsPatch.apiKey === undefined) delete ttsPatch.apiKey;
  if (ttsPatch.provider && ttsPatch.enabled === undefined) {
    ttsPatch.enabled = ttsPatch.provider !== "none";
  }
  return normalizeSettings({
    ...settings,
    ...(patch.characterId !== undefined ? { characterId: patch.characterId } : {}),
    assistant: {
      ...(settings.assistant || DEFAULT_SETTINGS.assistant),
      ...assistantPatch,
    },
    tts: {
      ...(settings.tts || DEFAULT_SETTINGS.tts),
      ...ttsPatch,
    },
    persona: {
      ...(settings.persona || DEFAULT_SETTINGS.persona),
      ...(patch.persona || {}),
      setupDone: true,
    },
  });
}

function addChatMessage(role, content) {
  const message = {
    role,
    content,
    createdAt: Date.now(),
  };
  chatHistory.push(message);
  if (chatHistory.length > 80) {
    chatHistory = chatHistory.slice(-80);
  }
  return message;
}

function chatState() {
  const characters = listCharacterPacks().map((pack) => ({
    id: pack.id,
    name: pack.name,
    description: pack.description,
    previewPath: pack.previewPath,
    spritePath: pack.spritePath,
    stateCount: Object.keys(pack.states || {}).length,
    automaticActionCount: pack.automaticActions.length,
    clickActionCount: pack.clickActions.length,
  }));
  return {
    resolvedLanguage: "zh-CN",
    config: publicChatConfig(),
    history: publicChatHistory(),
    characters,
    character: (() => {
      const pack = getCharacterPack();
      return pack ? {
        id: pack.id,
        name: pack.name,
        description: pack.description,
        previewPath: pack.previewPath,
      } : null;
    })(),
  };
}

function cleanUserMessage(text) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, 1200);
}

function compactAssistantReply(text) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, 1600);
}

function llmEndpoint(baseUrl) {
  const cleanBaseUrl = baseUrl.replace(/\/+$/, "");
  return cleanBaseUrl.endsWith("/chat/completions")
    ? cleanBaseUrl
    : `${cleanBaseUrl}/chat/completions`;
}

function activeCharacterStyle() {
  const pack = getCharacterPack();
  if (!pack) return t("prompt.defaultStyle");
  if (pack.id === "luna") {
    return t("prompt.lunaStyle");
  }
  return t("prompt.defaultStyle");
}

function personaInstruction() {
  const pack = getCharacterPack();
  const persona = settings.persona || DEFAULT_SETTINGS.persona;
  const characterName = persona.name || pack?.name || "Desktop Pet";
  const personaLines = [
    persona.personality ? t("prompt.personality", { text: persona.personality }) : "",
    persona.speakingStyle ? t("prompt.speakingStyle", { text: persona.speakingStyle }) : "",
    persona.background ? t("prompt.background", { text: persona.background }) : "",
    persona.extraRules ? t("prompt.extraRules", { text: persona.extraRules }) : "",
  ].filter(Boolean);
  return [
    t("prompt.role", { name: characterName }),
    personaLines.length ? personaLines.join("\n") : t("prompt.characterStyle", { style: activeCharacterStyle() }),
    t("prompt.defaultLanguage"),
    t("prompt.privacy"),
  ].join("\n");
}

function llmMessagesFor(userText) {
  const maxHistory = settings.assistant.maxHistory || DEFAULT_SETTINGS.assistant.maxHistory;
  const history = chatHistory
    .slice(-maxHistory)
    .map((message) => ({
      role: message.role,
      content: message.content,
    }));
  return [
    { role: "system", content: personaInstruction() },
    ...history,
    { role: "user", content: userText },
  ];
}

function pickAvailableAction(candidates, fallback = "waving") {
  const states = getCharacterPack()?.states || {};
  return candidates.find((stateName) => states[stateName]) || (states[fallback] ? fallback : "idle");
}

function inferPetAction(userText, replyText) {
  const text = `${userText} ${replyText}`;
  if (/谢谢|感谢|开心|哈哈|喜欢|太好|可爱|棒|好耶|nice|thanks|thank you|happy|cute|great|ありがとう|嬉しい|かわいい|すごい/i.test(text)) {
    return pickAvailableAction(["happy", "waving", "jumping"]);
  }
  if (/害羞|脸红|不好意思|嘴硬|傲娇|哼|才不是|shy|blush|tsundere|hmph|照れ|恥ずかしい|ツンデレ|ふん/i.test(text)) {
    return pickAvailableAction(["tsundereEmbarrassed", "shy", "happy", "waving"]);
  }
  if (/生气|烦|不满|讨厌|笨|错了|失败|坏了|报错|angry|annoyed|error|failed|broken|bug|怒|失敗|エラー|壊れ/i.test(text)) {
    return pickAvailableAction(["tsundereAnnoyed", "failed", "review"]);
  }
  if (/想一想|为什么|怎么|如何|问题|代码|修|做|分析|解释|why|how|question|code|fix|analyze|explain|なぜ|どう|質問|コード|修正|説明|\?|\？/i.test(text)) {
    return pickAvailableAction(["review", "tsundereProud", "waving"]);
  }
  return pickAvailableAction(["tsundereProud", "waving", "idle"]);
}

function bubblePreview(text) {
  const cleanText = String(text || "").replace(/\s+/g, " ").trim();
  return cleanText.length > 180 ? `${cleanText.slice(0, 178)}...` : cleanText;
}

async function requestAssistantReply(userText) {
  const assistant = settings.assistant || DEFAULT_SETTINGS.assistant;
  if (!assistant.baseUrl || !assistant.model) {
    return {
      reply: t("assistant.noConfig"),
      action: "review",
      ok: false,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const headers = { "Content-Type": "application/json" };
    if (assistant.apiKey) {
      headers.Authorization = `Bearer ${assistant.apiKey}`;
    }
    const response = await fetch(llmEndpoint(assistant.baseUrl), {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: assistant.model,
        messages: llmMessagesFor(userText),
        temperature: assistant.temperature,
        stream: false,
      }),
    });

    if (!response.ok) {
      const detail = await responseErrorText(response);
      return {
        reply: t("assistant.statusError", {
          status: response.status,
          detail: detail ? `: ${detail}` : "",
        }),
        action: pickAvailableAction(["failed", "review"]),
        ok: false,
      };
    }

    const data = await response.json();
    const reply = compactAssistantReply(data?.choices?.[0]?.message?.content);
    if (!reply) {
      return {
        reply: t("assistant.empty"),
        action: pickAvailableAction(["failed", "review"]),
        ok: false,
      };
    }

    return {
      reply,
      action: inferPetAction(userText, reply),
      ok: true,
    };
  } catch (error) {
    const timeoutMessage = error?.name === "AbortError" ? t("assistant.timeout") : t("assistant.unreachable");
    return {
      reply: t("assistant.checkService", { message: timeoutMessage }),
      action: pickAvailableAction(["failed", "review"]),
      ok: false,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function testAssistantConnection(_event, patch = {}) {
  const candidate = settingsFromChatConfigPatch(patch);
  const assistant = candidate.assistant || DEFAULT_SETTINGS.assistant;
  if (!assistant.baseUrl || !assistant.model) {
    return { ok: false, message: t("assistant.test.missing", {}, candidate) };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const headers = { "Content-Type": "application/json" };
    if (assistant.apiKey) headers.Authorization = `Bearer ${assistant.apiKey}`;
    const response = await fetch(llmEndpoint(assistant.baseUrl), {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: assistant.model,
        messages: [
          { role: "system", content: t("assistant.test.system", {}, candidate) },
          { role: "user", content: t("assistant.test.user", {}, candidate) },
        ],
        temperature: 0,
        stream: false,
      }),
    });
    if (!response.ok) {
      const detail = await responseErrorText(response);
      return {
        ok: false,
        message: t("assistant.test.statusError", {
          status: response.status,
          detail: detail ? `: ${detail}` : "",
        }, candidate),
      };
    }
    const data = await response.json();
    const preview = compactAssistantReply(data?.choices?.[0]?.message?.content).slice(0, 80);
    if (!preview) return { ok: false, message: t("assistant.test.empty", {}, candidate) };
    return { ok: true, message: t("assistant.test.success", { preview }, candidate) };
  } catch (error) {
    const message = error?.name === "AbortError"
      ? t("assistant.test.timeout", {}, candidate)
      : t("assistant.test.failed", {}, candidate);
    return { ok: false, message };
  } finally {
    clearTimeout(timeout);
  }
}

async function testTtsConnection(_event, patch = {}) {
  const candidate = settingsFromChatConfigPatch(patch);
  const tts = candidate.tts || DEFAULT_SETTINGS.tts;
  if (!tts.enabled || tts.provider === "none") {
    return { ok: false, message: t("tts.test.off", {}, candidate) };
  }
  if (tts.provider === "system") {
    return { ok: true, message: t("tts.test.systemReady", {}, candidate) };
  }
  if (tts.provider === "gptsovits" && !tts.referenceAudioPath) {
    return { ok: false, message: t("tts.test.needReference", {}, candidate) };
  }
  const result = await synthesizeSpeechWithSettings(t("settings.tts.testText", {}, candidate), candidate);
  if (!result.ok) {
    return { ok: false, message: t("tts.test.failed", { error: result.error || "unknown_error" }, candidate) };
  }
  return {
    ok: true,
    message: t("tts.test.success", {}, candidate),
    audioDataUrl: result.audioDataUrl,
  };
}

async function sendChatMessage(_event, rawText) {
  const text = cleanUserMessage(rawText);
  if (!text) {
    return { ok: false, error: "empty_message", history: publicChatHistory() };
  }

  sendPetMessage(t("pet.thinking"), pickAvailableAction(["review", "tsundereProud", "waving"]), { speak: false });
  const result = await requestAssistantReply(text);
  addChatMessage("user", text);
  const assistantMessage = addChatMessage("assistant", result.reply);
  sendPetMessage(result.reply, result.action, {
    speak: true,
    bubbleText: bubblePreview(result.reply),
  });
  return {
    ok: result.ok,
    action: result.action,
    message: assistantMessage,
    history: publicChatHistory(),
  };
}

function clearChatHistory() {
  chatHistory = [];
  return publicChatHistory();
}

function ttsEndpoint(tts = settings.tts || DEFAULT_SETTINGS.tts) {
  if (tts.provider === "gptsovits") {
    return tts.endpoint || "http://127.0.0.1:9880/tts";
  }
  return tts.endpoint;
}

function interpolateTemplate(template, text) {
  const escapedText = text
    .replace(/\\/g, "\\\\")
    .replace(/"/g, "\\\"")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r");
  return template.replaceAll("{{text}}", escapedText);
}

function gptSovitsPayload(text, tts = settings.tts || DEFAULT_SETTINGS.tts) {
  return {
    text,
    text_lang: tts.textLanguage || "zh",
    ref_audio_path: tts.referenceAudioPath || "",
    prompt_text: tts.promptText || "",
    prompt_lang: tts.promptLanguage || "zh",
    media_type: tts.mediaType || "wav",
    text_split_method: tts.textSplitMethod || "cut5",
    batch_size: 1,
    speed_factor: tts.rate || 1,
    streaming_mode: false,
  };
}

function appendQuery(url, params) {
  const nextUrl = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      nextUrl.searchParams.set(key, String(value));
    }
  }
  return nextUrl.toString();
}

function audioContentType(response, provider, tts = settings.tts || DEFAULT_SETTINGS.tts) {
  const contentType = response.headers.get("content-type");
  if (contentType && contentType.includes("audio/")) return contentType.split(";")[0];
  if (provider === "gptsovits") return `audio/${tts.mediaType || "wav"}`;
  return contentType || "audio/mpeg";
}

async function audioDataFromResponse(response, provider, tts = settings.tts || DEFAULT_SETTINGS.tts) {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const data = await response.json();
    const audioValue = data.audioDataUrl || data.audio_url || data.url || data.audio || data.audio_base64;
    if (!audioValue) return null;
    if (typeof audioValue === "string" && audioValue.startsWith("data:")) {
      return audioValue;
    }
    if (typeof audioValue === "string" && /^https?:\/\//.test(audioValue)) {
      const audioResponse = await fetch(audioValue);
      if (!audioResponse.ok) return null;
      const audioBuffer = Buffer.from(await audioResponse.arrayBuffer());
      return `data:${audioContentType(audioResponse, provider, tts)};base64,${audioBuffer.toString("base64")}`;
    }
    if (typeof audioValue === "string") {
      const mediaType = provider === "gptsovits" ? tts.mediaType : "mpeg";
      return `data:audio/${mediaType || "mpeg"};base64,${audioValue}`;
    }
    return null;
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length) return null;
  return `data:${audioContentType(response, provider, tts)};base64,${buffer.toString("base64")}`;
}

async function responseErrorText(response) {
  try {
    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = await response.json();
      const message = data.message || data.error || data.Exception || JSON.stringify(data);
      return String(message).replace(/\s+/g, " ").slice(0, 160);
    }
    return (await response.text()).replace(/\s+/g, " ").slice(0, 160);
  } catch {
    return "";
  }
}

async function synthesizeSpeechWithSettings(rawText, nextSettings = settings) {
  const text = compactAssistantReply(rawText).slice(0, 800);
  const tts = nextSettings.tts || DEFAULT_SETTINGS.tts;
  if (!text || !tts.enabled || ["none", "system"].includes(tts.provider)) {
    return { ok: false, skipped: true };
  }

  const endpoint = ttsEndpoint(tts);
  if (!endpoint) {
    return { ok: false, error: "missing_tts_endpoint" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const headers = {};
    if (tts.apiKey) headers.Authorization = `Bearer ${tts.apiKey}`;
    let url = endpoint;
    let requestOptions = {
      method: "POST",
      headers,
      signal: controller.signal,
    };

    if (tts.provider === "gptsovits") {
      const payload = gptSovitsPayload(text, tts);
      if (tts.requestMode === "query") {
        url = appendQuery(endpoint, payload);
        requestOptions = { method: "GET", headers, signal: controller.signal };
      } else {
        requestOptions.headers = { ...headers, "Content-Type": "application/json" };
        requestOptions.body = JSON.stringify(payload);
      }
    } else {
      requestOptions.headers = { ...headers, "Content-Type": "application/json" };
      requestOptions.body = interpolateTemplate(tts.customBodyTemplate, text);
    }

    const response = await fetch(url, requestOptions);
    if (!response.ok) {
      const detail = await responseErrorText(response);
      return { ok: false, error: detail ? `tts_status_${response.status}: ${detail}` : `tts_status_${response.status}` };
    }
    const audioDataUrl = await audioDataFromResponse(response, tts.provider, tts);
    if (!audioDataUrl) return { ok: false, error: "empty_audio" };
    return { ok: true, audioDataUrl };
  } catch (error) {
    return { ok: false, error: error?.name === "AbortError" ? "tts_timeout" : "tts_request_failed" };
  } finally {
    clearTimeout(timeout);
  }
}

async function synthesizeSpeech(_event, rawText) {
  return synthesizeSpeechWithSettings(rawText, settings);
}

function showContextMenu() {
  const characterItems = listCharacterPacks().map((character) => ({
    label: character.name,
    type: "radio",
    checked: settings.characterId === character.id,
    click: () => updateSettings({ characterId: character.id }),
  }));

  const scaleItems = SIZE_PRESETS.map((scale) => ({
    label: `${Math.round(scale * 100)}%`,
    type: "radio",
    checked: Math.abs(settings.scale - scale) < 0.01,
    click: () => updateSettings({ scale }),
  }));

  const menu = Menu.buildFromTemplate([
    {
      label: t("menu.character"),
      enabled: characterItems.length > 0,
      submenu: characterItems,
    },
    {
      label: t("menu.expressionMode"),
      submenu: [
        {
          label: t("menu.automaticExpression"),
          type: "radio",
          checked: settings.expressionMode === "automatic",
          click: () => updateSettings({ expressionMode: "automatic" }),
        },
        {
          label: t("menu.clickExpression"),
          type: "radio",
          checked: settings.expressionMode === "clickOnly",
          click: () => updateSettings({ expressionMode: "clickOnly" }),
        },
      ],
    },
    {
      label: t("menu.size"),
      submenu: scaleItems,
    },
    {
      label: t("menu.alwaysOnTop"),
      type: "checkbox",
      checked: settings.alwaysOnTop,
      click: (item) => updateSettings({ alwaysOnTop: item.checked }),
    },
    {
      label: "专注与提醒",
      click: createProductivityWindow,
    },
    {
      label: t("menu.chat"),
      submenu: [
        { label: t("menu.quickInput"), click: createQuickChatWindow },
        { label: t("menu.fullChat"), click: createChatWindow },
        { label: t("menu.chatSettings"), click: createCompanionSettingsWindow },
      ],
    },
    { type: "separator" },
    { label: t("menu.resetPosition"), click: resetPosition },
    { label: t("menu.quit"), accelerator: "CommandOrControl+Q", click: () => app.quit() },
  ]);

  menu.popup({ window: mainWindow });
}

function resetPosition() {
  if (!mainWindow) return;
  const size = displaySize();
  const primary = screen.getPrimaryDisplay().workArea;
  mainWindow.setBounds({
    width: size.width,
    height: size.height,
    x: Math.round(primary.x + primary.width - size.width - 72),
    y: Math.round(primary.y + primary.height - size.height - 72),
  }, true);
}

function beginDrag() {
  if (!mainWindow) return;
  dragSnapshot = {
    pointer: screen.getCursorScreenPoint(),
    bounds: mainWindow.getBounds(),
  };
}

function moveDrag() {
  if (!mainWindow || !dragSnapshot) return { dx: 0, dy: 0 };
  const pointer = screen.getCursorScreenPoint();
  const dx = pointer.x - dragSnapshot.pointer.x;
  const dy = pointer.y - dragSnapshot.pointer.y;
  mainWindow.setPosition(
    Math.round(dragSnapshot.bounds.x + dx),
    Math.round(dragSnapshot.bounds.y + dy),
    false,
  );
  return { dx, dy };
}

function endDrag() {
  dragSnapshot = null;
}

function iconImage() {
  const sprite = getCharacterPack()?.absoluteSpritePath || "";
  return nativeImage.createFromPath(sprite).resize({ width: 32, height: 32 });
}

function setApplicationMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: t("app.name"),
      submenu: [
        { label: t("menu.quickInput"), accelerator: "CommandOrControl+Shift+Space", click: createQuickChatWindow },
        { label: t("menu.fullChat"), accelerator: "CommandOrControl+Shift+C", click: createChatWindow },
        { label: t("menu.chatSettings"), click: createCompanionSettingsWindow },
        { type: "separator" },
        { label: t("menu.quit"), accelerator: "CommandOrControl+Q", click: () => app.quit() },
      ],
    },
  ]));
}

app.whenReady().then(() => {
  app.setName(t("app.name"));
  initializeProductivity();
  createWindow();

  ipcMain.handle("get-app-state", () => appState());
  ipcMain.handle("get-chat-state", () => chatState());
  ipcMain.handle("save-chat-config", (_event, patch) => applyChatConfigPatch(patch));
  ipcMain.handle("test-assistant-connection", testAssistantConnection);
  ipcMain.handle("test-tts-connection", testTtsConnection);
  ipcMain.handle("send-chat-message", sendChatMessage);
  ipcMain.handle("clear-chat-history", clearChatHistory);
  ipcMain.handle("synthesize-speech", synthesizeSpeech);
  ipcMain.handle("get-productivity-state", (event) => {
    assertProductivitySender(event);
    return productivitySnapshot();
  });
  ipcMain.handle("productivity-action", handleProductivityAction);
  ipcMain.on("set-settings", (_event, patch) => updateSettings(patch));
  ipcMain.on("open-chat-window", createChatWindow);
  ipcMain.on("open-quick-chat-window", createQuickChatWindow);
  ipcMain.on("open-companion-settings", createCompanionSettingsWindow);
  ipcMain.on("open-productivity-window", createProductivityWindow);
  ipcMain.on("show-context-menu", showContextMenu);
  ipcMain.on("drag-start", beginDrag);
  ipcMain.handle("drag-move", moveDrag);
  ipcMain.on("drag-end", endDrag);

  if (process.platform === "darwin") {
    app.dock.hide();
  }

  setApplicationMenu();

  try {
    mainWindow.setIcon?.(iconImage());
  } catch {
    // Window icons are platform-dependent; failing to set one should not block the pet.
  }

  startProductivityTicker();
  maybeShowInitialPersonaSettings();
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => clearInterval(productivityTicker));
