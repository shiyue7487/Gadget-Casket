import {
  chat,
  chat_metadata,
  characters,
  this_chid,
  eventSource,
  event_types,
  getCurrentChatId,
  getRequestHeaders,
  saveSettingsDebounced,
  saveChatConditional,
  sendMessageAsUser,
  updateMessageBlock,
} from "/script.js";
import { extension_settings, extensionTypes, saveMetadataDebounced } from "/scripts/extensions.js";
import { executeSlashCommandsWithOptions } from "/scripts/slash-commands.js";
import { SlashCommandParser } from "/scripts/slash-commands/SlashCommandParser.js";
import { SlashCommand } from "/scripts/slash-commands/SlashCommand.js";
import { ARGUMENT_TYPE, SlashCommandArgument } from "/scripts/slash-commands/SlashCommandArgument.js";
import { hideChatMessageRange } from "/scripts/chats.js";
import { evalBoolean, getGlobalVariable, getLocalVariable } from "/scripts/variables.js";
import { getTokenCountAsync } from "/scripts/tokenizers.js";
import { power_user } from "/scripts/power-user.js";

const DISPLAY_NAME = "万物匣子";
const EXTENSION_ID = "third-party/Gadget-Casket";
const CURSOR_MARKER = "{{cursor}}";
const ACTIONS = {
  fill: "填入输入框",
  send: "发送并生成",
  quiet: "仅写入楼层",
  command: "执行指令",
};
const WRITE_MODES = {
  replace: "替换原文",
  cursor: "插入当前光标位置",
  end: "写到原文末尾",
  start: "写到原文开头",
};
const AUTOMATION_OPERATIONS = {
  command: "执行斜杠指令",
  userText: "追加到最近用户楼层",
  aiText: "追加到最近 AI 楼层",
};
const AUTOMATION_ONCE = {
  none: "按条件重复触发",
  chat: "每个聊天仅一次",
  character: "每个角色仅一次",
};
const VARIABLE_OPERATORS = {
  equals: "等于",
  contains: "包含",
  greater: "大于",
};
const AUTOMATION_LIMITS = { perEvent: 3, perMinute: 10, logs: 100, runs: 500 };
// 内置「心声 / 对话」通过酒馆原生 Quick Reply API（globalThis.quickReplyApi）注册：
// 独立 QR 组 disableSend + injectInput，点击后只把【心声】/【对话】填进输入框、不发送，
// 不再自造 #gc-promptbar 与自定义写入逻辑；用户可在原生 QR 设置里直接改或删。
const NATIVE_PROMPT_SET = "万物匣子·提示词";
const NATIVE_PROMPT_ITEMS = [
  { label: "心声", message: "【心声】" },
  { label: "对话", message: "【对话】" },
];
// 工具箱与提示词分开：工具可分别放在拓展栏、快捷回复、悬浮窗。
const TOOL_DEFS = [
  { id: "hideFloors", label: "隐藏楼层", icon: "fa-solid fa-eye-slash", title: "保留最近 N 层，隐藏更早楼层" },
  { id: "refreshTheme", label: "刷新主题", icon: "fa-solid fa-rotate", title: "重新应用当前酒馆主题与自定义 CSS" },
];
const TOOL_PLACEMENTS = { wand: "拓展栏", quick: "快捷回复", fab: "悬浮窗" };
// 匣子自己的入口只保留快捷回复与魔法棒两处，悬浮球仍由「启用悬浮条」单独控制。
const ENTRY_PLACEMENTS = { quick: "快捷回复", wand: "魔法棒" };
const AUTOMATION_TRIGGERS = {
  floor: "楼层倍数",
  userContains: "用户输入含关键词",
  userMissing: "用户输入不含关键词",
  aiContains: "AI 回复含关键词",
  aiMissing: "AI 回复不含关键词",
  userRegex: "用户输入正则匹配",
  aiRegex: "AI 回复正则匹配",
  beforeGenerate: "生成前（组装提示词前）",
  afterGenerate: "生成后（收到 AI 回复）",
  chatFloors: "上下文楼层达到",
  chatTokens: "上下文 Token 达到",
};
const DEFAULT_SETTINGS = {
  schemaVersion: 2,
  enabled: true,
  features: { quickReplies: true, tuck: true, fab: true },
  entries: { wand: true, qr: true, fab: true, mode: "fab" },
  wandTucked: [],
  wandHidden: [],
  qrTucked: [],
  qrModes: {},
  qrBindings: {},
  fabTucked: [],
  fabQr: [],
  fabHidden: [],
  trayItems: { plot: [], schedule: [] },
  fabMiniSize: 48,
  fabStyle: { autoSize: true, opacity: 88, blur: 8, theme: "auto" },
  quickReplies: { global: [], characters: {} },
  automations: { global: [], characters: {} },
  automationCharacterRuns: {},
  appearance: { hdAvatar: false, preserveColor: false },
  qrBar: { focusOnly: true },
  floorShortcut: { keep: 15, editBefore: false },
  toolPlacement: { hideFloors: "wand", refreshTheme: "wand" },
  entryPlacement: { quick: true, wand: false },
  seededDefaults: false,
};

let settings;
let initialized = false;
let selectedQuickAvatar = "";
let autoScope = "global";
let wandExpanded = { options: false, extensions: false };
let lastWandSignature = "";
let popAnchor = null;
let syncFrame = 0;
let imageFrame = 0;
let automationRunning = false;
let lastFloorToken = "";
let generationSequence = 0;
const batchSelections = { quick: new Set(), auto: new Set() };
const tableEditing = { fab: false, wand: false, qr: false };
const tableDrafts = { fab: null, wand: null, qr: null };
let tablePointer = null;
let suppressTableClickUntil = 0;

const byId = (id) => document.getElementById(id);
const asObject = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const makeId = () => globalThis.crypto?.randomUUID?.() || `gc-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

function normalizeQuick(item) {
  const source = asObject(item);
  return {
    id: String(source.id || makeId()),
    label: String(source.label || "未命名快捷输入"),
    content: String(source.content ?? ""),
    action: Object.hasOwn(ACTIONS, source.action) ? source.action : "fill",
    writeMode: Object.hasOwn(WRITE_MODES, source.writeMode) ? source.writeMode : "replace",
    showOnBar: source.showOnBar !== false,
    enabled: source.enabled !== false,
  };
}

function normalizeAutomation(item) {
  const source = asObject(item);
  return {
    id: String(source.id || makeId()),
    label: String(source.label || "未命名提示词"),
    every: Math.max(1, Math.floor(Number(source.every) || 3)),
    command: String(source.command ?? ""),
    countMode: source.countMode === "all" ? "all" : "ai",
    operation: Object.hasOwn(AUTOMATION_OPERATIONS, source.operation) ? source.operation : "command",
    trigger: Object.hasOwn(AUTOMATION_TRIGGERS, source.trigger) ? source.trigger : "floor",
    keyword: String(source.keyword ?? ""),
    threshold: Math.max(1, Math.floor(Number(source.threshold) || 10)),
    adjacent: source.adjacent !== false,
    once: Object.hasOwn(AUTOMATION_ONCE, source.once) ? source.once : "none",
    cooldown: Math.min(10000, Math.max(0, Math.floor(Number(source.cooldown) || 0))),
    variableScope: source.variableScope === "global" ? "global" : "local",
    variableName: String(source.variableName ?? ""),
    variableOperator: Object.hasOwn(VARIABLE_OPERATORS, source.variableOperator) ? source.variableOperator : "equals",
    variableValue: String(source.variableValue ?? ""),
    enabled: source.enabled === true,
  };
}

function normalizeCharacterMap(value, normalizer) {
  return Object.fromEntries(
    Object.entries(asObject(value))
      .filter(([, items]) => Array.isArray(items))
      .map(([avatar, items]) => [avatar, items.map(normalizer)]),
  );
}

function normalizeSettings(value) {
  const source = asObject(value);
  const entries = { ...DEFAULT_SETTINGS.entries, ...asObject(source.entries) };
  if (!["qr", "hidden", "fab"].includes(entries.mode)) entries.mode = "fab";
  entries.qr = true; // 原生 QR 默认合并进匣子，不再提供单独开关。
  const stringList = (value) => Array.isArray(value) ? value.filter((key) => typeof key === "string").map(String) : [];
  let fabTucked = stringList(source.fabTucked);
  let fabQr = stringList(source.fabQr);
  let fabHidden = stringList(source.fabHidden);
  // 旧版只有一种全局处理模式，首次升级时迁移成逐项模式。
  if (!Array.isArray(source.fabQr) && entries.mode === "qr") {
    fabQr = fabTucked;
    fabTucked = [];
  }
  if (!Array.isArray(source.fabHidden) && entries.mode === "hidden") {
    fabHidden = fabTucked;
    fabTucked = [];
  }
  // 悬浮条改造：旧的「收进胶囊」不再存在，统一迁到「收纳到 QR」。
  if (fabTucked.length) {
    fabQr = [...new Set([...fabQr, ...fabTucked])];
    fabTucked = [];
  }
  const globalQuick = Array.isArray(source.quickReplies?.global) ? source.quickReplies.global.map(normalizeQuick) : [];
  // dev.41 一次性迁移：旧版自造的内置「心声/对话」已改由原生 QR 组提供，清掉旧内置项。
  if (source.nativePromptQr !== true) {
    for (let i = globalQuick.length - 1; i >= 0; i--) {
      if (globalQuick[i].id === "builtin-heart" || globalQuick[i].id === "builtin-dialogue") globalQuick.splice(i, 1);
    }
  }
  return {
    schemaVersion: DEFAULT_SETTINGS.schemaVersion,
    enabled: source.enabled !== false,
    features: {
      quickReplies: source.features?.quickReplies !== false,
      tuck: source.features?.tuck !== false,
      fab: source.features?.fab !== false,
      capsule: source.features?.capsule !== false,
    },
    entries,
    wandTucked: Array.isArray(source.wandTucked)
      ? source.wandTucked.filter((item) => item && typeof item.key === "string").map((item) => ({ key: String(item.key), label: String(item.label || "") }))
      : [],
    wandHidden: stringList(source.wandHidden),
    qrTucked: stringList(source.qrTucked),
    qrModes: Object.fromEntries(Object.entries(asObject(source.qrModes)).filter(([, mode]) => ["show", "tuck", "hidden"].includes(mode)).map(([key, mode]) => [String(key), mode])),
    qrBindings: Object.fromEntries(Object.entries(asObject(source.qrBindings)).filter(([, avatar]) => typeof avatar === "string").map(([name, avatar]) => [String(name), String(avatar)])),
    fabTucked,
    fabQr,
    fabHidden,
    trayItems: {
      plot: (Array.isArray(source.trayItems?.plot) ? source.trayItems.plot : []).map(normalizeQuick),
      schedule: (Array.isArray(source.trayItems?.schedule) ? source.trayItems.schedule : []).map(normalizeQuick),
    },
    quickReplies: {
      global: globalQuick,
      characters: normalizeCharacterMap(source.quickReplies?.characters, normalizeQuick),
    },
    automations: {
      global: Array.isArray(source.automations?.global) ? source.automations.global.map(normalizeAutomation) : [],
      characters: normalizeCharacterMap(source.automations?.characters, normalizeAutomation),
    },
    automationCharacterRuns: Object.fromEntries(Object.entries(asObject(source.automationCharacterRuns)).filter(([, ran]) => ran === true)),
    fabMiniSize: (() => {
      const raw = Number(source.fabMiniSize);
      if (!raw || raw < 24) return DEFAULT_SETTINGS.fabMiniSize;
      return Math.min(48, Math.max(24, Math.round(raw)));
    })(),
    fabStyle: (() => {
      const rawStyle = asObject(source.fabStyle);
      const isOldDefault = rawStyle.theme === undefined && Number(rawStyle.opacity) === 34 && Number(rawStyle.blur) === 16;
      const opacityRaw = isOldDefault ? DEFAULT_SETTINGS.fabStyle.opacity : Number(rawStyle.opacity);
      const blurRaw = isOldDefault ? DEFAULT_SETTINGS.fabStyle.blur : Number(rawStyle.blur ?? DEFAULT_SETTINGS.fabStyle.blur);
      const theme = ["auto", "light", "dark"].includes(rawStyle.theme) ? rawStyle.theme : "auto";
      return {
        autoSize: rawStyle.autoSize !== false,
        opacity: Number.isFinite(opacityRaw) ? Math.min(96, Math.max(20, Math.round(opacityRaw))) : DEFAULT_SETTINGS.fabStyle.opacity,
        blur: Number.isFinite(blurRaw) ? Math.min(24, Math.max(0, Math.round(blurRaw))) : DEFAULT_SETTINGS.fabStyle.blur,
        theme,
      };
    })(),
    appearance: { ...DEFAULT_SETTINGS.appearance, ...asObject(source.appearance) },
    qrBar: { focusOnly: source.qrBar?.focusOnly !== false },
    floorShortcut: {
      keep: Math.min(200, Math.max(1, Math.round(Number(source.floorShortcut?.keep) || 15))),
      editBefore: source.floorShortcut?.editBefore === true,
    },
    toolPlacement: Object.fromEntries(TOOL_DEFS.map((tool) => {
      const raw = source.toolPlacement?.[tool.id];
      // dev.41 一次性迁移：原默认放在左下角快捷回复栏的「隐藏楼层」移到拓展栏，
      // 避免左下角凭空多出一个「隐藏」按钮；之后用户可在工具箱自行改位置。
      const legacyQuick = source.toolPlacementMigrated !== true && tool.id === "hideFloors" && raw === "quick";
      const resolved = legacyQuick ? "wand" : raw;
      return [tool.id, Object.hasOwn(TOOL_PLACEMENTS, resolved) ? resolved : DEFAULT_SETTINGS.toolPlacement[tool.id]];
    })),
    toolPlacementMigrated: true,
    // 旧配置没有 entryPlacement，保持原有入口：悬浮球与卡面匣子开启，拓展菜单默认不加行。
    entryPlacement: Object.fromEntries(Object.keys(ENTRY_PLACEMENTS).map((key) => [
      key,
      source.entryPlacement?.[key] === undefined ? DEFAULT_SETTINGS.entryPlacement[key] : source.entryPlacement[key] === true,
    ])),
    seededDefaults: true,
    nativePromptQr: true,
  };
}

function saveSettings() {
  extension_settings.gadgetCasket = settings;
  saveSettingsDebounced();
}

function setStatus(message, isError = false) {
  const node = byId("gc-status");
  if (!node) return;
  node.textContent = message;
  node.style.color = isError ? "var(--gc-danger)" : "";
}

function reportError(error, prefix = DISPLAY_NAME) {
  console.error(`[${DISPLAY_NAME}]`, error);
  const message = error instanceof Error ? error.message : String(error);
  setStatus(`${prefix}：${message}`, true);
  globalThis.toastr?.error?.(message, prefix);
}

function isEnabled() {
  return settings?.enabled !== false;
}

function isFeatureEnabled(feature) {
  return isEnabled() && settings?.features?.[feature] !== false;
}

function getSetting(path) {
  return path.split(".").reduce((value, key) => value?.[key], settings);
}

function setSetting(path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  const parent = keys.reduce((object, key) => object[key], settings);
  parent[last] = value;
}

function currentCharacter() {
  return characters[this_chid] || null;
}

function currentAvatar() {
  return currentCharacter()?.avatar || "";
}

function getCollection(kind, scope, create = false, avatar = currentAvatar()) {
  if (scope === "global") return settings[kind].global;
  if (!avatar) return null;
  if (create && !Array.isArray(settings[kind].characters[avatar])) {
    settings[kind].characters[avatar] = [];
  }
  return settings[kind].characters[avatar] || [];
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function createField(labelText, control, full = false) {
  const wrapper = createElement("div", `gc-field${full ? " full" : ""}`);
  const label = createElement("label", "", labelText);
  wrapper.append(label, control);
  return wrapper;
}

function createInput(field, value, placeholder = "") {
  const input = createElement("input", "gc-input text_pole");
  input.type = "text";
  input.value = value;
  input.placeholder = placeholder;
  input.dataset.field = field;
  input.spellcheck = false;
  return input;
}

function createSelect(field, choices, selected) {
  const select = createElement("select", "gc-select text_pole");
  select.dataset.field = field;
  for (const [value, text] of Object.entries(choices)) {
    const option = createElement("option", "", text);
    option.value = value;
    option.selected = value === selected;
    select.append(option);
  }
  return select;
}

function createNumberInput(field, value, min = 1, max = 10000) {
  const input = document.createElement("input");
  input.className = "gc-input text_pole";
  input.type = "number";
  input.min = String(min);
  input.max = String(max);
  input.step = "1";
  input.value = String(value);
  input.dataset.field = field;
  return input;
}

function createCheck(field, text, checked) {
  const label = createElement("label", "gc-enabled");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = Boolean(checked);
  input.dataset.field = field;
  label.append(input, document.createTextNode(text));
  return label;
}

function createDeleteButton(kind, id) {
  const button = createElement("button", "gc-button menu_button redWarningBG", "删除");
  button.type = "button";
  button.dataset.deleteItem = kind;
  button.dataset.id = id;
  return button;
}

function characterForAvatar(avatar) {
  return Object.values(characters || {}).find((character) => character?.avatar === avatar) || null;
}

function scopeNote(scope, avatar = currentAvatar()) {
  if (scope === "global") return "全局项目会出现在所有角色与聊天中。";
  const character = characterForAvatar(avatar);
  return character
    ? `当前绑定：${character.name}（${character.avatar}）。只在这个角色的聊天中生效。`
    : "当前没有可绑定的单角色。请先打开一个单角色聊天，再新增或编辑角色专属项目。";
}

// ---------- 输入栏（发送键左侧） ----------

function pinnedCustomEntries() {
  const avatar = currentAvatar();
  return [
    ...settings.quickReplies.global,
    ...(avatar ? settings.quickReplies.characters[avatar] || [] : []),
  ].filter((entry) => entry.enabled && entry.showOnBar);
}

function toolsForPlacement(place) {
  return TOOL_DEFS.filter((tool) => settings.toolPlacement?.[tool.id] === place);
}

// 通过酒馆原生 Quick Reply API 注册内置「心声 / 对话」：
// 独立 QR 组设 disableSend + injectInput，点击只填入输入框、不发送；
// 按钮外观、执行、持久化全走原生，用户可在原生 QR 设置里改或删。
let nativePromptReady = false;
let nativePromptBusy = false;
async function ensureNativePromptQr() {
  const api = globalThis.quickReplyApi;
  if (!api || nativePromptReady || nativePromptBusy || !isEnabled() || !isFeatureEnabled("quickReplies")) return;
  nativePromptBusy = true;
  try {
    let set = api.getSetByName(NATIVE_PROMPT_SET);
    if (!set) {
      set = await api.createSet(NATIVE_PROMPT_SET, { disableSend: true, injectInput: true, placeBeforeInput: false });
    } else if (!set.disableSend || !set.injectInput) {
      await api.updateSet(NATIVE_PROMPT_SET, { disableSend: true, injectInput: true });
    }
    for (const item of NATIVE_PROMPT_ITEMS) {
      if (!api.getQrByLabel(NATIVE_PROMPT_SET, item.label)) {
        api.createQuickReply(NATIVE_PROMPT_SET, item.label, { message: item.message, showLabel: true, title: `${item.label} · 插入输入框` });
      }
    }
    if (!api.listGlobalSets().includes(NATIVE_PROMPT_SET)) api.addGlobalSet(NATIVE_PROMPT_SET, true);
    if (!settings.qrModes?.[NATIVE_PROMPT_SET]) {
      settings.qrModes[NATIVE_PROMPT_SET] = "show";
      saveSettings();
    }
    nativePromptReady = true;
  } catch (error) {
    reportError(error, "注册原生提示词快捷回复失败");
  } finally {
    nativePromptBusy = false;
  }
}

function ensureSendBar() {
  const right = document.querySelector("#rightSendForm");
  const sendButton = byId("send_but");
  if (!right || !sendButton) return;

  let bar = byId("gc-sendbar");
  if (!bar) {
    bar = createElement("div");
    bar.id = "gc-sendbar";
    const slot = createElement("div");
    slot.id = "gc-pin-slot";
    slot.className = "gc-pin-slot";
    bar.append(slot);
    right.insertAdjacentElement("beforebegin", bar);
  }
  const slot = byId("gc-pin-slot");
  const pinned = pinnedCustomEntries();
  const quickTools = toolsForPlacement("quick");
  const pinSignature = [
    ...pinned.map((e) => `q:${e.id}:${e.label}:${e.action}`),
    ...quickTools.map((tool) => `t:${tool.id}`),
  ].join("|");
  if (slot.dataset.signature !== pinSignature) {
    slot.replaceChildren();
    for (const entry of pinned) {
      const pin = createElement("button", "gc-pin-button", entry.label);
      pin.type = "button";
      pin.title = `${entry.label} · ${ACTIONS[entry.action]}`;
      pin.addEventListener("click", () => {
        executeCustomQuick(entry).catch((error) => reportError(error, "快捷输入执行失败"));
      });
      slot.append(pin);
    }
    for (const tool of quickTools) {
      const pin = createElement("button", "gc-pin-button gc-tool-pin", tool.label);
      pin.type = "button";
      pin.title = tool.title;
      pin.addEventListener("click", () => runTool(tool).catch((error) => reportError(error, "工具执行失败")));
      slot.append(pin);
    }
    slot.dataset.signature = pinSignature;
  }
  bar.hidden = !isEnabled() || (!pinned.length && !quickTools.length);

  let casket = byId("gc-qr-casket");
  if (!casket) {
    casket = createElement("div", "gc-casket-button interactable");
    casket.id = "gc-qr-casket";
    casket.setAttribute("role", "button");
    casket.setAttribute("tabindex", "0");
    // 入口保持原来的皮肤：有角色时用角色卡面，没有角色时退回用户（U）头像。
    const image = document.createElement("img");
    image.alt = "收纳的快捷回复";
    casket.append(image);
    const open = (event) => {
      event.preventDefault();
      event.stopPropagation();
      // 发送键左侧按钮＝收纳快捷回复的窗口。
      togglePopover(casket);
    };
    casket.addEventListener("click", open);
    casket.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") open(event);
    });
  }
  // 必须紧跟发送键，避免自定义皮肤把独立按钮条定位到输入区角落。
  if (casket.nextElementSibling !== sendButton) sendButton.insertAdjacentElement("beforebegin", casket);
  const character = currentCharacter();
  const characterAvatar = character?.avatar ? `/characters/${encodeURIComponent(character.avatar)}` : "";
  const userAvatar = byId("user_avatar")?.getAttribute("src") || "";
  const source = characterAvatar || userAvatar || "/img/ai4.png";
  const image = casket.querySelector("img");
  if (image.getAttribute("src") !== source) image.src = source;
  image.onerror = () => {
    const fallback = userAvatar || "/img/ai4.png";
    if (!image.src.endsWith(fallback) && !image.src.endsWith("/img/ai4.png")) image.src = fallback;
  };
  casket.title = character ? `打开收纳的快捷回复 · ${character.name}` : "打开收纳的快捷回复";
  casket.setAttribute("aria-label", casket.title);
  // 发送键左侧这个按钮本身就是收纳快捷回复的窗口，只要匣子开着就保留。
  casket.hidden = !isEnabled();
}

// ---------- 匣子弹层 ----------

function positionPopover() {
  const popover = byId("gc-popover");
  if (!popover || popover.hidden || !popAnchor?.isConnected) return;
  const rect = popAnchor.getBoundingClientRect();
  const width = popover.offsetWidth;
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
  popover.style.left = `${left}px`;
  popover.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 8)}px`;
  popover.style.maxHeight = `${Math.max(150, rect.top - 20)}px`;
}

function openPopover(anchor) {
  if (!isEnabled()) return;
  popAnchor = anchor;
  byId("gc-popover").hidden = false;
  renderPopover();
  positionPopover();
}

function closePopover() {
  byId("gc-popover").hidden = true;
  popAnchor = null;
}

function togglePopover(anchor) {
  if (!byId("gc-popover").hidden && popAnchor === anchor) closePopover();
  else openPopover(anchor);
}

function createPopButton(label, subtitle, handler) {
  const button = createElement("button", "menu_button gc-pop-item");
  button.type = "button";
  button.title = subtitle ? `${label} · ${subtitle}` : label;
  const hint = createElement("span", "", subtitle || "点击执行");
  button.append(createElement("strong", "", label), hint);
  // 弹层内所有交互都不冒泡到 document 的「点外部关闭」监听；
  // 只拦 click 不够，pointerdown 也要拦住，避免执行期间弹层重绘后被误判。
  button.addEventListener("pointerdown", (event) => event.stopPropagation());
  button.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    try {
      await handler();
    } catch (error) {
      hint.textContent = error instanceof Error ? error.message : String(error);
      reportError(error, "匣子执行失败");
    }
  });
  return button;
}

function addPopSection(title, buttons) {
  if (!buttons.length) return;
  const section = createElement("section", "gc-pop-section");
  const grid = createElement("div", "gc-pop-grid");
  section.append(createElement("div", "gc-pop-title", title), grid);
  buttons.forEach((button) => grid.append(button));
  byId("gc-pop-content").append(section);
}

function qrTuckedRecords() {
  if (!settings.entries.qr) return [];
  return qrRecords().filter((record) => qrAvailable(record) && qrModeOf(record.setName) === "tuck");
}

function renderPopover() {
  const host = byId("gc-pop-content");
  if (!host) return;
  host.replaceChildren();
  const avatar = currentAvatar();
  const unpinned = isFeatureEnabled("quickReplies") ? [
    ...settings.quickReplies.global,
    ...(avatar ? settings.quickReplies.characters[avatar] || [] : []),
  ].filter((entry) => entry.enabled && !entry.showOnBar) : [];

  addPopSection("我的快捷输入", unpinned.map((entry) => createPopButton(
    entry.label,
    ACTIONS[entry.action],
    () => executeCustomQuick(entry),
  )));

  // 弹层内所有入口统一「点完保持展开、可连点」，对齐原生 QR 栏行为；
  // 只有点 ×、Escape 或点弹层外部才收起，执行项不再自行 closePopover。
  if (isFeatureEnabled("tuck") && settings.entries.qr) {
    addPopSection("收进匣子的快捷回复", qrTuckedRecords().map((record) => createPopButton(
      record.qr.label || `QR ${record.qr.id}`,
      `${record.setName} · QR`,
      () => record.qr.execute({}, false, false),
    )));
  }

  if (isFeatureEnabled("tuck") && settings.fabQr.length > 0) {
    addPopSection("收进匣子的悬浮按钮", fabRecords(true).filter((record) => fabAction(record.key) === "qr").map((record) => createPopButton(
      record.label,
      "悬浮按钮",
      () => simulatePointerClick(record.element),
    )));
  }

  if (isFeatureEnabled("tuck") && settings.entries.wand) {
    addPopSection("收进匣子的菜单", wandItems()
      .filter((item) => tuckedWandKeys().has(item.key))
      .map((item) => createPopButton(
        item.label,
        WAND_SOURCES[item.source].name,
        () => triggerWandItem(item),
      )));
  }

  if (!host.children.length) {
    host.append(createElement("div", "gc-empty", "匣子是空的。在管理面板勾选要收起的项目，或新增自定义快捷输入。"));
  }
  positionPopover();
}

// ---------- 魔法棒匣子 ----------

// 原生魔法棒（#options）和扩展菜单（#extensionsMenu）都允许收纳，前者是 a，后者是 div。
const WAND_SOURCES = {
  options: {
    name: "原生工具栏",
    root: () => document.querySelector("#options .options-content"),
    selector: ":scope > a",
    prefix: "",
  },
  extensions: {
    name: "魔法棒（扩展工具栏）",
    root: () => document.getElementById("extensionsMenu"),
    selector: ":scope > div",
    prefix: "ext:",
  },
};

function wandItemLabel(element) {
  const visibleText = cleanText(element.textContent);
  if (visibleText) return visibleText;
  const labelled = [element, ...element.querySelectorAll("[title], [aria-label], [alt]")]
    .find((node) => cleanText(node.getAttribute("title") || node.getAttribute("aria-label") || node.getAttribute("alt")));
  if (!labelled) return "";
  return cleanText(labelled.getAttribute("title") || labelled.getAttribute("aria-label") || labelled.getAttribute("alt"));
}

function wandSourceItems(source) {
  const root = WAND_SOURCES[source]?.root();
  if (!root) return [];
  const items = [];
  for (const element of root.querySelectorAll(WAND_SOURCES[source].selector)) {
    if (element.classList.contains("gc-wand-block") || element.classList.contains("gc-tool-block") || element.classList.contains("gc-entry-block")) continue;
    // 扩展容器里可能并排多个按钮（如翻译聊天 / 翻译输入），逐个成行才能单独隐藏。
    if (source === "extensions") {
      const children = [...element.children].filter((child) => wandItemLabel(child));
      if (children.length > 1) {
        items.push(...children);
        continue;
      }
    }
    if (wandItemLabel(element)) items.push(element);
  }
  return items;
}

function wandItemList() {
  const list = [];
  for (const [source, config] of Object.entries(WAND_SOURCES)) {
    for (const element of wandSourceItems(source)) {
      const label = wandItemLabel(element);
      const key = `${config.prefix}${element.id || label}`;
      list.push({ source, element, key, label });
    }
  }
  return list;
}

function wandItems() {
  return wandItemList().filter((item) => !isExplicitlyHidden(item.element));
}

function findWandItem(key) {
  return wandItemList().find((item) => item.key === key) || null;
}

function tuckedWandKeys() {
  return new Set(settings.wandTucked.map((record) => record.key));
}

function wandIconClass(item) {
  if (item.source === "extensions") {
    const icon = item.element.querySelector(".extensionsMenuExtensionButton");
    return icon ? [...icon.classList].filter((name) => name !== "extensionsMenuExtensionButton").join(" ") : "";
  }
  const icon = item.element.querySelector("i");
  return icon ? icon.className : "";
}

function simulatePointerClick(target) {
  // 部分扩展监听的是 pointerdown / mousedown，单发 click 不会触发，必须补齐指针序列。
  const rect = target.getBoundingClientRect();
  const base = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
    button: 0,
  };
  const pointer = { ...base, pointerId: 1, pointerType: "mouse", isPrimary: true };
  target.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
  target.dispatchEvent(new MouseEvent("mousedown", { ...base, buttons: 1 }));
  target.dispatchEvent(new PointerEvent("pointerup", { ...pointer, buttons: 0 }));
  target.dispatchEvent(new MouseEvent("mouseup", { ...base, buttons: 0 }));
  target.dispatchEvent(new MouseEvent("click", { ...base, buttons: 0, detail: 1 }));
}

function triggerWandItem(item) {
  if (item.source === "extensions") {
    // 扩展按钮通常是 container 内的 .list-group-item，但不一定带 interactable。
    // 直接派发到 container 不会触发子元素监听，所以依次向内找真正的按钮。
    const target = item.element.querySelector(".list-group-item.interactable")
      || item.element.querySelector(".list-group-item")
      || item.element.querySelector(".interactable")
      || item.element;
    simulatePointerClick(target);
    return;
  }
  item.element.click();
}

function createWandRow(item, label, iconOverride) {
  const iconClass = iconOverride || wandIconClass(item);
  if (item.source === "extensions") {
    const row = createElement("div", "list-group-item flex-container flexGap5 interactable");
    const icon = createElement("div", `fa-fw extensionsMenuExtensionButton ${iconClass || "fa-solid fa-box"}`);
    row.append(icon, createElement("span", "", label));
    return row;
  }
  const row = createElement("a", "interactable");
  row.append(createElement("i", iconClass || "fa-lg fa-solid fa-box"), createElement("span", "", label));
  return row;
}

function applyWandTuck() {
  const keys = tuckedWandKeys();
  let matched = 0;
  for (const item of wandItemList()) {
    const hidden = isFeatureEnabled("tuck") && settings.entries.wand && wandAction(item.key) !== "";
    item.element.classList.toggle("gc-wand-tucked", hidden);
    if (hidden) matched++;
  }
  // 两个菜单共用同一份记录，用签名避免「换了一项但总数没变」时漏重绘。
  const signature = `${matched}#${[...keys].sort().join("|")}`;
  if (signature !== lastWandSignature) {
    lastWandSignature = signature;
    renderWandBlocks();
  }
}

function ensureWandBlocks() {
  for (const [source, config] of Object.entries(WAND_SOURCES)) {
    const root = config.root();
    if (!root) continue;
    let block = root.querySelector(`:scope > .gc-wand-block[data-gc-source="${source}"]`);
    if (!block) {
      // 伪装成 extension_container：让子行匹配酒馆原生 #extensionsMenu>.extension_container>div
      // 选择器，从而继承原生项的 padding/gap/字号/hover，间距与原生项完全一致。
      block = createElement("div", "gc-wand-block extension_container");
      block.dataset.gcSource = source;
      root.prepend(block);
      renderWandBlock(source);
    }
  }
}

function ensureToolRows() {
  const root = document.getElementById("extensionsMenu");
  if (!root) return;
  const tools = toolsForPlacement("wand");
  const existing = root.querySelector(":scope > .gc-tool-block");
  if (!tools.length || !isEnabled()) {
    existing?.remove();
    return;
  }
  let block = existing;
  if (!block) {
    block = createElement("div", "gc-tool-block extension_container");
    block.id = "gc-tool-block-extensions";
    root.append(block);
  }
  const signature = tools.map((tool) => tool.id).join("|");
  if (block.dataset.signature === signature) return;
  block.replaceChildren();
  block.append(createElement("hr", "gc-wand-sep"));
  for (const tool of tools) {
    const row = createWandRow({ source: "extensions", element: document.createElement("div") }, tool.label, tool.icon);
    row.classList.add("gc-tool-row");
    row.title = tool.title;
    row.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      runTool(tool).catch((error) => reportError(error, "工具执行失败"));
    });
    block.append(row);
  }
  block.dataset.signature = signature;
  refreshWandPosition();
}

// 「放置位置 → 快捷回复」：像性能检测那样把入口接进快捷回复栏（#qr--bar / 弹出层），没有栏就兜底挂在发送区上方。
function makeQrEntry() {
  const entry = createElement("div", "qr--button menu_button interactable gc-qr-entry");
  entry.setAttribute("role", "button");
  entry.tabIndex = 0;
  entry.title = "打开万物匣子";
  entry.append(
    createElement("div", "qr--button-icon fa-solid fa-box-open"),
    createElement("div", "qr--button-label", "匣子"),
  );
  const open = (event) => {
    event.preventDefault();
    event.stopPropagation();
    // 快捷回复入口与魔法棒入口一致：都打开主设置页，不弹小页面。
    openSettingsModal();
  };
  entry.addEventListener("click", open);
  entry.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") open(event);
  });
  return entry;
}

function pickQrHolder(container) {
  if (!container) return null;
  const groups = [...container.querySelectorAll(".qr--buttons")];
  const visible = groups.find((el) => el.offsetParent !== null && getComputedStyle(el).display !== "none");
  return visible || groups[0] || container;
}

function ensureQrEntry() {
  const removeEntries = () => {
    document.querySelectorAll(".gc-qr-fallback").forEach((node) => node.remove());
    document.querySelectorAll("#qr--bar .gc-qr-entry, #qr--popout .gc-qr-entry, #send_form .gc-qr-entry").forEach((node) => node.remove());
  };
  if (!isEnabled() || settings.entryPlacement?.quick !== true) {
    removeEntries();
    return;
  }
  let mounted = false;
  const containers = [byId("qr--bar"), document.querySelector("#qr--popout .qr--body") || byId("qr--popout")];
  for (const container of containers) {
    if (!container) continue;
    if (!container.querySelector(".gc-qr-entry")) pickQrHolder(container)?.prepend(makeQrEntry());
    if (container.querySelector(".gc-qr-entry")) mounted = true;
  }
  if (mounted) {
    document.querySelectorAll(".gc-qr-fallback").forEach((node) => node.remove());
    return;
  }
  const form = byId("send_form");
  if (form && !form.querySelector(".gc-qr-entry")) {
    const wrap = createElement("div", "qr--buttons gc-qr-fallback");
    wrap.append(makeQrEntry());
    form.prepend(wrap);
  }
}

// 「放置位置 → 魔法棒」：在拓展菜单末尾插一行「万物匣子」，点开匣子主设置页。
function ensureEntryRow() {
  const root = document.getElementById("extensionsMenu");
  if (!root) return;
  const existing = root.querySelector(":scope > .gc-entry-block");
  if (!isEnabled() || settings.entryPlacement?.wand !== true) {
    existing?.remove();
    return;
  }
  if (existing) {
    const row = existing.querySelector(".gc-entry-row");
    if (row?.dataset.signature !== String(settings.enabled)) {
      existing.remove();
    } else {
      return;
    }
  }
  // 和其它第三方扩展一样用「折叠抽屉」结构：默认收起，点标题打开匣子主设置页。
  const block = createElement("div", "gc-entry-block extension_container");
  const drawer = createElement("div", "inline-drawer");
  const row = createElement("div", "inline-drawer-toggle inline-drawer-header gc-entry-row");
  row.setAttribute("role", "button");
  row.tabIndex = 0;
  row.append(
    createElement("b", "", "万物匣子"),
    createElement("div", "inline-drawer-icon fa-solid fa-circle-chevron-down"),
  );
  row.dataset.signature = String(settings.enabled);
  row.title = "打开万物匣子";
  row.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    // 与快捷回复入口一致：打开主设置页，不再弹小页面。
    openSettingsModal();
  });
  drawer.append(row);
  block.append(drawer);
  root.append(block);
  refreshWandPosition();
}

function refreshWandPosition() {
  // 两个原生菜单的 Popper 都监听窗口 resize，展开新增项后借此重算位置。
  requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
}

function renderWandBlocks() {
  for (const source of Object.keys(WAND_SOURCES)) renderWandBlock(source);
}

function renderWandBlock(source) {
  const block = document.querySelector(`.gc-wand-block[data-gc-source="${source}"]`);
  if (!block) return;
  block.replaceChildren();
  const tucked = wandItemList().filter((item) => item.source === source && tuckedWandKeys().has(item.key));
  if (!isFeatureEnabled("tuck") || !settings.entries.wand || !tucked.length) {
    block.hidden = true;
    return;
  }
  block.hidden = false;
  if (!wandExpanded[source]) {
    const toggle = createWandRow({ source, element: document.createElement("div") }, `更多按钮（${tucked.length}）`, "fa-solid fa-ellipsis");
    toggle.classList.add("gc-wand-toggle");
    toggle.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      wandExpanded[source] = true;
      renderWandBlock(source);
      refreshWandPosition();
    });
    block.append(toggle);
    block.append(createElement("hr", "gc-wand-sep"));
    return;
  }
  for (const item of tucked) {
    const mirror = createWandRow(item, item.label);
    mirror.classList.add("gc-wand-mirror");
    mirror.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      closePopover();
      triggerWandItem(item);
    });
    block.append(mirror);
  }
  const collapse = createWandRow({ source, element: document.createElement("div") }, "收入匣子", "fa-solid fa-ellipsis");
  collapse.classList.add("gc-wand-collapse");
  collapse.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    wandExpanded[source] = false;
    renderWandBlock(source);
    refreshWandPosition();
  });
  block.append(collapse);
  block.append(createElement("hr", "gc-wand-sep"));
}

function watchWandMenus() {
  for (const [source, config] of Object.entries(WAND_SOURCES)) {
    const root = config.root();
    if (!root || root.dataset.gcWatch) continue;
    root.dataset.gcWatch = "1";
    new MutationObserver(() => {
      if (getComputedStyle(root).display === "none" && wandExpanded[source]) {
        wandExpanded[source] = false;
        renderWandBlock(source);
      }
    }).observe(root, { attributes: true, attributeFilter: ["style", "class"] });
  }
}

// ---------- 快捷回复匣子 ----------

function qrSetRecords() {
  const api = globalThis.quickReplyApi;
  if (!api?.settings) return [];
  const records = [];
  for (const config of [api.settings.config, api.settings.chatConfig, api.settings.charConfig]) {
    const scope = config?.scope || "global";
    for (const link of config?.setList || []) {
      const setName = link.set?.name ?? "?";
      records.push({ setName, scope, link, boundAvatar: settings.qrBindings[setName] || "" });
    }
  }
  return records;
}

function qrRecords() {
  const records = [];
  for (const set of qrSetRecords()) {
    for (const qr of set.link.set?.qrList || []) {
      if (qr.isHidden) continue;
      records.push({ key: `${set.setName}::${qr.label}`, qr, setName: set.setName, scope: set.scope, boundAvatar: set.boundAvatar });
    }
  }
  return records;
}

function qrAvailable(record) {
  return !record.boundAvatar || record.boundAvatar === currentAvatar();
}

function ensureCharacterQrBindings() {
  const avatar = currentAvatar();
  const config = globalThis.quickReplyApi?.settings?.charConfig;
  if (!avatar || !config) return;
  let changed = false;
  for (const link of config.setList || []) {
    const name = link.set?.name;
    if (name && !Object.hasOwn(settings.qrBindings, name)) {
      settings.qrBindings[name] = avatar;
      changed = true;
    }
  }
  if (changed) saveSettings();
}

// QR 三态：show（原位显示，像 QR 助手白名单）/ tuck（收纳到卡面匣子）/ hidden（彻底不显示）。
// 三态按 QR 组（set）控制；默认 tuck。绑定到其它角色的组同样不显示。
function qrModeOf(setName) {
  return settings.qrModes?.[setName] || "tuck";
}

function applyQrAssistantWhitelist() {
  // QR 助手关闭时白名单不生效，万物匣子自己用 class 控制即可；这里只在它存在时同步。
  const assistant = extension_settings["qr-assistant"];
  if (!assistant || !Array.isArray(assistant.whitelist)) return;
  const wanted = new Set(assistant.whitelist);
  const setModes = qrSetRecords();
  for (const record of setModes) {
    const key = `QRV2::${record.setName}`;
    if (qrModeOf(record.setName) === "show") wanted.add(key);
    else wanted.delete(key);
  }
  const next = [...wanted];
  if (next.length !== assistant.whitelist.length || next.some((key, i) => key !== assistant.whitelist[i])) {
    assistant.whitelist = next;
    saveSettingsDebounced();
  }
}

function applyQrTuck() {
  if (!isFeatureEnabled("tuck") || !settings.entries.qr) {
    document.querySelectorAll(".qr--button.gc-qr-tucked, .qr--button.gc-qr-hidden, .qr--button.gc-qr-show").forEach((button) => {
      button.classList.remove("gc-qr-tucked", "gc-qr-hidden", "gc-qr-show");
    });
    return;
  }
  ensureCharacterQrBindings();
  const tucked = new Set();
  const hidden = new Set();
  const shown = new Set();
  for (const record of qrRecords()) {
    const dom = record.qr.dom;
    if (!dom?.isConnected) continue;
    const mode = qrModeOf(record.setName);
    if (mode === "show") {
      dom.classList.remove("gc-qr-tucked", "gc-qr-hidden");
      dom.classList.add("gc-qr-show");
      shown.add(dom);
    } else if (mode === "hidden" || !qrAvailable(record)) {
      dom.classList.add("gc-qr-hidden");
      dom.classList.remove("gc-qr-tucked", "gc-qr-show");
      hidden.add(dom);
    } else {
      dom.classList.add("gc-qr-tucked");
      dom.classList.remove("gc-qr-hidden", "gc-qr-show");
      tucked.add(dom);
    }
  }
  // 只清理不该保留的按钮，避免「先全删再加」触发 MutationObserver 反馈循环。
  document.querySelectorAll(".qr--button.gc-qr-tucked").forEach((button) => { if (!tucked.has(button)) button.classList.remove("gc-qr-tucked"); });
  document.querySelectorAll(".qr--button.gc-qr-hidden").forEach((button) => { if (!hidden.has(button)) button.classList.remove("gc-qr-hidden"); });
  document.querySelectorAll(".qr--button.gc-qr-show").forEach((button) => { if (!shown.has(button)) button.classList.remove("gc-qr-show"); });
  applyQrAssistantWhitelist();
}

// ---------- 第三方悬浮按钮收纳 ----------

const FAB_IGNORE_IDS = new Set(["gc-fab", "gc-fab-tray"]);
const FAB_IGNORE_SELECTORS = "#gc-fab, #gc-fab-tray, #gc-popover, #gc-settings-modal, #gc-panel, #gc-extension-controls, #options, #extensionsMenu";
// 悬浮按钮列表做缓存：DOM 持续变化（消息流、动画）时不再每帧全量扫描。
let fabCache = [];
let fabDebounce = 0;

function fabKey(element) {
  if (element.id) return `id:${element.id}`;
  const cls = typeof element.className === "string" ? element.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".") : "";
  const label = (element.title || element.getAttribute("aria-label") || element.textContent || "").trim().slice(0, 18);
  return `el:${element.tagName.toLowerCase()}${cls ? "." + cls : ""}[${label}]`;
}

// 检测页面上其它扩展的 fixed 悬浮按钮：体积较小、固定定位、排除自身与酒馆原生菜单。
// force=true 时强制重扫（用户打开胶囊/设置面板等需要最新状态的场景）。
function fabRecords(force = false) {
  if (!force && fabCache.length) return fabCache;
  const out = [];
  const seen = new Set();
  document.querySelectorAll("button, [role=button], a").forEach((el) => {
    if (el.closest(FAB_IGNORE_SELECTORS)) return;
    const isTucked = el.classList.contains("gc-fab-tucked");
    const cs = getComputedStyle(el);
    if (isTucked) {
      // 已收起的按钮被 display:none，rect 为 0；用内联标记识别，仍需固定定位。
      if (cs.position !== "fixed") return;
    } else {
      if (cs.position !== "fixed") return;
      const rect = el.getBoundingClientRect();
      if (rect.width > 90 || rect.height > 90 || rect.width < 20 || rect.height < 20) return;
    }
    const key = fabKey(el);
    if (seen.has(key)) return;
    seen.add(key);
    const label = (el.title || el.getAttribute("aria-label") || el.textContent || "").trim() || key;
    out.push({ key, label, element: el });
  });
  fabCache = out;
  return out;
}

// DOM 变化时只标记脏、延迟重扫；持续变化期间不会反复触发全量 getComputedStyle 扫描。
function markFabDirty() {
  if (fabDebounce) return;
  fabDebounce = setTimeout(() => {
    fabDebounce = 0;
    fabCache = [];
    applyFabTuck();
    const tray = byId("gc-fab-tray");
    if (tray && !tray.hidden) renderFabTray();
  }, 300);
}

function fabAction(key) {
  if (settings.fabTucked.includes(key)) return "fab";
  if (settings.fabQr.includes(key)) return "qr";
  if (settings.fabHidden.includes(key)) return "hidden";
  return "";
}

function wandAction(key) {
  if (settings.wandHidden.includes(key)) return "hidden";
  if (settings.wandTucked.some((item) => item.key === key)) return "tuck";
  return "";
}

function qrDisplayAction(key) {
  return qrModeOf(key);
}

function tableDisplayAction(kind, key) {
  if (!tableEditing[kind]) {
    if (kind === "fab") return fabAction(key);
    if (kind === "qr") return qrDisplayAction(key);
    return wandAction(key);
  }
  const draft = tableDrafts[kind];
  if (kind === "fab") {
    if (draft.fabHidden.includes(key)) return "hidden";
    if (draft.fabQr.includes(key)) return "qr";
    if (draft.fabTucked.includes(key)) return "fab";
    return "";
  }
  if (kind === "qr") return draft.qrModes[key] || "tuck";
  if (draft.wandHidden.includes(key)) return "hidden";
  return draft.wandTucked.some((item) => item.key === key) ? "tuck" : "";
}

function syncTableEditButtons(kind) {
  const editing = tableEditing[kind];
  document.querySelector(`[data-gc-panel="${kind}"]`)?.classList.toggle("gc-table-editing", editing);
  const edit = document.querySelector(`[data-gc-table-edit="${kind}"]`);
  if (edit) {
    edit.textContent = editing ? "确定" : "编辑";
    edit.title = editing ? "保存并一次应用本次全部修改" : "编辑表格，确定前不会改变现有按钮";
  }
  const cancel = document.querySelector(`[data-gc-table-cancel="${kind}"]`);
  if (cancel) cancel.hidden = !editing;
}

function renderTableManager(kind) {
  if (kind === "fab") renderFabManage();
  else if (kind === "qr") renderQrManage();
  else renderWandManage();
}

function startTableEdit(kind) {
  tableDrafts[kind] = kind === "fab" ? {
    fabTucked: [...settings.fabTucked],
    fabQr: [...settings.fabQr],
    fabHidden: [...settings.fabHidden],
  } : kind === "qr" ? {
    qrModes: { ...settings.qrModes },
  } : {
    wandTucked: settings.wandTucked.map((item) => ({ ...item })),
    wandHidden: [...settings.wandHidden],
  };
  tableEditing[kind] = true;
  renderTableManager(kind);
  setStatus("正在编辑表格；点「确定」后统一应用，点「取消」放弃修改。");
}

function finishTableEdit(kind, apply) {
  if (!tableEditing[kind]) return;
  const draft = tableDrafts[kind];
  if (apply) {
    if (kind === "fab") {
      settings.fabTucked = [...draft.fabTucked];
      settings.fabQr = [...draft.fabQr];
      settings.fabHidden = [...draft.fabHidden];
    } else if (kind === "qr") {
      settings.qrModes = { ...draft.qrModes };
    } else {
      settings.wandTucked = draft.wandTucked.map((item) => ({ ...item }));
      settings.wandHidden = [...draft.wandHidden];
    }
  }
  tableEditing[kind] = false;
  tableDrafts[kind] = null;
  tablePointer = null;
  if (apply) {
    saveSettings();
    if (kind === "fab") applyEntrySettings();
    else if (kind === "qr") applyQrTuck();
    else applyWandTuck();
  }
  renderTableManager(kind);
  if (!byId("gc-popover").hidden) renderPopover();
  setStatus(apply ? "表格修改已统一保存并应用。" : "已取消本次表格修改，原有设置未改变。");
}

function resetTableEdits() {
  for (const kind of Object.keys(tableEditing)) {
    tableEditing[kind] = false;
    tableDrafts[kind] = null;
  }
  tablePointer = null;
}

function createTableCheck(kind, key, action, current) {
  const label = createElement("label", "gc-table-check");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = current === action;
  input.disabled = !tableEditing[kind];
  input.dataset.tableAction = kind;
  input.dataset.key = key;
  input.dataset.action = action;
  input.title = input.disabled ? "点击上方「编辑」后修改" : current === action ? "再次点击放回原生位置" : action;
  label.append(input);
  return label;
}

function applyFabTuck() {
  // 总开关/收拢关闭时恢复原生按钮。
  if (!isFeatureEnabled("tuck")) {
    document.querySelectorAll(".gc-fab-tucked").forEach((el) => el.classList.remove("gc-fab-tucked"));
    return;
  }
  const desired = new Set();
  const capsuleOn = isFeatureEnabled("capsule");
  for (const record of fabRecords()) {
    const action = fabAction(record.key);
    // 胶囊关掉时把「胶囊」项恢复原生位置，避免按钮凭空消失。
    const hidden = action === "hidden" || action === "qr" || (action === "fab" && capsuleOn);
    record.element.classList.toggle("gc-fab-tucked", hidden);
    if (hidden) desired.add(record.element);
  }
  // 只清理不该收起的元素，避免「先全删再加」每次都改动 DOM 触发 MutationObserver 死循环。
  document.querySelectorAll(".gc-fab-tucked").forEach((el) => {
    if (!desired.has(el)) el.classList.remove("gc-fab-tucked");
  });
}

function fabIcon(record) {
  const el = record.element;
  const img = el.querySelector("img");
  if (img) {
    const node = document.createElement("img");
    node.src = img.src;
    node.alt = "";
    return node;
  }
  const svg = el.querySelector("svg");
  if (svg) {
    const node = svg.cloneNode(true);
    node.removeAttribute("id");
    return node;
  }
  const text = (el.textContent || "").trim();
  if (text) return createElement("span", "gc-fab-mini-glyph", text.slice(0, 1));
  return createElement("span", "gc-fab-mini-glyph", "•");
}

// 悬浮窗 A：把收进来的其它扩展悬浮按钮排成一串胶囊球，尺寸跟随 --gc-fab-size。
function renderCapsule() {
  const capsule = byId("gc-fab-capsule");
  if (!capsule) return;
  const on = isEnabled() && isFeatureEnabled("capsule");
  const records = on ? fabRecords().filter((record) => settings.fabTucked.includes(record.key)) : [];
  capsule.hidden = !records.length;
  const signature = records.map((record) => record.key).join("|");
  if (capsule.dataset.signature === signature) return;
  capsule.dataset.signature = signature;
  capsule.replaceChildren();
  for (const record of records) {
    const ball = createElement("button", "gc-capsule-ball");
    ball.type = "button";
    ball.title = record.label;
    ball.setAttribute("aria-label", record.label);
    const icon = fabIcon(record);
    if (icon.tagName === "IMG") ball.classList.add("has-image");
    ball.append(icon);
    ball.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      record.element.click();
    });
    capsule.append(ball);
  }
}

const TRAY_GROUPS = [  { id: "plot", title: "剧情推动选项" },
  { id: "schedule", title: "日程表" },
];

function renderFabTray() {
  const tray = byId("gc-fab-tray");
  if (!tray) return;
  tray.replaceChildren();
  let count = 0;
  for (const group of TRAY_GROUPS) {
    const items = (settings.trayItems?.[group.id] || []).filter((entry) => entry.enabled);
    if (!items.length) continue;
    tray.append(createElement("div", "gc-fab-tray-title", group.title));
    for (const item of items) {
      const button = createElement("button", "gc-fab-tray-item", item.label);
      button.type = "button";
      button.title = `${item.label} · ${ACTIONS[item.action]}`;
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeFabTray();
        executeCustomQuick(item).catch((error) => reportError(error, "悬浮条指令执行失败"));
      });
      tray.append(button);
      count += 1;
    }
  }
  const tools = toolsForPlacement("fab");
  for (const tool of tools) {
    const button = createElement("button", "gc-fab-tray-item", tool.label);
    button.type = "button";
    button.title = tool.title;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeFabTray();
      runTool(tool).catch((error) => reportError(error, "工具执行失败"));
    });
    tray.append(button);
    count += 1;
  }
  if (!count) tray.append(createElement("div", "gc-empty", "还没有指令。到「工具箱」添加剧情推动选项或日程表。"));
}

function detectHostTheme() {
  try {
    const probe = document.createElement("span");
    probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;color:var(--SmartThemeBodyColor);";
    document.body.appendChild(probe);
    const bodyText = getComputedStyle(probe).color || getComputedStyle(document.body).color;
    probe.remove();
    const match = String(bodyText).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    if (match) {
      const lum = (Number(match[1]) * 299 + Number(match[2]) * 587 + Number(match[3]) * 114) / 1000;
      return lum < 145 ? "light" : "dark";
    }
  } catch { /* fallback below */ }
  return globalThis.matchMedia?.("(prefers-color-scheme: light)")?.matches ? "light" : "dark";
}

function applyFabTheme() {
  const mode = settings.fabStyle.theme;
  const resolved = mode === "auto" ? detectHostTheme() : mode;
  for (const id of ["gc-fab", "gc-fab-tray", "gc-fab-capsule", "gc-panel", "gc-settings-modal"]) {
    const el = byId(id);
    if (el && el.dataset.gcTheme !== resolved) el.dataset.gcTheme = resolved;
  }
  const toggle = byId("gc-theme-toggle");
  if (toggle) {
    const label = mode === "auto" ? (resolved === "light" ? "跟随·浅" : "跟随·深")
      : mode === "light" ? "☀ 白天" : "☾ 黑夜";
    const title = mode === "auto" ? "当前：跟随酒馆主题（点一下切白天）"
      : mode === "light" ? "当前：白天皮肤（点一下切黑夜）"
      : "当前：黑夜皮肤（点一下切跟随主题）";
    if (toggle.textContent !== label) toggle.textContent = label;
    if (toggle.title !== title) toggle.title = title;
    if (toggle.getAttribute("aria-label") !== title) toggle.setAttribute("aria-label", title);
    if (toggle.dataset.gcTheme !== mode) toggle.dataset.gcTheme = mode;
  }
  document.querySelectorAll("button[data-gc-theme]").forEach((button) => {
    button.classList.toggle("active", button.dataset.gcTheme === mode);
  });
}

function applyFabMiniSize() {
  const root = document.documentElement;
  const size = settings.fabStyle.autoSize ? "clamp(24px, 4.4vw, 48px)" : `${settings.fabMiniSize}px`;
  root.style.setProperty("--gc-fab-size", size);
  root.style.setProperty("--gc-fab-opacity", (settings.fabStyle.opacity / 100).toFixed(2));
  root.style.setProperty("--gc-fab-blur", `${settings.fabStyle.blur}px`);
  applyFabTheme();

  const sizeValue = byId("gc-mini-size-value");
  const sizeSlider = byId("gc-mini-size");
  if (sizeValue) sizeValue.textContent = String(settings.fabMiniSize);
  if (sizeSlider) {
    if (Number(sizeSlider.value) !== settings.fabMiniSize) sizeSlider.value = String(settings.fabMiniSize);
    sizeSlider.disabled = settings.fabStyle.autoSize;
    sizeSlider.title = settings.fabStyle.autoSize ? "自动尺寸已开启；关闭后才能手动调整" : "拖动调整球体大小";
  }
  const opacityValue = byId("gc-glass-opacity-value");
  const opacitySlider = byId("gc-glass-opacity");
  if (opacityValue) opacityValue.textContent = String(settings.fabStyle.opacity);
  if (opacitySlider && Number(opacitySlider.value) !== settings.fabStyle.opacity) opacitySlider.value = String(settings.fabStyle.opacity);
  const blurValue = byId("gc-glass-blur-value");
  const blurSlider = byId("gc-glass-blur");
  if (blurValue) blurValue.textContent = String(settings.fabStyle.blur);
  if (blurSlider && Number(blurSlider.value) !== settings.fabStyle.blur) blurSlider.value = String(settings.fabStyle.blur);
}

// ---------- 自定义快捷输入执行 ----------

function resolveQuickText(content) {
  const raw = String(content || "");
  const markerIndex = raw.indexOf(CURSOR_MARKER);
  return {
    text: raw.replaceAll(CURSOR_MARKER, ""),
    cursor: markerIndex >= 0 ? markerIndex : raw.length,
  };
}

async function executeCustomQuick(entry) {
  if (!isFeatureEnabled("quickReplies")) return;
  const rawContent = String(entry.content || "");
  const { text, cursor } = resolveQuickText(rawContent);
  if (!text.trim()) throw new Error(`「${entry.label}」还没有填写内容`);
  // 不在这里关闭弹层：原生快捷回复栏点完依旧展开，匣子的「我的快捷输入」也应能连点。
  // 需要收起弹层的入口（收进匣子的 QR / 悬浮按钮 / 菜单镜像）由各自 handler 显式关闭。

  if (entry.action === "command") {
    if (!rawContent.trim().startsWith("/")) throw new Error("执行指令的内容必须以 / 开头");
    await executeSlashCommandsWithOptions(rawContent);
    setStatus(`已执行快捷指令「${entry.label}」。`);
    return;
  }

  if (entry.action === "quiet") {
    await sendMessageAsUser(text);
    setStatus(`已把「${entry.label}」写入当前聊天，未请求 AI。`);
    return;
  }

  const textarea = byId("send_textarea");
  if (!textarea) throw new Error("找不到酒馆输入框");
  const previous = textarea.value;
  const selectionStart = textarea.selectionStart ?? previous.length;
  const selectionEnd = textarea.selectionEnd ?? selectionStart;
  let nextValue = text;
  let nextCursor = cursor;
  if (entry.writeMode === "cursor") {
    nextValue = previous.slice(0, selectionStart) + text + previous.slice(selectionEnd);
    nextCursor = selectionStart + cursor;
  } else if (entry.writeMode === "end") {
    nextValue = previous + text;
    nextCursor = previous.length + cursor;
  } else if (entry.writeMode === "start") {
    nextValue = text + previous;
  }
  textarea.value = nextValue;
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.dispatchEvent(new Event("change", { bubbles: true }));
  textarea.focus();
  if (entry.action === "fill") textarea.setSelectionRange(nextCursor, nextCursor);

  if (entry.action === "send") {
    const sendButton = byId("send_but");
    if (!sendButton) throw new Error("找不到酒馆发送按钮");
    sendButton.click();
    setStatus(`已发送「${entry.label}」。`);
  } else {
    setStatus(`已把「${entry.label}」填入输入框，光标已定位。`);
  }
}

// ---------- 楼层隐藏 ----------

function parseFloorSelector(value) {
  const input = cleanText(value) || "last:1";
  if (!chat.length) throw new Error("当前聊天没有楼层");
  if (input.toLowerCase() === "all") return { start: 0, end: chat.length - 1 };
  const lastMatch = input.match(/^last:(\d+)$/i);
  if (lastMatch) {
    const count = Number(lastMatch[1]);
    if (count < 1) throw new Error("last:N 中的 N 必须大于 0");
    return { start: Math.max(0, chat.length - count), end: chat.length - 1 };
  }
  const rangeMatch = input.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
  if (!rangeMatch) throw new Error("范围格式无效；可用 3、2-5、last:3 或 all");
  const start = Number(rangeMatch[1]);
  const end = Number(rangeMatch[2] ?? rangeMatch[1]);
  if (start > end || end >= chat.length) throw new Error(`楼层范围无效；当前可用编号为 0-${chat.length - 1}`);
  return { start, end };
}

async function applyFloorVisibility(selector, unhide = false) {
  const { start, end } = parseFloorSelector(selector);
  const count = chat.slice(start, end + 1).filter(Boolean).length;
  await hideChatMessageRange(start, end, unhide);
  return count;
}

async function refreshTheme() {
  const themeName = String(power_user?.theme || byId("themes")?.value || "").trim();
  if (!themeName) throw new Error("当前没有可刷新的主题");
  await executeSlashCommandsWithOptions(`/theme ${themeName}`);
  setStatus(`已刷新主题「${themeName}」。`);
}

async function runTool(tool) {
  if (!isEnabled()) return;
  if (tool.id === "refreshTheme") return refreshTheme();
  if (tool.id === "hideFloors") return runFloorShortcut();
}

async function runFloorShortcut() {
  const keep = settings.floorShortcut.keep;
  const end = chat.length - keep - 1;
  if (end < 0) {
    setStatus(`当前只有 ${chat.length} 层，无需隐藏；会保留最近 ${keep} 层。`);
    return;
  }

  let selector = `0-${end}`;
  if (settings.floorShortcut.editBefore) {
    const value = globalThis.prompt("要隐藏哪些旧楼层？这里从 1 开始编号。", `1-${end + 1}`);
    if (value === null) return;
    const match = cleanText(value).match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) throw new Error("范围格式无效；例如 1-15");
    const start = Number(match[1]) - 1;
    const last = Number(match[2] ?? match[1]) - 1;
    selector = `${start}-${last}`;
  }
  const count = await applyFloorVisibility(selector);
  setStatus(`已隐藏 ${count} 个旧楼层，保留最近 ${keep} 层。`);
}

function registerFloorCommands() {
  for (const unhide of [false, true]) {
    const name = unhide ? "gc-unhide" : "gc-hide";
    if (SlashCommandParser.commands[name]) continue;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
      name,
      callback: async (_namedArgs, value) => {
        try {
          const count = await applyFloorVisibility(String(value || "last:1"), unhide);
          globalThis.toastr?.success?.(`已${unhide ? "恢复" : "隐藏"} ${count} 个楼层`, DISPLAY_NAME);
        } catch (error) {
          reportError(error, "楼层指令失败");
        }
        return "";
      },
      unnamedArgumentList: [SlashCommandArgument.fromProps({
        description: "楼层编号、范围、last:N 或 all；默认 last:1",
        typeList: [ARGUMENT_TYPE.STRING],
        isRequired: false,
        defaultValue: "last:1",
      })],
      helpString: `${unhide ? "恢复" : "隐藏"}聊天楼层。支持 3、2-5、last:3、all；编号从 0 开始，不删除消息。`,
    }));
  }
}

// ---------- 自动指令与文本注入 ----------

function activeAutomations() {
  const avatar = currentAvatar();
  return [
    ...settings.automations.global,
    ...(avatar ? settings.automations.characters[avatar] || [] : []),
  ].filter((item) => item.enabled && item.command.trim());
}

function automationRegex(source) {
  const literal = source.match(/^\/([\s\S]+)\/([a-z]*)$/i);
  if (literal) return new RegExp(literal[1], literal[2].replace(/[gy]/g, ""));
  return new RegExp(source, "i");
}

function automationVariableMatches(item) {
  const name = item.variableName.trim();
  if (!name) return true;
  const actual = item.variableScope === "global" ? getGlobalVariable(name) : getLocalVariable(name);
  const rawExpected = item.variableValue;
  const expected = rawExpected.trim() !== "" && Number.isFinite(Number(rawExpected)) ? Number(rawExpected) : rawExpected;
  const rule = item.variableOperator === "contains" ? "in" : item.variableOperator === "greater" ? "gt" : "eq";
  return evalBoolean(rule, actual, expected);
}

function automationPrimaryMatches(item, context) {
  const { kind, messageIndex, floor, tokenCount } = context;
  const isMessage = kind === "sent" || kind === "received";
  if (item.trigger === "beforeGenerate") return kind === "before";
  if (item.trigger === "afterGenerate") return kind === "received";
  if (item.trigger === "chatFloors") return isMessage && chat.length >= item.threshold;
  if (item.trigger === "chatTokens") return isMessage && tokenCount >= item.threshold;
  if (!isMessage) return false;

  if (item.trigger === "floor") {
    const remainder = floor % item.every;
    return remainder === 0 || (item.adjacent && remainder === 1 && floor > 1);
  }

  const isUser = item.trigger.startsWith("user");
  if ((isUser && kind !== "sent") || (!isUser && kind !== "received")) return false;
  const message = chat[messageIndex];
  if (!message) return false;
  const text = String(message.mes || "");
  if (item.trigger === "userRegex" || item.trigger === "aiRegex") {
    if (!item.keyword.trim()) return false;
    return automationRegex(item.keyword.trim()).test(text);
  }

  const keyword = item.keyword.trim().toLocaleLowerCase();
  if (!keyword) return false;
  const contains = text.toLocaleLowerCase().includes(keyword);
  return item.trigger.endsWith("Contains") ? contains : !contains;
}

function automationDueKey(item, context) {
  if (item.once === "chat") return `${item.id}:once:chat`;
  if (item.trigger === "floor") {
    const segment = context.floor % item.every === 0 ? context.floor : context.floor - 1;
    return `${item.id}:floor:${segment}`;
  }
  return `${item.id}:event:${context.eventId}`;
}

function recordAutomationLog(state, item, context, status, detail) {
  const logs = state.automationLogs ||= [];
  logs.push({
    time: Date.now(),
    itemId: item.id,
    label: item.label,
    trigger: AUTOMATION_TRIGGERS[item.trigger] || item.trigger,
    operation: AUTOMATION_OPERATIONS[item.operation] || item.operation,
    floor: context.floor,
    status,
    detail: String(detail || ""),
    content: String(item.command || "").slice(0, 180),
  });
  if (logs.length > AUTOMATION_LIMITS.logs) logs.splice(0, logs.length - AUTOMATION_LIMITS.logs);
}

function trimAutomationRuns(runs) {
  const keys = Object.keys(runs);
  if (keys.length <= AUTOMATION_LIMITS.runs) return;
  let remaining = keys.length - AUTOMATION_LIMITS.runs;
  for (const key of keys) {
    if (key.includes(":once:")) continue;
    delete runs[key];
    remaining--;
    if (remaining <= 0) break;
  }
}

async function executeAutomation(item) {
  if (item.operation === "command") {
    if (!item.command.trim().startsWith("/")) throw new Error("斜杠指令模式必须以 / 开头");
    const result = await executeSlashCommandsWithOptions(item.command, {
      handleParserErrors: false,
      handleExecutionErrors: false,
    });
    if (result?.isError) throw new Error(result.errorMessage || "指令执行失败");
    if (result?.isAborted) throw new Error(result.abortReason || "指令已中止");
    return result?.pipe ? `执行成功，返回：${String(result.pipe).slice(0, 120)}` : "指令执行成功";
  }

  const wantUser = item.operation === "userText";
  let targetIndex = -1;
  for (let index = chat.length - 1; index >= 0; index--) {
    const message = chat[index];
    if (!message || message.is_system || Boolean(message.is_user) !== wantUser) continue;
    targetIndex = index;
    break;
  }
  if (targetIndex < 0) throw new Error(`找不到可追加的${wantUser ? "用户" : "AI"}楼层`);
  const message = chat[targetIndex];
  message.mes = message.mes ? `${message.mes}\n\n${item.command}` : item.command;
  updateMessageBlock(targetIndex, message);
  await saveChatConditional();
  // 只广播内容更新，不发 MESSAGE_SENT/RECEIVED，避免文本注入再次触发本扩展。
  await eventSource.emit(event_types.MESSAGE_UPDATED, targetIndex);
  return `已追加到第 ${targetIndex + 1} 层（${wantUser ? "用户" : "AI"}）`;
}

async function handleFloorEvent(kind, messageId) {
  if (!isEnabled() || automationRunning) return;
  const messageIndex = Number.isInteger(messageId) ? messageId : chat.length - 1;
  if (kind !== "before" && messageIndex < 0) return;
  const chatId = getCurrentChatId() || "none";
  const eventId = kind === "before" ? `before:${++generationSequence}` : `${kind}:${messageIndex}`;
  const token = `${chatId}:${eventId}`;
  if (token === lastFloorToken) return;
  lastFloorToken = token;

  const items = activeAutomations();
  if (!items.length) return;
  const state = chat_metadata.gadgetCasket ||= {};
  if (state.automationLock) return;
  const runs = state.automationRuns ||= {};
  const lastRuns = state.automationLastRuns ||= {};
  const context = {
    kind,
    messageIndex,
    floor: kind === "before" ? chat.length : messageIndex + 1,
    eventId,
    tokenCount: 0,
  };
  const due = [];
  let settingsChanged = false;
  let tokenCountPromise = null;

  // 从异步条件计算开始就锁定执行链，运行期间的新事件全部忽略。
  automationRunning = true;
  try {
    for (const item of items) {
      try {
        if (item.trigger === "chatTokens") {
          tokenCountPromise ||= getTokenCountAsync(chat.filter((message) => !message.is_system).map((message) => String(message.mes || "")).join("\n"), 0);
          context.tokenCount = await tokenCountPromise;
        }
        if (!automationPrimaryMatches(item, context) || !automationVariableMatches(item)) continue;
        if (item.once === "character") {
          const avatar = currentAvatar();
          if (!avatar || settings.automationCharacterRuns[`${avatar}|${item.id}`]) continue;
        }
        const lastFloor = lastRuns[item.id];
        if (item.cooldown > 0 && Number.isFinite(lastFloor) && context.floor >= lastFloor && context.floor - lastFloor <= item.cooldown) continue;
        const key = automationDueKey(item, context);
        if (runs[key]) continue;
        due.push({ item, key });
      } catch (error) {
        item.enabled = false;
        settingsChanged = true;
        recordAutomationLog(state, item, context, "error", `条件错误，已自动停用：${error.message || error}`);
      }
    }

    const excess = due.splice(AUTOMATION_LIMITS.perEvent);
    for (const entry of excess) {
      recordAutomationLog(state, entry.item, context, "blocked", `超过每个事件 ${AUTOMATION_LIMITS.perEvent} 条上限，本次未执行`);
    }

    for (const entry of due) {
      const { item, key } = entry;
      const now = Date.now();
      if (!state.automationWindow || now - state.automationWindow.start >= 60000) {
        state.automationWindow = { start: now, count: 0 };
      }
      if (state.automationWindow.count >= AUTOMATION_LIMITS.perMinute) {
        state.automationLock = { time: now, reason: `一分钟内达到 ${AUTOMATION_LIMITS.perMinute} 条执行上限` };
        recordAutomationLog(state, item, context, "blocked", "触发频率保护，提示词已锁定；请检查条件后手动解除");
        setStatus("提示词触发过于频繁，已启动防失控保护。", true);
        globalThis.toastr?.warning?.("提示词已锁定，请在执行记录中检查并解除保护", DISPLAY_NAME);
        break;
      }

      state.automationWindow.count++;
      runs[key] = true;
      lastRuns[item.id] = context.floor;
      if (item.once === "character") {
        settings.automationCharacterRuns[`${currentAvatar()}|${item.id}`] = true;
        settingsChanged = true;
      }
      trimAutomationRuns(runs);
      saveMetadataDebounced();

      try {
        const detail = await executeAutomation(item);
        recordAutomationLog(state, item, context, "success", detail);
        setStatus(`已执行「${item.label}」。`);
      } catch (error) {
        recordAutomationLog(state, item, context, "error", error.message || String(error));
        reportError(error, `提示词「${item.label}」执行失败`);
      }
      if ((getCurrentChatId() || "none") !== chatId) {
        setStatus("聊天已切换，已停止本次事件的剩余提示词。", true);
        break;
      }
    }
  } finally {
    automationRunning = false;
    if (settingsChanged) saveSettings();
    saveMetadataDebounced();
    renderAutomationLogs();
    if (settingsChanged && byId("gc-auto-list")?.children.length) renderAutomationList();
  }
}

// ---------- 角色改名迁移 ----------

function migrateCharacterSettings(oldAvatar, newAvatar) {
  if (!oldAvatar || !newAvatar || oldAvatar === newAvatar) return;
  let changed = false;
  for (const kind of ["quickReplies", "automations"]) {
    const map = settings[kind].characters;
    if (!map[oldAvatar]) continue;
    map[newAvatar] = [...(map[newAvatar] || []), ...map[oldAvatar]];
    delete map[oldAvatar];
    changed = true;
  }
  for (const [name, avatar] of Object.entries(settings.qrBindings)) {
    if (avatar !== oldAvatar) continue;
    settings.qrBindings[name] = newAvatar;
    changed = true;
  }
  for (const [key, ran] of Object.entries(settings.automationCharacterRuns)) {
    if (!ran || !key.startsWith(`${oldAvatar}|`)) continue;
    settings.automationCharacterRuns[`${newAvatar}|${key.slice(oldAvatar.length + 1)}`] = true;
    delete settings.automationCharacterRuns[key];
    changed = true;
  }
  if (selectedQuickAvatar === oldAvatar) selectedQuickAvatar = newAvatar;
  if (changed) {
    saveSettings();
    refreshManager();
    ensureSendBar();
    if (!byId("gc-popover").hidden) renderPopover();
    setStatus("角色文件名已变化，角色专属配置已同步迁移。");
  }
}

// ---------- 图像增强 ----------

function avatarInfo(img) {
  const source = img.getAttribute("src") || "";
  try {
    const url = new URL(source, location.origin);
    const path = decodeURIComponent(url.pathname);
    if (url.pathname === "/thumbnail") {
      const type = url.searchParams.get("type");
      const file = url.searchParams.get("file");
      if (!file || (type !== "avatar" && type !== "persona")) return null;
      const encoded = encodeURIComponent(file);
      const base = type === "avatar" ? `/characters/${encoded}` : `/User Avatars/${encoded}`;
      // 酒馆原生的 .mes .avatar 点击处理器从 src 最后一个 = 后取文件名，
      // 保留 file= 参数它才能解析出正确文件名并打开原图。
      return { type, original: `${base}?file=${encoded}` };
    }
    if (path.startsWith("/characters/")) return { type: "avatar", original: null };
    if (path.startsWith("/User Avatars/")) return { type: "persona", original: null };
  } catch {
    return null;
  }
  return null;
}

function shouldCompensate(img) {
  for (let parent = img.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const filter = getComputedStyle(parent).filter;
    const inverted = /invert\(\s*(?:1|100%)\s*\)/.test(filter);
    const rotated = /hue-rotate\(\s*180deg\s*\)/.test(filter);
    if (inverted && rotated) return true;
  }
  return false;
}

function needsImageScan() {
  return isEnabled() && Boolean(settings.appearance.hdAvatar || settings.appearance.preserveColor);
}

const AVATAR_IMAGE_SELECTOR = [
  'img[src*="/thumbnail?"]',
  "img[data-gc-thumbnail]",
  ".character_select img",
  ".mes .avatar img",
  "#avatar_load_preview",
  "#character_popup img",
  ".persona_select img",
].join(",");

function processAvatarImage(img, enabled) {
  if (!img || img.tagName !== "IMG" || img.closest("#gc-panel, #gc-popover")) return;
  const info = avatarInfo(img);
  if (!info && !img.dataset.gcThumbnail) return;

  if (enabled && settings.appearance.hdAvatar && info?.original && !img.dataset.gcHdFailed) {
    if (!img.dataset.gcThumbnail) img.dataset.gcThumbnail = img.getAttribute("src") || "";
    if (!img.dataset.gcErrorBound) {
      img.dataset.gcErrorBound = "true";
      img.addEventListener("error", () => {
        if (!settings.appearance.hdAvatar || !img.dataset.gcThumbnail) return;
        img.dataset.gcHdFailed = "true";
        img.src = img.dataset.gcThumbnail;
      });
    }
    const original = new URL(info.original, location.origin).href;
    if (img.src !== original) img.src = original;
  } else if ((!enabled || !settings.appearance.hdAvatar) && img.dataset.gcThumbnail) {
    img.src = img.dataset.gcThumbnail;
    delete img.dataset.gcThumbnail;
    delete img.dataset.gcHdFailed;
  }

  img.classList.toggle("gc-color-compensation", Boolean(enabled && settings.appearance.preserveColor && shouldCompensate(img)));
}

function onAvatarImageLoad(event) {
  if (!needsImageScan()) return;
  const img = event.target;
  if (!(img instanceof HTMLImageElement) || !img.matches(AVATAR_IMAGE_SELECTOR)) return;
  processAvatarImage(img, true);
}

function scanAvatarImages() {
  imageFrame = 0;
  const enabled = isEnabled();
  const hasActiveFeature = enabled && (settings.appearance.hdAvatar || settings.appearance.preserveColor);
  if (!hasActiveFeature && !document.querySelector("img[data-gc-thumbnail], .gc-color-compensation")) return;
  for (const img of new Set(document.querySelectorAll(AVATAR_IMAGE_SELECTOR))) {
    processAvatarImage(img, enabled);
  }
}

function scheduleImageScan() {
  if (!needsImageScan() || imageFrame) return;
  imageFrame = requestAnimationFrame(scanAvatarImages);
}

function applyAppearance(retry = false) {
  if (retry) {
    document.querySelectorAll("img[data-gc-hd-failed]").forEach((img) => delete img.dataset.gcHdFailed);
  }
  if (!isEnabled() || !settings.appearance.preserveColor) {
    document.querySelectorAll(".gc-color-compensation").forEach((img) => img.classList.remove("gc-color-compensation"));
  }
  if (needsImageScan()) scheduleImageScan();
  else if (document.querySelector("img[data-gc-thumbnail]")) scanAvatarImages();
}

// ---------- 管理面板 ----------

// 底栏五页：指令 / 工具箱 / QR / 悬浮球 / 魔法棒；标题栏两页：皮肤 / 设置。
function switchPanelTab(tab) {
  if (!["quick", "toolbox", "qr", "fab", "wand", "skin", "settings"].includes(tab)) return;
  document.querySelectorAll("#gc-panel [data-gc-panel]").forEach((section) => {
    section.hidden = section.dataset.gcPanel !== tab;
  });
  document.querySelectorAll("#gc-settings-modal [data-gc-tab]").forEach((button) => {
    const active = button.dataset.gcTab === tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  // 切到收拢管理页时刷新一次，保证其它扩展后加的按钮也能出现。
  if (tab === "fab") renderFabManage();
  if (tab === "wand") renderWandManage();
  if (tab === "qr") renderQrManage();
  if (tab === "toolbox") {
    renderToolbox();
    renderTrayManage();
  }
}

function syncSettingsControls() {
  const master = byId("gc-master-toggle");
  if (master) {
    master.checked = isEnabled();
    master.title = isEnabled() ? "点击停用万物匣子" : "点击启用万物匣子";
    master.setAttribute("aria-checked", String(isEnabled()));
  }
  document.querySelectorAll("#gc-panel [data-setting]").forEach((input) => {
    input.checked = Boolean(getSetting(input.dataset.setting));
  });
  document.querySelectorAll('#gc-panel [data-setting^="features."]').forEach((input) => {
    input.disabled = !isEnabled();
    input.title = isEnabled() ? "" : "请先勾选标题左侧的万物匣子总开关";
  });
  const floorKeep = document.querySelector("#gc-panel [data-floor-keep]");
  if (floorKeep && Number(floorKeep.value) !== settings.floorShortcut.keep) floorKeep.value = String(settings.floorShortcut.keep);
  document.querySelectorAll("#gc-extension-controls [data-gc-entry]").forEach((input) => {
    input.checked = settings.entryPlacement?.[input.dataset.gcEntry] === true;
    input.disabled = !isEnabled();
    input.title = isEnabled() ? `把匣子入口放到${ENTRY_PLACEMENTS[input.dataset.gcEntry]}` : "请先勾选左侧的万物匣子总开关";
  });
  applyFabMiniSize();
}

function createOrderControls(kind, id) {
  const group = createElement("span", "gc-order-actions");
  for (const [direction, text, title] of [[-1, "↑", "上移"], [1, "↓", "下移"]]) {
    const button = createElement("button", "gc-button menu_button", text);
    button.type = "button";
    button.title = title;
    button.dataset.moveItem = kind;
    button.dataset.id = id;
    button.dataset.direction = String(direction);
    group.append(button);
  }
  return group;
}

function createEditorTool(label, insertText, title) {
  const button = createElement("button", "gc-button menu_button", label);
  button.type = "button";
  button.dataset.insertText = insertText;
  button.title = title;
  return button;
}

function batchKeyFor(kind, scope, avatar, id) {
  return `${scope}|${avatar || ""}|${id}`;
}

function createBatchSelect(kind, item, scope, avatar = "") {
  const label = createElement("label", "gc-enabled gc-batch-select");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = batchSelections[kind].has(batchKeyFor(kind, scope, avatar, item.id));
  input.dataset.batchItem = kind;
  input.setAttribute("aria-label", `选择${item.label}`);
  label.append(input);
  return label;
}

function syncBatchControls(kind) {
  const count = batchSelections[kind].size;
  const counter = byId(`gc-${kind}-batch-count`);
  if (counter) counter.textContent = count ? `已选 ${count} 项` : "未选择";
  document.querySelectorAll(`#gc-panel [data-batch-kind="${kind}"]`).forEach((button) => {
    button.disabled = button.dataset.batchAction !== "select" && count === 0;
  });
}

function selectedBatchEntries(kind) {
  const settingKey = kind === "quick" ? "quickReplies" : "automations";
  const groups = [{ scope: "global", avatar: "", items: settings[settingKey].global }];
  for (const [avatar, items] of Object.entries(settings[settingKey].characters)) {
    groups.push({ scope: "character", avatar, items });
  }
  const selected = [];
  for (const group of groups) {
    for (const item of group.items) {
      if (batchSelections[kind].has(batchKeyFor(kind, group.scope, group.avatar, item.id))) {
        selected.push({ ...group, item });
      }
    }
  }
  return selected;
}

function handleBatchAction(button) {
  const kind = button.dataset.batchKind;
  const action = button.dataset.batchAction;
  if (!batchSelections[kind]) return;
  if (action === "select") {
    const cards = [...document.querySelectorAll(`#gc-panel [data-gc-item="${kind}"]`)];
    const keys = cards.map((card) => batchKeyFor(kind, card.dataset.scope, card.dataset.avatar, card.dataset.id));
    const clear = keys.length > 0 && keys.every((key) => batchSelections[kind].has(key));
    for (const key of keys) clear ? batchSelections[kind].delete(key) : batchSelections[kind].add(key);
    document.querySelectorAll(`#gc-panel [data-gc-item="${kind}"]`).forEach((card) => {
      const key = batchKeyFor(kind, card.dataset.scope, card.dataset.avatar, card.dataset.id);
      const checkbox = card.querySelector("[data-batch-item]");
      if (checkbox) checkbox.checked = batchSelections[kind].has(key);
    });
    syncBatchControls(kind);
    return;
  }

  const selected = selectedBatchEntries(kind);
  if (!selected.length) return;
  if (action === "delete" && !globalThis.confirm(`确定删除选中的 ${selected.length} 个项目吗？`)) return;
  if (action === "enable" || action === "disable") {
    for (const entry of selected) entry.item.enabled = action === "enable";
  } else if (action === "delete") {
    for (const entry of selected) {
      const index = entry.items.findIndex((item) => item.id === entry.item.id);
      if (index >= 0) entry.items.splice(index, 1);
      batchSelections[kind].delete(batchKeyFor(kind, entry.scope, entry.avatar, entry.item.id));
    }
  } else {
    return;
  }
  saveSettings();
  kind === "quick" ? renderQuickList() : renderAutomationList();
  ensureSendBar();
  setStatus(action === "delete" ? `已删除 ${selected.length} 个项目。` : `已批量${action === "enable" ? "启用" : "停用"} ${selected.length} 个项目。`);
}

function createQuickCard(item, scope, avatar = "") {
  const card = createElement("article", "gc-editor-item");
  card.dataset.gcItem = "quick";
  card.dataset.id = item.id;
  card.dataset.scope = scope;
  card.dataset.avatar = avatar;

  const top = createElement("div", "gc-editor-top");
  const label = createInput("label", item.label, "按钮名称");
  label.setAttribute("aria-label", "按钮名称");
  top.append(createBatchSelect("quick", item, scope, avatar), label, createCheck("showOnBar", "固定", item.showOnBar), createCheck("enabled", "启用", item.enabled));

  const fields = createElement("div", "gc-editor-fields");
  const content = createElement("textarea", "gc-textarea text_pole");
  content.value = item.content;
  content.dataset.field = "content";
  content.placeholder = "支持真实换行；用 {{cursor}} 指定填入输入框后的光标位置";
  content.spellcheck = false;
  const contentField = createField("内容", content, true);
  const tools = createElement("div", "gc-editor-tools");
  tools.append(
    createEditorTool("插入光标", CURSOR_MARKER, "填入输入框后，光标停在这个标记的位置"),
    createEditorTool("换行", "\n", "在编辑框当前位置插入换行"),
  );
  contentField.append(tools);

  const action = createElement("select", "gc-select text_pole");
  action.dataset.field = "action";
  for (const [value, text] of Object.entries(ACTIONS)) {
    const option = createElement("option", "", text);
    option.value = value;
    option.selected = item.action === value;
    action.append(option);
  }
  fields.append(contentField, createField("点击后的动作", action));
  if (["fill", "send"].includes(item.action)) {
    const writeMode = createElement("select", "gc-select text_pole");
    writeMode.dataset.field = "writeMode";
    for (const [value, text] of Object.entries(WRITE_MODES)) {
      const option = createElement("option", "", text);
      option.value = value;
      option.selected = item.writeMode === value;
      writeMode.append(option);
    }
    fields.append(createField("输入写入方式", writeMode));
  }

  const bottom = createElement("div", "gc-editor-bottom");
  const controls = createElement("span", "gc-item-controls");
  controls.append(createOrderControls("quick", item.id), createDeleteButton("quick", item.id));
  bottom.append(
    createElement("span", "gc-item-kind", `${ACTIONS[item.action]}${["fill", "send"].includes(item.action) ? ` · ${WRITE_MODES[item.writeMode]}` : ""} · ${item.showOnBar ? "显示在输入栏" : "仅在匣子"}`),
    controls,
  );
  card.append(top, fields, bottom);
  return card;
}

function renderQuickCharacterSelect() {
  const select = byId("gc-character-select");
  if (!select) return;
  const list = Object.values(characters || {})
    .filter((character) => character?.avatar)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "zh-CN"));
  if (!list.some((character) => character.avatar === selectedQuickAvatar)) {
    selectedQuickAvatar = currentAvatar() || list[0]?.avatar || "";
  }
  select.replaceChildren();
  if (!list.length) {
    const option = createElement("option", "", "暂无可选角色");
    option.value = "";
    select.append(option);
    select.disabled = true;
    return;
  }
  select.disabled = false;
  for (const character of list) {
    const option = createElement("option", "", `${character.name}${character.avatar === currentAvatar() ? "（当前）" : ""}`);
    option.value = character.avatar;
    option.selected = character.avatar === selectedQuickAvatar;
    select.append(option);
  }
}

function renderQuickCollection(hostId, scope, avatar = "") {
  const host = byId(hostId);
  if (!host) return;
  host.replaceChildren();
  const items = getCollection("quickReplies", scope, false, avatar) || [];
  if (!items.length) {
    host.append(createElement("div", "gc-empty", scope === "character" && !avatar ? "请先打开单角色聊天。" : "还没有项目，点击「新增」。"));
    return;
  }
  for (const item of items) host.append(createQuickCard(item, scope, avatar));
}

function renderQuickList() {
  renderQuickCharacterSelect();
  renderQuickCollection("gc-quick-global-list", "global");
  renderQuickCollection("gc-quick-character-list", "character", selectedQuickAvatar);
  syncBatchControls("quick");
}

function automationDescription(item) {
  let primary;
  if (item.trigger === "floor") primary = `绝对楼层 ${item.every} 的倍数${item.adjacent ? "，兼容相邻下一层" : ""}`;
  else if (["chatFloors", "chatTokens"].includes(item.trigger)) primary = `${AUTOMATION_TRIGGERS[item.trigger]} ${item.threshold}`;
  else if (["beforeGenerate", "afterGenerate"].includes(item.trigger)) primary = AUTOMATION_TRIGGERS[item.trigger];
  else primary = `${AUTOMATION_TRIGGERS[item.trigger]}：${item.keyword || "未填写条件"}`;
  const guards = [];
  if (item.once !== "none") guards.push(AUTOMATION_ONCE[item.once]);
  if (item.cooldown > 0) guards.push(`执行后跳过 ${item.cooldown} 层`);
  if (item.variableName.trim()) guards.push(`${item.variableScope === "global" ? "全局" : "聊天"}变量 ${item.variableName} ${VARIABLE_OPERATORS[item.variableOperator]} ${item.variableValue}`);
  return `${AUTOMATION_OPERATIONS[item.operation]} · ${primary}${guards.length ? ` · ${guards.join(" · ")}` : ""}`;
}

function renderAutomationLogs() {
  const host = byId("gc-auto-logs");
  if (!host) return;
  const state = asObject(chat_metadata.gadgetCasket);
  const logs = Array.isArray(state.automationLogs) ? state.automationLogs : [];
  const lock = asObject(state.automationLock);
  const safety = byId("gc-auto-safety");
  if (safety) {
    safety.textContent = lock.time
      ? `防失控保护已锁定：${lock.reason || "触发过于频繁"}`
      : `每个事件最多 ${AUTOMATION_LIMITS.perEvent} 条，每分钟最多 ${AUTOMATION_LIMITS.perMinute} 条。`;
  }
  const unlock = document.querySelector("[data-gc-auto-unlock]");
  if (unlock) unlock.disabled = !lock.time;
  host.replaceChildren();
  if (!logs.length) {
    host.append(createElement("div", "gc-empty", "当前聊天还没有执行记录。"));
    return;
  }
  for (const log of logs.slice(-30).reverse()) {
    const entry = createElement("div", `gc-log-entry${log.status === "success" ? "" : " is-error"}`);
    entry.title = String(log.content || "");
    const status = log.status === "success" ? "成功" : log.status === "blocked" ? "已拦截" : "失败";
    entry.append(
      createElement("strong", "", `${status} · ${log.label || "未命名项目"}`),
      createElement("span", "", `${new Date(log.time).toLocaleString("zh-CN", { hour12: false })} · ${log.trigger || "未知触发"} · 第 ${log.floor ?? 0} 层`),
      createElement("small", "", `${log.operation || "执行"} · ${log.detail || ""}${log.content ? ` · ${log.content}` : ""}`),
    );
    host.append(entry);
  }
}

function renderToolbox() {
  const host = byId("gc-tool-list");
  if (!host) return;
  host.replaceChildren();
  for (const tool of TOOL_DEFS) {
    const card = createElement("div", "gc-tool-card");
    card.append(createElement("span", "gc-entry-label", tool.label));
    const group = createElement("div", "gc-scope");
    group.setAttribute("aria-label", `${tool.label}放置位置`);
    for (const [value, label] of Object.entries(TOOL_PLACEMENTS)) {
      const button = createElement("button", "menu_button", label);
      button.type = "button";
      button.dataset.toolPlacement = tool.id;
      button.dataset.place = value;
      button.classList.toggle("active", settings.toolPlacement?.[tool.id] === value);
      group.append(button);
    }
    card.append(group);
    host.append(card);
  }
}

function createTrayCard(item, groupId) {
  const card = createElement("article", "gc-editor-item");
  card.dataset.gcTray = groupId;
  card.dataset.id = item.id;
  const top = createElement("div", "gc-editor-top");
  const label = createInput("label", item.label, "指令名称");
  label.setAttribute("aria-label", "指令名称");
  top.append(label, createCheck("enabled", "启用", item.enabled));
  const fields = createElement("div", "gc-editor-fields");
  const content = createElement("textarea", "gc-textarea text_pole");
  content.value = item.content;
  content.dataset.field = "content";
  content.placeholder = "输入这条指令的内容；支持真实换行与 {{cursor}}";
  content.spellcheck = false;
  const contentField = createField("内容", content, true);
  const tools = createElement("div", "gc-editor-tools");
  tools.append(
    createEditorTool("插入光标", CURSOR_MARKER, "填入输入框后，光标停在这个标记的位置"),
    createEditorTool("换行", "\n", "在编辑框当前位置插入换行"),
  );
  contentField.append(tools);
  const action = createSelect("action", ACTIONS, item.action);
  fields.append(contentField, createField("点击后的动作", action));
  if (["fill", "send"].includes(item.action)) {
    fields.append(createField("输入写入方式", createSelect("writeMode", WRITE_MODES, item.writeMode)));
  }
  const bottom = createElement("div", "gc-editor-bottom");
  const controls = createElement("span", "gc-item-controls");
  const del = createElement("button", "gc-button menu_button redWarningBG", "删除");
  del.type = "button";
  del.dataset.gcTrayDelete = groupId;
  del.dataset.id = item.id;
  controls.append(del);
  bottom.append(createElement("span", "gc-item-kind", ACTIONS[item.action]), controls);
  card.append(top, fields, bottom);
  return card;
}

function renderTrayManage() {
  for (const group of TRAY_GROUPS) {
    const host = byId(`gc-tray-${group.id}-list`);
    if (!host) continue;
    host.replaceChildren();
    const items = settings.trayItems?.[group.id] || [];
    if (!items.length) {
      host.append(createElement("div", "gc-empty", "还没有指令，点「新增」添加。"));
      continue;
    }
    for (const item of items) host.append(createTrayCard(item, group.id));
  }
}

function addTrayItem(groupId) {
  if (!Object.hasOwn(settings.trayItems || {}, groupId)) return;
  const item = normalizeQuick({ label: `新${groupId === "plot" ? "剧情选项" : "日程"}`, content: "" });
  settings.trayItems[groupId].push(item);
  saveSettings();
  renderTrayManage();
  renderFabTray();
  setStatus("已新增指令，填写内容后即会显示在悬浮条里。");
}

function renderAutomationList() {
  const host = byId("gc-auto-list");
  if (!host) return;
  host.replaceChildren();
  byId("gc-auto-scope-note").textContent = scopeNote(autoScope);
  document.querySelectorAll("[data-gc-auto-scope]").forEach((button) => {
    button.classList.toggle("active", button.dataset.gcAutoScope === autoScope);
  });

  const items = getCollection("automations", autoScope) || [];
  if (!items.length) {
    host.append(createElement("div", "gc-empty", autoScope === "character" && !currentAvatar() ? "请先打开单角色聊天。" : "还没有项目，点击「新增」。"));
  }

  for (const item of items) {
    const avatar = autoScope === "character" ? currentAvatar() : "";
    const card = createElement("article", "gc-editor-item");
    card.dataset.gcItem = "auto";
    card.dataset.id = item.id;
    card.dataset.scope = autoScope;
    card.dataset.avatar = avatar;

    const top = createElement("div", "gc-editor-top");
    const label = createInput("label", item.label, "提示词名称");
    label.setAttribute("aria-label", "提示词名称");
    top.append(createBatchSelect("auto", item, autoScope, avatar), label, createCheck("enabled", "启用", item.enabled));

    const fields = createElement("div", "gc-editor-fields automation");
    const command = createElement("textarea", "gc-textarea text_pole");
    command.value = item.command;
    command.dataset.field = "command";
    command.spellcheck = false;
    command.placeholder = item.operation === "command" ? "/gc-hide last:1" : "要追加到最近匹配楼层的文本";
    const operation = createSelect("operation", AUTOMATION_OPERATIONS, item.operation);
    const trigger = createSelect("trigger", AUTOMATION_TRIGGERS, item.trigger);
    fields.append(
      createField(item.operation === "command" ? "斜杠指令" : "追加文本", command, true),
      createField("执行方式", operation),
      createField("触发条件", trigger),
    );

    if (item.trigger === "floor") {
      fields.append(
        createField("楼层倍数", createNumberInput("every", item.every)),
        createField("相邻楼层", createCheck("adjacent", "允许 10–11、20–21 只触发一次", item.adjacent)),
      );
    } else if (["chatFloors", "chatTokens"].includes(item.trigger)) {
      const labelText = item.trigger === "chatFloors" ? "达到楼层数" : "未隐藏正文 Token 达到";
      fields.append(createField(labelText, createNumberInput("threshold", item.threshold), true));
    } else if (!["beforeGenerate", "afterGenerate"].includes(item.trigger)) {
      const isRegex = item.trigger.endsWith("Regex");
      const keyword = createInput("keyword", item.keyword, isRegex ? "例如 \\d{4}-\\d{2}-\\d{2}，或 /pattern/i" : "不区分大小写");
      fields.append(createField(isRegex ? "正则表达式" : "关键词", keyword, true));
    }

    const advanced = createElement("details", "gc-automation-advanced");
    advanced.open = item.once !== "none" || item.cooldown > 0 || Boolean(item.variableName.trim());
    advanced.append(createElement("summary", "", "一次性、冷却与变量条件"));
    const guards = createElement("div");
    guards.append(
      createField("触发次数", createSelect("once", AUTOMATION_ONCE, item.once)),
      createField("冷却（执行后跳过 N 层）", createNumberInput("cooldown", item.cooldown, 0)),
      createField("变量作用域", createSelect("variableScope", { local: "聊天变量", global: "全局变量" }, item.variableScope)),
      createField("变量名（留空则不检查）", createInput("variableName", item.variableName, "例如 好感度")),
      createField("变量比较", createSelect("variableOperator", VARIABLE_OPERATORS, item.variableOperator)),
      createField("比较值", createInput("variableValue", item.variableValue, "例如 80")),
    );
    advanced.append(guards);
    fields.append(advanced);

    const bottom = createElement("div", "gc-editor-bottom");
    const controls = createElement("span", "gc-item-controls");
    controls.append(createOrderControls("auto", item.id), createDeleteButton("auto", item.id));
    bottom.append(createElement("span", "gc-item-kind", automationDescription(item)), controls);
    card.append(top, fields, bottom);
    host.append(card);
  }
  syncBatchControls("auto");
  renderAutomationLogs();
}

function renderWandManage() {
  const allItems = wandItems();
  for (const source of ["extensions", "options"]) {
    const host = byId(`gc-wand-${source}-manage`);
    if (!host) continue;
    host.replaceChildren();
    const items = allItems.filter((item) => item.source === source);
    if (!items.length) {
      host.append(createElement("div", "gc-empty", source === "extensions" ? "未检测到魔法棒项目。" : "未检测到原生工具栏项目。"));
      continue;
    }
    for (const item of items) {
      const current = tableDisplayAction("wand", item.key);
      const row = createElement("div", "gc-table-row gc-wand-row");
      row.append(createElement("span", "gc-table-name", item.label));
      row.append(
        createTableCheck("wand", item.key, "tuck", current),
        createTableCheck("wand", item.key, "hidden", current),
      );
      row.title = item.label;
      host.append(row);
    }
  }
  syncTableEditButtons("wand");
}

function renderNativeQrSets(host, records) {
  host.replaceChildren();
  if (!records.length) {
    host.append(createElement("div", "gc-empty", "这个分组目前没有 QR。"));
    return;
  }
  for (const record of records) {
    const set = record.link.set;
    const boundCharacter = characterForAvatar(record.boundAvatar);
    const card = createElement("div", "gc-qr-native-set");
    const head = createElement("div", "gc-qr-native-head");
    const scope = record.scope === "character" ? "角色" : record.scope === "chat" ? "本聊天" : "全局";
    head.append(createElement("strong", "", `${record.setName} · ${scope}`));

    const bind = createElement("button", "gc-button menu_button", record.boundAvatar ? "解绑" : "绑定当前卡");
    bind.type = "button";
    bind.dataset.qrBind = record.setName;
    if (record.boundAvatar && record.boundAvatar !== currentAvatar()) bind.textContent = "改绑当前卡";
    bind.title = record.boundAvatar
      ? `当前绑定：${boundCharacter?.name || record.boundAvatar}`
      : "让这个 QR 组只在当前角色卡面出现";
    head.append(bind);
    card.append(head);

    const labels = (set?.qrList || []).filter((qr) => !qr.isHidden).map((qr) => qr.label || `QR ${qr.id}`);
    const binding = record.boundAvatar ? `绑定：${boundCharacter?.name || record.boundAvatar}` : "未限定角色";
    card.append(createElement("div", "gc-qr-native-items", `${binding} · ${labels.length} 项${labels.length ? `：${labels.join("、")}` : ""}`));
    host.append(card);
  }
}

function renderQrManage() {
  const host = byId("gc-qr-manage");
  if (!host) return;
  host.replaceChildren();
  if (!globalThis.quickReplyApi?.settings) {
    host.append(createElement("div", "gc-empty", "未检测到 Quick Reply。"));
    syncTableEditButtons("qr");
    return;
  }
  const sets = qrSetRecords();
  if (!sets.length) {
    host.append(createElement("div", "gc-empty", "当前没有原生 QR 组。"));
    syncTableEditButtons("qr");
    return;
  }
  for (const set of sets) {
    const current = tableDisplayAction("qr", set.setName);
    const row = createElement("div", "gc-table-row");
    row.append(createElement("span", "gc-table-name", set.setName));
    row.append(
      createTableCheck("qr", set.setName, "show", current),
      createTableCheck("qr", set.setName, "tuck", current),
      createTableCheck("qr", set.setName, "hidden", current),
    );
    row.title = set.setName;
    host.append(row);
  }
  syncTableEditButtons("qr");
}

function renderFabManage() {
  const host = byId("gc-fab-manage");
  if (!host) return;
  host.replaceChildren();
  const records = fabRecords(true);
  if (!records.length) host.append(createElement("div", "gc-empty", "未检测到其它扩展的悬浮按钮。"));
  for (const record of records) {
    const current = tableDisplayAction("fab", record.key);
    const row = createElement("div", "gc-table-row gc-fab-row");
    row.dataset.id = record.key;
    row.append(createElement("span", "gc-table-name", record.label));
    row.append(
      createTableCheck("fab", record.key, "fab", current),
      createTableCheck("fab", record.key, "qr", current),
      createTableCheck("fab", record.key, "hidden", current),
    );
    row.title = record.label;
    host.append(row);
  }
  syncTableEditButtons("fab");
  renderCapsule();
}

function refreshManager() {
  syncSettingsControls();
  renderFabManage();
  renderQuickList();
  renderAutomationList();
  renderWandManage();
  renderQrManage();
  renderToolbox();
  renderTrayManage();
}

function addItem(kind, requestedScope = "") {
  const isQuick = kind === "quick";
  const scope = isQuick ? requestedScope || "global" : autoScope;
  const avatar = scope === "character" ? (isQuick ? selectedQuickAvatar : currentAvatar()) : "";
  const settingKey = isQuick ? "quickReplies" : "automations";
  const collection = getCollection(settingKey, scope, true, avatar);
  if (!collection) {
    setStatus("请先打开一个单角色聊天，再新增角色专属项目。", true);
    globalThis.toastr?.warning?.("请先打开一个单角色聊天", DISPLAY_NAME);
    return;
  }
  collection.push(isQuick
    ? normalizeQuick({ label: "新快捷输入", content: "", action: "fill", enabled: true })
    : normalizeAutomation({ label: "新提示词", every: 10, command: "", trigger: "floor", adjacent: true, enabled: false }));
  saveSettings();
  isQuick ? renderQuickList() : renderAutomationList();
  ensureSendBar();
  setStatus(isQuick ? "已新增快捷输入；勾选「固定」会直接显示在发送键左侧。" : "已新增提示词；填写内容后再启用。");
}

function collectionForCard(card, kind) {
  return getCollection(kind, card.dataset.scope || "global", false, card.dataset.avatar || currentAvatar()) || [];
}

function updateEditorField(target) {
  const trayCard = target.closest("[data-gc-tray]");
  if (trayCard) {
    const field = target.dataset.field;
    const groupId = trayCard.dataset.gcTray;
    const item = settings.trayItems?.[groupId]?.find((entry) => entry.id === trayCard.dataset.id);
    if (!item || !field) return;
    item[field] = target.type === "checkbox" ? target.checked : target.value;
    saveSettings();
    renderFabTray();
    if (field === "action") renderTrayManage();
    return;
  }
  const card = target.closest("[data-gc-item]");
  const field = target.dataset.field;
  if (!card || !field) return;
  const isQuick = card.dataset.gcItem === "quick";
  const kind = isQuick ? "quickReplies" : "automations";
  const item = collectionForCard(card, kind).find((entry) => entry.id === card.dataset.id);
  if (!item) return;

  let value = target.type === "checkbox" ? target.checked : target.value;
  if (["every", "threshold"].includes(field)) value = Math.max(1, Math.floor(Number(value) || 1));
  if (field === "cooldown") value = Math.min(10000, Math.max(0, Math.floor(Number(value) || 0)));
  item[field] = value;
  saveSettings();
  if (isQuick && (field === "showOnBar" || field === "enabled" || field === "label")) ensureSendBar();
  if (!isQuick) {
    const description = card.querySelector(".gc-item-kind");
    if (description) description.textContent = automationDescription(item);
  }
  if (isQuick && field === "action") renderQuickList();
  if (!isQuick && ["every", "trigger", "adjacent", "operation"].includes(field)) renderAutomationList();
}

function moveEditorItem(button) {
  const card = button.closest("[data-gc-item]");
  if (!card) return;
  const isQuick = card.dataset.gcItem === "quick";
  const kind = isQuick ? "quickReplies" : "automations";
  const collection = collectionForCard(card, kind);
  const index = collection.findIndex((item) => item.id === card.dataset.id);
  const target = index + Number(button.dataset.direction);
  if (index < 0 || target < 0 || target >= collection.length) return;
  [collection[index], collection[target]] = [collection[target], collection[index]];
  saveSettings();
  isQuick ? renderQuickList() : renderAutomationList();
  ensureSendBar();
  setStatus("排序已保存。");
}

function insertEditorText(button) {
  const textarea = button.closest("[data-gc-item]")?.querySelector("textarea[data-field=content]");
  if (!textarea) return;
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? start;
  textarea.setRangeText(button.dataset.insertText || "", start, end, "end");
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.focus();
}

function updateTableChoice(target, enabled) {
  const { tableAction: kind, key, action } = target.dataset;
  if (!tableEditing[kind]) return;
  const desired = enabled ? action : "";
  if (tableDisplayAction(kind, key) === desired) {
    target.checked = desired === action;
    return;
  }
  const draft = tableDrafts[kind];
  if (kind === "fab") {
    draft.fabTucked = draft.fabTucked.filter((item) => item !== key);
    draft.fabQr = draft.fabQr.filter((item) => item !== key);
    draft.fabHidden = draft.fabHidden.filter((item) => item !== key);
    if (enabled) {
      const field = action === "fab" ? "fabTucked" : action === "qr" ? "fabQr" : "fabHidden";
      draft[field].push(key);
    }
  } else if (kind === "qr") {
    if (enabled) draft.qrModes[key] = action;
    else delete draft.qrModes[key];
  } else {
    draft.wandHidden = draft.wandHidden.filter((item) => item !== key);
    draft.wandTucked = draft.wandTucked.filter((item) => item.key !== key);
    if (enabled) {
      if (action === "hidden") draft.wandHidden.push(key);
      else {
        const label = target.closest(".gc-table-row")?.querySelector(".gc-table-name")?.textContent || findWandItem(key)?.label || key;
        draft.wandTucked.push({ key, label });
      }
    }
  }
  const row = target.closest(".gc-table-row");
  row?.querySelectorAll("input[data-table-action]").forEach((input) => {
    input.checked = tableDisplayAction(kind, key) === input.dataset.action;
  });
}

function tablePointerInput(event) {
  return event.target.closest?.(".gc-table-check")?.querySelector("input[data-table-action]") || null;
}

function startTablePointer(event) {
  if (event.button !== 0) return;
  const input = tablePointerInput(event);
  if (!input || input.disabled || !tableEditing[input.dataset.tableAction]) return;
  event.preventDefault();
  tablePointer = {
    id: event.pointerId,
    kind: input.dataset.tableAction,
    action: input.dataset.action,
    checked: !input.checked,
  };
  suppressTableClickUntil = Date.now() + 500;
  updateTableChoice(input, tablePointer.checked);
}

function moveTablePointer(event) {
  if (!tablePointer || event.pointerId !== tablePointer.id) return;
  event.preventDefault();
  const element = document.elementFromPoint(event.clientX, event.clientY);
  const input = element?.closest?.(".gc-table-check")?.querySelector("input[data-table-action]");
  if (!input || input.disabled) return;
  if (input.dataset.tableAction !== tablePointer.kind || input.dataset.action !== tablePointer.action) return;
  updateTableChoice(input, tablePointer.checked);
}

function endTablePointer(event) {
  if (!tablePointer || event.pointerId !== tablePointer.id) return;
  tablePointer = null;
  suppressTableClickUntil = Date.now() + 350;
}

function suppressTableClick(event) {
  if (Date.now() >= suppressTableClickUntil || !event.target.closest?.(".gc-table-check")) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  suppressTableClickUntil = 0;
}

function handleTuckChange(target) {
  if (target.dataset.tableAction) {
    updateTableChoice(target, target.checked);
    return true;
  }
  if ("wandTuck" in target.dataset) {
    const key = target.dataset.wandTuck;
    if (target.checked) {
      if (!settings.wandTucked.some((record) => record.key === key)) {
        settings.wandTucked.push({ key, label: findWandItem(key)?.label || key });
      }
    } else {
      settings.wandTucked = settings.wandTucked.filter((record) => record.key !== key);
    }
    saveSettings();
    applyWandTuck();
    setStatus(target.checked ? "已收进匣子。" : "已放回菜单。");
    return true;
  }
  return false;
}

async function handlePanelClick(event) {
  const button = event.target.closest("button");
  if (!button) return;

  if (button.dataset.gcTab) {
    switchPanelTab(button.dataset.gcTab);
    return;
  }
  if (button.hasAttribute("data-gc-update")) return updateGadgetCasket(button);
  if (button.dataset.gcTableEdit) {
    const kind = button.dataset.gcTableEdit;
    tableEditing[kind] ? finishTableEdit(kind, true) : startTableEdit(kind);
    return;
  }
  if (button.dataset.gcTableCancel) return finishTableEdit(button.dataset.gcTableCancel, false);
  if (button.dataset.batchAction) return handleBatchAction(button);
  if (button.hasAttribute("data-gc-export")) return exportGadgetSettings();
  if (button.hasAttribute("data-gc-import")) return byId("gc-import-file").click();
  if (button.hasAttribute("data-gc-auto-unlock")) {
    const state = chat_metadata.gadgetCasket ||= {};
    delete state.automationLock;
    state.automationWindow = { start: Date.now(), count: 0 };
    saveMetadataDebounced();
    renderAutomationLogs();
    setStatus("防失控保护已解除；原有一次性和冷却记录仍保留。");
    return;
  }
  if (button.hasAttribute("data-gc-auto-clear-logs")) {
    if (!globalThis.confirm("确定清空当前聊天的提示词执行记录吗？不会重置一次性或冷却状态。")) return;
    const state = chat_metadata.gadgetCasket ||= {};
    state.automationLogs = [];
    saveMetadataDebounced();
    renderAutomationLogs();
    setStatus("当前聊天的提示词执行记录已清空。");
    return;
  }
  if ("insertText" in button.dataset) return insertEditorText(button);
  if (button.dataset.moveItem) return moveEditorItem(button);
  if (button.dataset.qrBind) {
    const name = button.dataset.qrBind;
    const bound = settings.qrBindings[name] || "";
    const avatar = currentAvatar();
    if (bound && bound === avatar) {
      // 空字符串是显式解绑标记，角色 QR 不会在下次同步时被自动绑回去。
      settings.qrBindings[name] = "";
      setStatus(`已解除「${name}」的角色绑定。`);
    } else {
      if (!avatar) {
        setStatus("请先打开一个单角色聊天，再绑定 QR。", true);
        return;
      }
      settings.qrBindings[name] = avatar;
      setStatus(`已把「${name}」绑定到 ${currentCharacter()?.name || avatar}。`);
    }
    saveSettings();
    applyQrTuck();
    renderQrManage();
    if (!byId("gc-popover").hidden) renderPopover();
    return;
  }
  if (button.hasAttribute("data-gc-floor-shortcut")) {
    button.disabled = true;
    try {
      await runFloorShortcut();
    } finally {
      button.disabled = false;
    }
    return;
  }
  if (button.hasAttribute("data-gc-add-quick")) return addItem("quick", button.dataset.gcAddQuick);
  if (button.hasAttribute("data-gc-add-auto")) return addItem("auto");
  if (button.dataset.gcAddTray) return addTrayItem(button.dataset.gcAddTray);
  if (button.dataset.gcTrayDelete) {
    const groupId = button.dataset.gcTrayDelete;
    const items = settings.trayItems?.[groupId];
    const index = items?.findIndex((item) => item.id === button.dataset.id) ?? -1;
    if (index < 0 || !globalThis.confirm("确定删除这条指令吗？")) return;
    items.splice(index, 1);
    saveSettings();
    renderTrayManage();
    renderFabTray();
    setStatus("指令已删除。");
    return;
  }
  if (button.dataset.toolPlacement) {
    const id = button.dataset.toolPlacement;
    const place = button.dataset.place;
    if (!TOOL_DEFS.some((tool) => tool.id === id) || !Object.hasOwn(TOOL_PLACEMENTS, place)) return;
    settings.toolPlacement[id] = place;
    saveSettings();
    applyEntrySettings();
    renderToolbox();
    setStatus(`「${TOOL_DEFS.find((tool) => tool.id === id).label}」已放到${TOOL_PLACEMENTS[place]}。`);
    return;
  }
  if (button.dataset.gcTheme) {
    const cur = ["auto", "light", "dark"].includes(settings.fabStyle.theme) ? settings.fabStyle.theme : "auto";
    const theme = cur === "auto" ? "light" : cur === "light" ? "dark" : "auto";
    settings.fabStyle.theme = theme;
    saveSettings();
    applyFabTheme();
    setStatus(theme === "auto" ? "悬浮球皮肤：跟随酒馆主题。" : theme === "light" ? "悬浮球皮肤：白天。" : "悬浮球皮肤：黑夜。");
    return;
  }
  if (button.dataset.gcAutoScope) {
    autoScope = button.dataset.gcAutoScope;
    batchSelections.auto.clear();
    return renderAutomationList();
  }
  if (button.dataset.deleteItem) {
    const card = button.closest("[data-gc-item]");
    const isQuick = button.dataset.deleteItem === "quick";
    const kind = isQuick ? "quickReplies" : "automations";
    const collection = card ? collectionForCard(card, kind) : [];
    const index = collection.findIndex((item) => item.id === button.dataset.id);
    if (index < 0 || !globalThis.confirm("确定删除这个项目吗？此操作不会影响其他项目。")) return;
    collection.splice(index, 1);
    saveSettings();
    isQuick ? renderQuickList() : renderAutomationList();
    ensureSendBar();
    setStatus("项目已删除。");
    return;
  }
  if (button.dataset.gcFloor) {
    button.disabled = true;
    try {
      const count = await applyFloorVisibility(byId("gc-floor-selector").value, button.dataset.gcFloor === "unhide");
      setStatus(`已${button.dataset.gcFloor === "unhide" ? "恢复" : "隐藏"} ${count} 个楼层，并保存当前聊天。`);
    } catch (error) {
      reportError(error, "楼层操作失败");
    } finally {
      button.disabled = false;
    }
  }
}

function handlePanelInput(event) {
  const target = event.target;
  if (target.dataset.batchItem) {
    if (event.type !== "change") return;
    const kind = target.dataset.batchItem;
    const card = target.closest("[data-gc-item]");
    if (!card) return;
    const key = batchKeyFor(kind, card.dataset.scope, card.dataset.avatar, card.dataset.id);
    target.checked ? batchSelections[kind].add(key) : batchSelections[kind].delete(key);
    syncBatchControls(kind);
    return;
  }
  if (target.id === "gc-character-select") {
    if (event.type !== "change") return;
    selectedQuickAvatar = target.value;
    batchSelections.quick.clear();
    renderQuickList();
    return;
  }
  if (target.hasAttribute("data-floor-keep")) {
    if (event.type !== "change") return;
    settings.floorShortcut.keep = Math.min(200, Math.max(1, Math.round(Number(target.value) || 15)));
    target.value = String(settings.floorShortcut.keep);
    saveSettings();
    if (!byId("gc-popover").hidden) renderPopover();
    setStatus(`隐藏旧楼层时会保留最近 ${settings.floorShortcut.keep} 层。`);
    return;
  }
  if (target.dataset.setting) {
    if (event.type !== "change") return;
    setSetting(target.dataset.setting, target.checked);
    // 「启用悬浮球 / 快速回复」与「放置位置」是同一个入口，同步状态，避免出现勾了却看不到的假开关。
    const mirror = { "features.quickReplies": "quick" }[target.dataset.setting];
    if (mirror && settings.entryPlacement) settings.entryPlacement[mirror] = target.checked;
    saveSettings();
    applyEntrySettings();
    applyAppearance(true);
    syncSettingsControls();
    setStatus("设置已保存。");
    return;
  }
  if (event.type === "change" && handleTuckChange(target)) return;
  if (!target.dataset.field) return;
  if (event.type === "input" && (target.type === "checkbox" || target.type === "number" || target.tagName === "SELECT")) return;
  updateEditorField(target);
}

async function loadManifestVersion() {
  try {
    const response = await fetch(new URL("../manifest.json", import.meta.url), { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const manifest = await response.json();
    byId("gc-version").textContent = `Ver ${manifest.version}`;
    const extVersion = byId("gc-ext-version");
    if (extVersion) extVersion.textContent = `Ver ${manifest.version}`;
  } catch (error) {
    byId("gc-version").textContent = "Ver 未知";
    const extVersion = byId("gc-ext-version");
    if (extVersion) extVersion.textContent = "Ver 未知";
    console.warn(`[${DISPLAY_NAME}] 版本号读取失败`, error);
  }
}

async function updateGadgetCasket(button) {
  button.disabled = true;
  button.textContent = "检查中…";
  setStatus("正在连接酒馆更新服务…");
  try {
    const response = await fetch("/api/extensions/update", {
      method: "POST",
      headers: getRequestHeaders(),
      body: JSON.stringify({
        extensionName: EXTENSION_ID.replace("third-party", ""),
        global: extensionTypes[EXTENSION_ID] === "global",
      }),
    });
    if (!response.ok) throw new Error(await response.text() || `HTTP ${response.status}`);
    const data = await response.json();
    if (data.isUpToDate) {
      setStatus("万物匣子已是最新版本。");
      globalThis.toastr?.success?.("万物匣子已是最新版本");
    } else {
      const commit = data.shortCommitHash ? `（${data.shortCommitHash}）` : "";
      setStatus(`更新成功${commit}，即将刷新页面…`);
      globalThis.toastr?.success?.("万物匣子更新成功，刷新后生效");
      setTimeout(() => location.reload(), 1000);
    }
  } catch (error) {
    reportError(error, "万物匣子更新失败");
  } finally {
    button.disabled = false;
    button.replaceChildren(createElement("i", "fa-solid fa-rotate"), document.createTextNode(" 更新"));
  }
}

function exportGadgetSettings() {
  const config = { ...settings };
  delete config.automationCharacterRuns;
  const payload = {
    type: "gadget-casket-settings",
    schemaVersion: DEFAULT_SETTINGS.schemaVersion,
    exportedAt: new Date().toISOString(),
    settings: config,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
  const link = createElement("a");
  link.href = url;
  link.download = `万物匣子-config-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus("配置已导出；聊天执行记录和角色一次性状态不在备份中。");
}

async function importGadgetSettings(file) {
  if (!file) return;
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error("配置文件不能超过 5 MB");
    const payload = JSON.parse(await file.text());
    if (payload?.type && payload.type !== "gadget-casket-settings") throw new Error("这不是万物匣子配置文件");
    const source = payload?.settings ?? payload;
    if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("配置文件内容无效");
    const version = Number(payload?.schemaVersion || source.schemaVersion || 0);
    if (version > DEFAULT_SETTINGS.schemaVersion) throw new Error("配置来自更新版本，请先更新万物匣子");
    if (!globalThis.confirm("导入会覆盖当前万物匣子配置，确定继续吗？")) return;
    resetTableEdits();
    settings = normalizeSettings(source);
    extension_settings.gadgetCasket = settings;
    saveSettings();
    batchSelections.quick.clear();
    batchSelections.auto.clear();
    applyEntrySettings();
    applyAppearance(true);
    refreshManager();
    setStatus("配置导入完成，旧版字段已自动兼容。");
  } catch (error) {
    reportError(error, "配置导入失败");
  } finally {
    const input = byId("gc-import-file");
    if (input) input.value = "";
  }
}

function ensureExtensionControls() {
  const host = byId("extensions_settings2") || byId("extensions_settings");
  if (!host || byId("gc-extension-controls")) return;
  // 扩展设置页：沿用酒馆原生 inline-drawer 标题栏（总开关 + 名称 + 原生展开箭头），
  // 版本、更新、打开设置放到标题下一行 .inline-drawer-content，默认展开可见。
  // 设置面板本体已移到独立的 #gc-settings-modal（贴右、无遮罩）。
  const section = createElement("div", "inline-drawer");
  section.id = "gc-extension-controls";
  const head = createElement("div", "inline-drawer-toggle inline-drawer-header");
  const main = createElement("div", "gc-head-main");
  const master = document.createElement("input");
  master.type = "checkbox";
  master.id = "gc-master-toggle";
  master.className = "gc-master-toggle";
  master.checked = isEnabled();
  // 方框只负责启停，不连带触发所在行的其它控件。
  const swallow = (event) => event.stopPropagation();
  master.addEventListener("click", swallow);
  master.addEventListener("keydown", swallow);
  master.addEventListener("change", () => {
    settings.enabled = master.checked;
    saveSettings();
    applyEntrySettings();
    applyAppearance(true);
    syncSettingsControls();
    setStatus(master.checked ? "万物匣子已启用。" : "万物匣子已停用，原生入口已恢复。");
  });

  const version = createElement("span", "gc-ext-version", byId("gc-version")?.textContent || "Ver …");
  version.id = "gc-ext-version";
  const actions = createElement("div", "gc-section-actions");
  const update = createElement("button", "menu_button gc-update-button", "更新");
  update.type = "button";
  update.addEventListener("click", (event) => {
    event.stopPropagation();
    updateGadgetCasket(update);
  });
  const open = createElement("button", "menu_button gc-update-button", "打开设置");
  open.type = "button";
  open.addEventListener("click", (event) => {
    event.stopPropagation();
    openSettingsModal();
  });
  actions.append(update, open);
  const footer = createElement("div", "gc-ext-footer");
  footer.append(version, actions);
  const chevron = createElement("div", "fa-solid fa-circle-chevron-up inline-drawer-icon up");
  main.append(master, createElement("b", "", "万物匣子 · 测试版"), chevron);
  head.append(main);
  const content = createElement("div", "inline-drawer-content");
  // 「放置位置」：匣子自己的入口可放在悬浮球 / 快捷回复 / 魔法棒（拓展菜单）。
  const placement = createElement("div", "gc-entry-placement");
  placement.append(createElement("span", "gc-entry-placement-title", "放置位置"));
  for (const [key, label] of Object.entries(ENTRY_PLACEMENTS)) {
    const wrap = createElement("label", "gc-entry-toggle");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.gcEntry = key;
    input.checked = settings.entryPlacement?.[key] === true;
    input.title = `把匣子入口放到${label}`;
    input.addEventListener("click", swallow);
    input.addEventListener("change", () => {
      settings.entryPlacement[key] = input.checked;
      saveSettings();
      applyEntrySettings();
      syncSettingsControls();
      setStatus(input.checked ? `匣子入口已放到${label}。` : `匣子入口已从${label}移除。`);
    });
    wrap.append(input, createElement("span", "", label));
    placement.append(wrap);
  }
  content.append(footer, placement);
  content.style.display = "block";
  section.append(head, content);
  host.append(section);
}

// ---------- 设置弹窗 ----------

function openSettingsModal() {
  const modal = byId("gc-settings-modal");
  if (!modal) return;
  modal.hidden = false;
  applyFabTheme();
  syncSettingsControls();
  refreshManager();
}

function closeSettingsModal() {
  const modal = byId("gc-settings-modal");
  if (modal) modal.hidden = true;
}

// ---------- 应用入口设置 ----------

function closeFabTray() {
  const tray = byId("gc-fab-tray");
  if (tray) tray.hidden = true;
  byId("gc-fab")?.setAttribute("aria-expanded", "false");
}

function applyFabVisibility() {
  const fab = byId("gc-fab");
  const tray = byId("gc-fab-tray");
  const visible = isFeatureEnabled("fab");
  if (fab) fab.hidden = !visible;
  if (tray && !visible) tray.hidden = true;
  if (!visible) closeFabTray();
  if (!visible && popAnchor === fab) closePopover();
}

// 快捷回复聚焦模式：只在输入区获得焦点时展开，避免空闲时压住输入框。
function applyQrBarMode() {
  document.body.classList.toggle("gc-qr-focus-only", isFeatureEnabled("tuck") && settings.qrBar.focusOnly === true);
}

function applyEntrySettings() {
  applyFabVisibility();
  applyFabMiniSize();
  applyFabTuck();
  renderCapsule();
  ensureNativePromptQr();
  ensureSendBar();
  ensureWandBlocks();
  ensureToolRows();
  ensureQrEntry();
  ensureEntryRow();
  watchWandMenus();
  applyWandTuck();
  applyQrTuck();
  applyQrBarMode();
  const casket = byId("gc-qr-casket");
  if (casket?.hidden && popAnchor === casket) closePopover();
  if (!isFeatureEnabled("quickReplies") && !isFeatureEnabled("tuck")) closePopover();
  if (!byId("gc-popover")?.hidden) renderPopover();
  if (isFeatureEnabled("fab")) renderFabTray();
}

// ---------- 事件绑定 ----------

function bindEvents() {
  const panel = byId("gc-panel");
  const modal = byId("gc-settings-modal");
  // 标题栏「皮肤/设置」与底栏五页按钮位于 #gc-panel 之外，点击委托必须挂在 #gc-settings-modal 上。
  (modal || panel).addEventListener("click", (event) => {
    handlePanelClick(event).catch((error) => reportError(error));
  });
  panel.addEventListener("input", handlePanelInput);
  panel.addEventListener("change", handlePanelInput);
  panel.addEventListener("pointerdown", startTablePointer, { passive: false });
  panel.addEventListener("click", suppressTableClick, true);
  document.addEventListener("pointermove", moveTablePointer, { passive: false });
  document.addEventListener("pointerup", endTablePointer);
  document.addEventListener("pointercancel", endTablePointer);
  byId("gc-import-file").addEventListener("change", (event) => importGadgetSettings(event.target.files?.[0]));

  document.querySelector("[data-gc-close-pop]").addEventListener("click", closePopover);
  document.querySelector("[data-gc-close-settings]")?.addEventListener("click", closeSettingsModal);
  // 弹层内部任何点击/按下都不冒泡到 document，避免执行中重绘造成「点外部」误判。
  const popoverNode = byId("gc-popover");
  popoverNode.addEventListener("pointerdown", (event) => event.stopPropagation());
  popoverNode.addEventListener("click", (event) => event.stopPropagation());

  const fab = byId("gc-fab");
  fab?.addEventListener("click", (event) => {
    event.stopPropagation();
    const tray = byId("gc-fab-tray");
    if (!tray) return;
    if (tray.hidden) {
      renderFabTray();
      tray.hidden = false;
      fab.setAttribute("aria-expanded", "true");
    } else {
      closeFabTray();
    }
  });

  const miniSize = byId("gc-mini-size");
  miniSize?.addEventListener("input", () => {
    settings.fabMiniSize = Math.min(48, Math.max(24, Number(miniSize.value) || 48));
    applyFabMiniSize();
    saveSettings();
  });
  const glassOpacity = byId("gc-glass-opacity");
  glassOpacity?.addEventListener("input", () => {
    settings.fabStyle.opacity = Math.min(96, Math.max(20, Number(glassOpacity.value) || 88));
    applyFabMiniSize();
    saveSettings();
  });
  const glassBlur = byId("gc-glass-blur");
  glassBlur?.addEventListener("input", () => {
    settings.fabStyle.blur = Math.min(24, Math.max(0, Number(glassBlur.value) || 0));
    applyFabMiniSize();
    saveSettings();
  });

  // 在聚焦折叠模式下，点击 #qr--bar 内的按钮（如「心声/对话」）不要让输入框失焦，
  // 否则 #send_form:focus-within 瞬间失效导致 #qr--bar 塌成 pointer-events:none、吞掉 click。
  document.addEventListener("pointerdown", (event) => {
    if (!document.body.classList.contains("gc-qr-focus-only")) return;
    if (event.target.closest?.("#qr--bar .qr--button")) event.preventDefault();
  }, true);
  document.addEventListener("mousedown", (event) => {
    if (!document.body.classList.contains("gc-qr-focus-only")) return;
    if (event.target.closest?.("#qr--bar .qr--button")) event.preventDefault();
  }, true);

  document.addEventListener("click", (event) => {
    const popover = byId("gc-popover");
    if (popover.hidden) return;
    // 脚本派发的合成点击（如 send_but.click()、simulatePointerClick()、原生 QR 触发发送）
    // 会绕过弹层内部的 stopPropagation 直接冒泡到 document，不能当成「点弹层外部」。
    if (!event.isTrusted) return;
    // 用事件派发时的 composedPath 判断，执行期间按钮被重绘脱离 DOM 也不会误判成外部点击。
    const path = typeof event.composedPath === "function" ? event.composedPath() : [];
    if (path.includes(popover) || path.includes(popAnchor) || popover.contains(event.target) || popAnchor?.contains(event.target)) return;
    closePopover();
  });
  document.addEventListener("click", (event) => {
    const tray = byId("gc-fab-tray");
    if (!tray || tray.hidden || tray.contains(event.target) || byId("gc-fab")?.contains(event.target)) return;
    closeFabTray();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!byId("gc-settings-modal").hidden) closeSettingsModal();
    if (!byId("gc-popover").hidden) closePopover();
    closeFabTray();
  });
  window.addEventListener("resize", positionPopover);
  window.addEventListener("scroll", positionPopover, true);

  eventSource.on(event_types.MESSAGE_SENT, (messageId) => handleFloorEvent("sent", messageId));
  eventSource.on(event_types.GENERATION_AFTER_COMMANDS, (type, _options, dryRun) => {
    if (dryRun || ["quiet", "swipe", "continue", "impersonate"].includes(type)) return;
    return handleFloorEvent("before", chat.length - 1);
  });
  eventSource.on(event_types.MESSAGE_RECEIVED, (messageId, type) => {
    if (["quiet", "swipe", "continue", "impersonate"].includes(type)) return;
    return handleFloorEvent("received", messageId);
  });
  eventSource.on(event_types.CHAT_CHANGED, () => {
    lastFloorToken = "";
    generationSequence = 0;
    batchSelections.quick.clear();
    batchSelections.auto.clear();
    selectedQuickAvatar = currentAvatar();
    applyEntrySettings();
    refreshManager();
    scheduleImageScan();
  });
  eventSource.on(event_types.CHARACTER_RENAMED, migrateCharacterSettings);
  // 头像高清/保色改用「事件触发 + img load 捕获兜底」，不再挂全页面 MutationObserver。
  document.addEventListener("load", onAvatarImageLoad, true);
  for (const name of [
    "MORE_MESSAGES_LOADED",
    "USER_MESSAGE_RENDERED",
    "CHARACTER_MESSAGE_RENDERED",
    "MESSAGE_UPDATED",
    "CHARACTER_EDITED",
    "CHARACTER_PAGE_LOADED",
    "PERSONA_CHANGED",
    "PERSONA_UPDATED",
  ]) {
    if (event_types[name]) eventSource.on(event_types[name], scheduleImageScan);
  }
}

function isExplicitlyHidden(element) {
  return element.hidden || element.classList.contains("displayNone") || element.style.display === "none" || element.getAttribute("aria-hidden") === "true";
}

function scheduleSync() {
  if (syncFrame) return;
  syncFrame = requestAnimationFrame(() => {
    syncFrame = 0;
    ensureExtensionControls();
    if (!isEnabled()) {
      applyFabVisibility();
      return;
    }
    ensureNativePromptQr();
    ensureSendBar();
    ensureWandBlocks();
    ensureToolRows();
    applyWandTuck();
    applyQrTuck();
    applyFabTuck();
  });
}

function startObservers() {
  const ownUi = "#gc-fab-tray, #gc-fab, #gc-settings-modal, #gc-panel, #gc-extension-controls, #gc-popover, #gc-sendbar, #gc-qr-casket, .gc-wand-block, .gc-tool-block, .gc-entry-block";
  const syncAreas = "#send_form, #options, #extensionsMenu, #extensions_settings2";
  const domObserver = new MutationObserver((mutations) => {
    let needSync = false;
    let needFabScan = false;
    for (const mutation of mutations) {
      const target = mutation.target;
      // 忽略自身 UI 与聊天消息流（#chat）变动，避免 AI 吐字时反复空跑。
      if (target === document.body) {
        needSync = true;
        needFabScan = true;
        continue;
      }
      if (target.closest?.(ownUi) || target.closest?.("#chat")) continue;
      if (target.closest?.(syncAreas)) needSync = true;
    }
    if (needSync) scheduleSync();
    if (needFabScan) markFabDirty();
  });
  domObserver.observe(document.body, { childList: true, subtree: true });

  let themeSyncTimer = 0;
  const themeObserver = new MutationObserver(() => {
    if (settings.fabStyle.theme !== "auto") return;
    clearTimeout(themeSyncTimer);
    themeSyncTimer = setTimeout(applyFabTheme, 120);
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-theme"] });
  themeObserver.observe(document.body, { attributes: true, attributeFilter: ["style", "class", "data-theme"] });
}

async function initialize() {
  if (initialized) return;
  initialized = true;
  try {
    settings = normalizeSettings(extension_settings.gadgetCasket);
    extension_settings.gadgetCasket = settings;

    const response = await fetch(new URL("../index.html", import.meta.url));
    if (!response.ok) throw new Error(`界面加载失败：HTTP ${response.status}`);
    const template = document.createElement("template");
    template.innerHTML = await response.text();
    document.body.append(template.content.cloneNode(true));
    applyFabVisibility();
    loadManifestVersion();

    bindEvents();
    registerFloorCommands();
    applyEntrySettings();
    applyAppearance();
    ensureExtensionControls();
    refreshManager();
    startObservers();
    setTimeout(scheduleImageScan, 1000);
    setTimeout(scheduleImageScan, 3000);
    // 部分扩展的悬浮按钮延迟注入，延后重扫以应用收起并刷新管理列表。
    setTimeout(() => { applyFabTuck(); renderFabTray(); refreshManager(); }, 1500);
    setTimeout(() => { applyFabTuck(); renderFabTray(); refreshManager(); }, 4000);
    console.info(`[${DISPLAY_NAME}] Gadget-Casket 已加载。`);
  } catch (error) {
    initialized = false;
    reportError(error, "万物匣子初始化失败");
  }
}

eventSource.once(event_types.APP_READY, initialize);
