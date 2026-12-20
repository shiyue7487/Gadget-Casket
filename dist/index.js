import {
  chat,
  chat_metadata,
  characters,
  this_chid,
  eventSource,
  event_types,
  getCurrentChatId,
  saveSettingsDebounced,
  sendMessageAsUser,
} from "/script.js";
import { extension_settings, saveMetadataDebounced } from "/scripts/extensions.js";
import { executeSlashCommandsWithOptions } from "/scripts/slash-commands.js";
import { SlashCommandParser } from "/scripts/slash-commands/SlashCommandParser.js";
import { SlashCommand } from "/scripts/slash-commands/SlashCommand.js";
import { ARGUMENT_TYPE, SlashCommandArgument } from "/scripts/slash-commands/SlashCommandArgument.js";
import { hideChatMessageRange } from "/scripts/chats.js";

const DISPLAY_NAME = "万物匣子";
const ACTIONS = {
  fill: "填入输入框",
  send: "发送并生成",
  quiet: "仅写入楼层",
  command: "执行指令",
};
const DEFAULT_SETTINGS = {
  enabled: true,
  features: { quickReplies: true, tuck: true, fab: true },
  entries: { wand: true, qr: true, fab: true, mode: "fab" },
  wandTucked: [],
  qrTucked: [],
  fabTucked: [],
  fabMiniSize: 48,
  fabStyle: { autoSize: true, opacity: 88, blur: 8, theme: "auto" },
  quickReplies: { global: [], characters: {} },
  automations: { global: [], characters: {} },
  appearance: { hdAvatar: false, preserveColor: false },
  qrBar: { focusOnly: false },
};

let settings;
let initialized = false;
let quickScope = "global";
let autoScope = "global";
let wandExpanded = { options: false, extensions: false };
let lastWandSignature = "";
let popAnchor = null;
let syncFrame = 0;
let imageFrame = 0;
let automationRunning = false;
let lastFloorToken = "";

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
    showOnBar: source.showOnBar !== false,
    enabled: source.enabled !== false,
  };
}

function normalizeAutomation(item) {
  const source = asObject(item);
  return {
    id: String(source.id || makeId()),
    label: String(source.label || "未命名自动指令"),
    every: Math.max(1, Math.floor(Number(source.every) || 3)),
    command: String(source.command ?? ""),
    countMode: source.countMode === "all" ? "all" : "ai",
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
  return {
    enabled: source.enabled !== false,
    features: {
      quickReplies: source.features?.quickReplies !== false,
      tuck: source.features?.tuck !== false,
      fab: source.features?.fab !== false,
    },
    entries,
    wandTucked: Array.isArray(source.wandTucked)
      ? source.wandTucked.filter((item) => item && typeof item.key === "string").map((item) => ({ key: String(item.key), label: String(item.label || "") }))
      : [],
    qrTucked: Array.isArray(source.qrTucked) ? source.qrTucked.filter((key) => typeof key === "string").map(String) : [],
    fabTucked: Array.isArray(source.fabTucked) ? source.fabTucked.filter((key) => typeof key === "string").map(String) : [],
    quickReplies: {
      global: Array.isArray(source.quickReplies?.global) ? source.quickReplies.global.map(normalizeQuick) : [],
      characters: normalizeCharacterMap(source.quickReplies?.characters, normalizeQuick),
    },
    automations: {
      global: Array.isArray(source.automations?.global) ? source.automations.global.map(normalizeAutomation) : [],
      characters: normalizeCharacterMap(source.automations?.characters, normalizeAutomation),
    },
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
    qrBar: { focusOnly: source.qrBar?.focusOnly === true },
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

function getCollection(kind, scope, create = false) {
  if (scope === "global") return settings[kind].global;
  const avatar = currentAvatar();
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

function scopeNote(scope) {
  if (scope === "global") return "全局项目会出现在所有角色与聊天中。";
  const character = currentCharacter();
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
  const pinSignature = pinned.map((e) => `${e.id}:${e.label}:${e.action}`).join("|");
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
    slot.dataset.signature = pinSignature;
  }
  bar.hidden = !isFeatureEnabled("quickReplies") || !pinned.length;

  let casket = byId("gc-qr-casket");
  if (!casket) {
    casket = createElement("div", "gc-casket-button interactable");
    casket.id = "gc-qr-casket";
    casket.setAttribute("role", "button");
    casket.setAttribute("tabindex", "0");
    const image = document.createElement("img");
    image.alt = "当前角色卡面";
    casket.append(image);
    const open = (event) => {
      event.preventDefault();
      event.stopPropagation();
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
  const avatar = character?.avatar;
  const source = avatar ? `/characters/${encodeURIComponent(avatar)}` : "/img/ai4.png";
  const image = casket.querySelector("img");
  if (image.getAttribute("src") !== source) image.src = source;
  image.onerror = () => {
    if (!image.src.endsWith("/img/ai4.png")) image.src = "/img/ai4.png";
  };
  casket.title = character ? `打开快捷回复匣子 · ${character.name}` : "打开快捷回复匣子";
  casket.setAttribute("aria-label", casket.title);
  // 卡面入口保持常驻；总开关或相关分开关关闭时才隐藏，不再要求匣子必须有内容。
  const quickEntry = isFeatureEnabled("quickReplies");
  const tuckedEntry = isFeatureEnabled("tuck") && (settings.entries.qr || settings.entries.mode === "qr");
  casket.hidden = !(quickEntry || tuckedEntry);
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
  button.append(createElement("strong", "", label), createElement("span", "", subtitle || "点击执行"));
  button.addEventListener("click", async () => {
    try {
      await handler();
    } catch (error) {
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
  const keys = new Set(settings.qrTucked);
  return qrRecords().filter((record) => keys.has(record.key));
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

  if (isFeatureEnabled("tuck") && settings.entries.qr) {
    addPopSection("收进匣子的快捷回复", qrTuckedRecords().map((record) => createPopButton(
      record.qr.label || `QR ${record.qr.id}`,
      `${record.setName} · QR`,
      async () => {
        closePopover();
        await record.qr.execute({}, false, false);
      },
    )));

  }

  if (isFeatureEnabled("tuck") && settings.entries.mode === "qr") {
    addPopSection("收进匣子的悬浮按钮", fabRecords(true).filter((r) => settings.fabTucked.includes(r.key)).map((record) => createPopButton(
      record.label,
      "悬浮按钮",
      () => {
        closePopover();
        simulatePointerClick(record.element);
      },
    )));
  }

  if (isFeatureEnabled("tuck") && settings.entries.wand) {
    addPopSection("收进匣子的菜单", wandItems()
      .filter((item) => tuckedWandKeys().has(item.key))
      .map((item) => createPopButton(
        item.label,
        WAND_SOURCES[item.source].name,
        () => {
          closePopover();
          triggerWandItem(item);
        },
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

function wandSourceItems(source) {
  const root = WAND_SOURCES[source]?.root();
  if (!root) return [];
  return [...root.querySelectorAll(WAND_SOURCES[source].selector)]
    .filter((element) => !element.classList.contains("gc-wand-block") && (cleanText(element.textContent) || element.id));
}

function wandItemList() {
  const list = [];
  for (const [source, config] of Object.entries(WAND_SOURCES)) {
    for (const element of wandSourceItems(source)) {
      const key = `${config.prefix}${element.id || cleanText(element.textContent)}`;
      list.push({ source, element, key, label: cleanText(element.textContent) || element.id || "菜单项" });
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
    const tucked = isFeatureEnabled("tuck") && settings.entries.wand && keys.has(item.key);
    item.element.classList.toggle("gc-wand-tucked", tucked);
    if (tucked) matched++;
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

function qrRecords() {
  const api = globalThis.quickReplyApi;
  if (!api?.settings) return [];
  const records = [];
  for (const config of [api.settings.config, api.settings.chatConfig, api.settings.charConfig]) {
    for (const link of config?.setList || []) {
      for (const qr of link.set?.qrList || []) {
        if (qr.isHidden) continue;
        records.push({ key: `${link.set?.name ?? "?"}::${qr.label}`, qr, setName: link.set?.name ?? "?" });
      }
    }
  }
  return records;
}

function applyQrTuck() {
  if (!isFeatureEnabled("tuck") || !settings.entries.qr) {
    document.querySelectorAll(".qr--button.gc-qr-tucked").forEach((button) => button.classList.remove("gc-qr-tucked"));
    return;
  }
  const keys = new Set(settings.qrTucked);
  const desired = new Set();
  for (const record of qrRecords()) {
    if (keys.has(record.key) && record.qr.dom?.isConnected) {
      record.qr.dom.classList.add("gc-qr-tucked");
      desired.add(record.qr.dom);
    }
  }
  // 只清理不该收起的按钮，避免每次都先全删再加导致 MutationObserver 反馈循环。
  document.querySelectorAll(".qr--button.gc-qr-tucked").forEach((button) => {
    if (!desired.has(button)) button.classList.remove("gc-qr-tucked");
  });
}

// ---------- 第三方悬浮按钮收纳 ----------

const FAB_IGNORE_IDS = new Set(["gc-fab", "gc-fab-tray", "gc-fab-capsule"]);
const FAB_IGNORE_SELECTORS = "#gc-fab, #gc-fab-tray, #gc-fab-capsule, #gc-popover, #gc-panel, #options, #extensionsMenu";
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

function applyFabTuck() {
  // 总开关/收拢关闭时恢复原生按钮；收拢到悬浮球但悬浮球单独关闭时也恢复，避免入口丢失。
  if (!isFeatureEnabled("tuck") || (settings.entries.mode === "fab" && !isFeatureEnabled("fab"))) {
    document.querySelectorAll(".gc-fab-tucked").forEach((el) => el.classList.remove("gc-fab-tucked"));
    return;
  }
  const keys = new Set(settings.fabTucked);
  const desired = new Set();
  for (const record of fabRecords()) {
    if (keys.has(record.key)) {
      record.element.classList.add("gc-fab-tucked");
      desired.add(record.element);
    } else {
      record.element.classList.remove("gc-fab-tucked");
    }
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

function renderFabTray() {
  const tray = byId("gc-fab-tray");
  if (!tray) return;
  tray.replaceChildren();
  const mode = settings.entries.mode;
  if (mode !== "fab") {
    const tip = mode === "qr" ? "悬浮按钮收在快捷回复里，请从发送键左侧的「匣」打开。" : "悬浮按钮已设为隐藏。到扩展设置可切换处理方式。";
    tray.append(createElement("div", "gc-empty", tip));
    return;
  }
  const keys = new Set(settings.fabTucked);
  // 打开胶囊时直接用缓存渲染，避免全量扫描造成点击延迟；缓存由设置面板操作和防抖重扫保持新鲜。
  const records = fabRecords().filter((r) => keys.has(r.key));
  for (const record of records) {
    const bubble = createElement("button", "gc-fab-mini");
    bubble.type = "button";
    bubble.title = record.label;
    bubble.setAttribute("aria-label", record.label);
    if (record.element.querySelector("img")) bubble.classList.add("has-image");
    bubble.append(fabIcon(record));
    bubble.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      simulatePointerClick(record.element);
    });
    tray.append(bubble);
  }
  if (!records.length) tray.append(createElement("div", "gc-empty", "还没有收起悬浮按钮。到扩展设置勾选要收起的项目。"));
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
  for (const id of ["gc-fab-capsule", "gc-fab", "gc-panel"]) {
    const el = byId(id);
    if (el && el.dataset.gcTheme !== resolved) el.dataset.gcTheme = resolved;
  }
  document.querySelectorAll("[data-gc-theme]").forEach((button) => {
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

async function executeCustomQuick(entry) {
  if (!isFeatureEnabled("quickReplies")) return;
  const content = String(entry.content || "");
  if (!content.trim()) throw new Error(`「${entry.label}」还没有填写内容`);
  closePopover();

  if (entry.action === "command") {
    if (!content.trim().startsWith("/")) throw new Error("执行指令的内容必须以 / 开头");
    await executeSlashCommandsWithOptions(content);
    setStatus(`已执行快捷指令「${entry.label}」。`);
    return;
  }

  if (entry.action === "quiet") {
    await sendMessageAsUser(content);
    setStatus(`已把「${entry.label}」写入当前聊天，未请求 AI。`);
    return;
  }

  const textarea = byId("send_textarea");
  if (!textarea) throw new Error("找不到酒馆输入框");
  textarea.value = content;
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.dispatchEvent(new Event("change", { bubbles: true }));
  textarea.focus();

  if (entry.action === "send") {
    const sendButton = byId("send_but");
    if (!sendButton) throw new Error("找不到酒馆发送按钮");
    sendButton.click();
    setStatus(`已发送「${entry.label}」。`);
  } else {
    setStatus(`已把「${entry.label}」填入输入框。`);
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

// ---------- 间隔发送指令 ----------

function activeAutomations() {
  const avatar = currentAvatar();
  return [
    ...settings.automations.global,
    ...(avatar ? settings.automations.characters[avatar] || [] : []),
  ].filter((item) => item.enabled && item.command.trim());
}

async function handleFloorEvent(kind, messageId) {
  if (!isEnabled()) return;
  const chatId = getCurrentChatId() || "none";
  const token = `${chatId}:${kind}:${messageId ?? chat.length - 1}`;
  if (token === lastFloorToken || automationRunning) return;
  lastFloorToken = token;

  const items = activeAutomations().filter((item) => item.countMode === "all" || kind === "received");
  if (!items.length) return;
  const state = chat_metadata.gadgetCasket ||= {};
  const counts = state.automationCounts ||= {};
  const due = [];

  for (const item of items) {
    const next = Math.max(0, Number(counts[item.id]) || 0) + 1;
    if (next >= item.every) {
      counts[item.id] = 0;
      due.push(item);
    } else {
      counts[item.id] = next;
    }
  }
  saveMetadataDebounced();
  if (!due.length) return;

  // 指令可能继续写入楼层；运行期间的事件不再计数，避免自触发循环。
  automationRunning = true;
  try {
    for (const item of due) {
      try {
        if (!item.command.trim().startsWith("/")) throw new Error("自动指令必须以 / 开头");
        await executeSlashCommandsWithOptions(item.command);
        setStatus(`已执行自动指令「${item.label}」。`);
      } catch (error) {
        reportError(error, `自动指令「${item.label}」执行失败`);
      }
    }
  } finally {
    automationRunning = false;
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

function scanAvatarImages() {
  imageFrame = 0;
  const enabled = isEnabled();
  const images = new Set(document.querySelectorAll([
    'img[src*="/thumbnail?"]',
    "img[data-gc-thumbnail]",
    ".character_select img",
    ".mes .avatar img",
    "#avatar_load_preview",
    "#character_popup img",
    ".persona_select img",
  ].join(",")));

  for (const img of images) {
    if (img.closest("#gc-panel, #gc-popover")) continue;
    const info = avatarInfo(img);
    if (!info && !img.dataset.gcThumbnail) continue;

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
}

function scheduleImageScan() {
  if (!isEnabled() || imageFrame) return;
  imageFrame = requestAnimationFrame(scanAvatarImages);
}

function applyAppearance(retry = false) {
  if (retry) {
    document.querySelectorAll("img[data-gc-hd-failed]").forEach((img) => delete img.dataset.gcHdFailed);
  }
  if (!isEnabled() || !settings.appearance.preserveColor) {
    document.querySelectorAll(".gc-color-compensation").forEach((img) => img.classList.remove("gc-color-compensation"));
  }
  scheduleImageScan();
}

// ---------- 管理面板 ----------

// 五格分页：快速回复 / QR / 悬浮球 / 魔法棒 / 皮肤。
function switchPanelTab(tab) {
  if (!["quick", "qr", "fab", "wand", "skin"].includes(tab)) return;
  document.querySelectorAll("#gc-panel [data-gc-panel]").forEach((section) => {
    section.hidden = section.dataset.gcPanel !== tab;
  });
  document.querySelectorAll("#gc-panel [data-gc-tab]").forEach((button) => {
    const active = button.dataset.gcTab === tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  // 切到收拢管理页时刷新一次，保证其它扩展后加的按钮也能出现。
  if (tab === "fab") renderFabManage();
  if (tab === "wand") renderWandManage();
  if (tab === "qr") renderQrManage();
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
  document.querySelectorAll("[data-gc-entry]").forEach((button) => {
    button.classList.toggle("active", button.dataset.gcEntry === settings.entries.mode);
  });
  document.querySelectorAll('#gc-panel [data-setting^="features."]').forEach((input) => {
    input.disabled = !isEnabled();
    input.title = isEnabled() ? "" : "请先勾选标题左侧的万物匣子总开关";
  });
  applyFabMiniSize();
}

function renderQuickList() {
  const host = byId("gc-quick-list");
  if (!host) return;
  host.replaceChildren();
  byId("gc-quick-scope-note").textContent = scopeNote(quickScope);
  document.querySelectorAll("[data-gc-quick-scope]").forEach((button) => {
    button.classList.toggle("active", button.dataset.gcQuickScope === quickScope);
  });

  const items = getCollection("quickReplies", quickScope) || [];
  if (!items.length) {
    host.append(createElement("div", "gc-empty", quickScope === "character" && !currentAvatar() ? "请先打开单角色聊天。" : "还没有项目，点击右上方「新增」。"));
    return;
  }

  for (const item of items) {
    const card = createElement("article", "gc-editor-item");
    card.dataset.gcItem = "quick";
    card.dataset.id = item.id;

    const top = createElement("div", "gc-editor-top");
    const label = createInput("label", item.label, "按钮名称");
    label.setAttribute("aria-label", "按钮名称");
    top.append(label, createCheck("showOnBar", "固定", item.showOnBar), createCheck("enabled", "启用", item.enabled));

    const fields = createElement("div", "gc-editor-fields");
    const content = createElement("textarea", "gc-textarea text_pole");
    content.value = item.content;
    content.dataset.field = "content";
    content.placeholder = "输入文本，或以 / 开头的指令";
    content.spellcheck = false;
    const action = createElement("select", "gc-select text_pole");
    action.dataset.field = "action";
    for (const [value, text] of Object.entries(ACTIONS)) {
      const option = createElement("option", "", text);
      option.value = value;
      option.selected = item.action === value;
      action.append(option);
    }
    fields.append(createField("内容", content, true), createField("点击后的动作", action));

    const bottom = createElement("div", "gc-editor-bottom");
    bottom.append(
      createElement("span", "gc-item-kind", `${ACTIONS[item.action]} · ${item.showOnBar ? "显示在输入栏" : "仅在匣子"}`),
      createDeleteButton("quick", item.id),
    );
    card.append(top, fields, bottom);
    host.append(card);
  }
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
    host.append(createElement("div", "gc-empty", autoScope === "character" && !currentAvatar() ? "请先打开单角色聊天。" : "还没有项目，点击右上方「新增自动指令」。"));
    return;
  }

  for (const item of items) {
    const card = createElement("article", "gc-editor-item");
    card.dataset.gcItem = "auto";
    card.dataset.id = item.id;

    const top = createElement("div", "gc-editor-top");
    const label = createInput("label", item.label, "自动指令名称");
    label.setAttribute("aria-label", "自动指令名称");
    top.append(label, createCheck("enabled", "启用", item.enabled));

    const fields = createElement("div", "gc-editor-fields automation");
    const every = document.createElement("input");
    every.className = "gc-input text_pole";
    every.type = "number";
    every.min = "1";
    every.step = "1";
    every.value = String(item.every);
    every.dataset.field = "every";
    const command = createInput("command", item.command, "/gc-hide last:1");
    const countMode = createElement("select", "gc-select text_pole");
    countMode.dataset.field = "countMode";
    [["ai", "仅 AI 新楼层"], ["all", "用户 + AI 新楼层"]].forEach(([value, text]) => {
      const option = createElement("option", "", text);
      option.value = value;
      option.selected = item.countMode === value;
      countMode.append(option);
    });
    fields.append(
      createField("间隔楼层数", every),
      createField("斜杠指令", command),
      createField("计数方式", countMode),
    );

    const bottom = createElement("div", "gc-editor-bottom");
    const description = `每 ${item.every} 个${item.countMode === "ai" ? " AI" : "新"}楼层执行`;
    bottom.append(createElement("span", "gc-item-kind", description), createDeleteButton("auto", item.id));
    card.append(top, fields, bottom);
    host.append(card);
  }
}

function renderWandManage() {
  const host = byId("gc-wand-manage");
  if (!host) return;
  host.replaceChildren();
  const keys = tuckedWandKeys();
  let total = 0;
  for (const [source, config] of Object.entries(WAND_SOURCES)) {
    const items = wandItems().filter((item) => item.source === source);
    if (!items.length) continue;
    total += items.length;
    const group = createElement("div", "gc-manage-group");
    group.append(createElement("div", "gc-pop-title", config.name));
    for (const item of items) {
      const label = createElement("label", "gc-check");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = keys.has(item.key);
      input.dataset.wandTuck = item.key;
      label.append(input, createElement("span", "", item.label));
      group.append(label);
    }
    host.append(group);
  }
  if (!total) host.append(createElement("div", "gc-empty", "未检测到魔法棒或扩展菜单项目。"));
}

function renderQrManage() {
  const host = byId("gc-qr-manage");
  if (!host) return;
  host.replaceChildren();
  if (!globalThis.quickReplyApi?.settings) {
    host.append(createElement("div", "gc-empty", "未检测到 Quick Reply。"));
    return;
  }
  const keys = new Set(settings.qrTucked);
  const records = qrRecords();
  if (!records.length) {
    host.append(createElement("div", "gc-empty", "当前没有启用的快捷回复组。"));
    return;
  }
  for (const record of records) {
    const label = createElement("label", "gc-check");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = keys.has(record.key);
    input.dataset.qrTuck = record.key;
    label.append(input, createElement("span", "", `${record.setName} / ${record.qr.label || `QR ${record.qr.id}`}`));
    host.append(label);
  }
}

function renderFabManage() {
  const host = byId("gc-fab-manage");
  if (!host) return;
  host.replaceChildren();
  const records = fabRecords(true);
  if (!records.length) {
    host.append(createElement("div", "gc-empty", "未检测到其它扩展的悬浮按钮。"));
    return;
  }
  const keys = new Set(settings.fabTucked);
  for (const record of records) {
    const label = createElement("label", "gc-check");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = keys.has(record.key);
    input.dataset.fabTuck = record.key;
    label.append(input, createElement("span", "", record.label));
    host.append(label);
  }
}

function refreshManager() {
  syncSettingsControls();
  renderFabManage();
  renderQuickList();
  renderAutomationList();
  renderWandManage();
  renderQrManage();
}

function addItem(kind) {
  const isQuick = kind === "quick";
  const scope = isQuick ? quickScope : autoScope;
  const settingKey = isQuick ? "quickReplies" : "automations";
  const collection = getCollection(settingKey, scope, true);
  if (!collection) {
    setStatus("请先打开一个单角色聊天，再新增角色专属项目。", true);
    globalThis.toastr?.warning?.("请先打开一个单角色聊天", DISPLAY_NAME);
    return;
  }
  collection.push(isQuick
    ? normalizeQuick({ label: "新快捷输入", content: "", action: "fill", enabled: true })
    : normalizeAutomation({ label: "新自动指令", every: 3, command: "", countMode: "ai", enabled: false }));
  saveSettings();
  isQuick ? renderQuickList() : renderAutomationList();
  ensureSendBar();
  setStatus(isQuick ? "已新增快捷输入；勾选「固定」会直接显示在发送键左侧。" : "已新增自动指令；填写指令后再启用。");
}

function updateEditorField(target) {
  const card = target.closest("[data-gc-item]");
  const field = target.dataset.field;
  if (!card || !field) return;
  const isQuick = card.dataset.gcItem === "quick";
  const kind = isQuick ? "quickReplies" : "automations";
  const scope = isQuick ? quickScope : autoScope;
  const item = (getCollection(kind, scope) || []).find((entry) => entry.id === card.dataset.id);
  if (!item) return;

  let value = target.type === "checkbox" ? target.checked : target.value;
  if (field === "every") value = Math.max(1, Math.floor(Number(value) || 1));
  item[field] = value;
  saveSettings();
  if (isQuick && (field === "showOnBar" || field === "enabled" || field === "label")) ensureSendBar();
  if (!isQuick && (field === "every" || field === "countMode")) renderAutomationList();
}

function handleTuckChange(target) {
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
  if ("qrTuck" in target.dataset) {
    const key = target.dataset.qrTuck;
    if (target.checked && !settings.qrTucked.includes(key)) settings.qrTucked.push(key);
    if (!target.checked) settings.qrTucked = settings.qrTucked.filter((item) => item !== key);
    saveSettings();
    applyQrTuck();
    setStatus(target.checked ? "已收进快捷回复匣子。" : "已放回快捷栏。");
    return true;
  }
  if ("fabTuck" in target.dataset) {
    const key = target.dataset.fabTuck;
    if (target.checked && !settings.fabTucked.includes(key)) settings.fabTucked.push(key);
    if (!target.checked) settings.fabTucked = settings.fabTucked.filter((item) => item !== key);
    saveSettings();
    applyFabTuck();
    renderFabTray();
    setStatus(target.checked ? "已收起悬浮按钮。" : "已放回原处。");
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
  if (button.hasAttribute("data-gc-add-quick")) return addItem("quick");
  if (button.hasAttribute("data-gc-add-auto")) return addItem("auto");
  if (button.dataset.gcEntry) {
    const mode = button.dataset.gcEntry;
    if (settings.entries.mode !== mode) {
      settings.entries.mode = mode;
      saveSettings();
      applyEntrySettings();
      syncSettingsControls();
    }
    setStatus(mode === "fab" ? "悬浮按钮收拢到右下角「匣」球。" : mode === "qr" ? "悬浮按钮收拢到快捷回复。" : "悬浮按钮已隐藏。");
    return;
  }
  if (button.dataset.gcTheme) {
    const theme = button.dataset.gcTheme;
    if (["auto", "light", "dark"].includes(theme) && settings.fabStyle.theme !== theme) {
      settings.fabStyle.theme = theme;
      saveSettings();
      applyFabTheme();
    }
    setStatus(theme === "auto" ? "悬浮球配色：跟随酒馆主题。" : theme === "light" ? "悬浮球配色：浅色。" : "悬浮球配色：深色。");
    return;
  }
  if (button.dataset.gcQuickScope) {
    quickScope = button.dataset.gcQuickScope;
    return renderQuickList();
  }
  if (button.dataset.gcAutoScope) {
    autoScope = button.dataset.gcAutoScope;
    return renderAutomationList();
  }
  if (button.dataset.deleteItem) {
    const isQuick = button.dataset.deleteItem === "quick";
    const kind = isQuick ? "quickReplies" : "automations";
    const scope = isQuick ? quickScope : autoScope;
    const collection = getCollection(kind, scope);
    const index = collection?.findIndex((item) => item.id === button.dataset.id) ?? -1;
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
  if (target.dataset.setting) {
    if (event.type !== "change") return;
    setSetting(target.dataset.setting, target.checked);
    saveSettings();
    applyEntrySettings();
    applyAppearance(true);
    syncSettingsControls();
    setStatus("设置已保存。");
    return;
  }
  if (event.type === "change" && handleTuckChange(target)) return;
  if (!target.dataset.field) return;
  if (event.type === "input" && (target.type === "checkbox" || target.tagName === "SELECT" || target.dataset.field === "every")) return;
  updateEditorField(target);
}

function ensureExtensionControls() {
  const host = byId("extensions_settings2") || byId("extensions_settings");
  const panel = byId("gc-panel");
  if (!host || !panel || byId("gc-extension-controls")) return;
  // 设置面板作为标准 inline-drawer 内嵌在扩展设置页，不再用悬浮窗承载。
  const section = createElement("div", "inline-drawer");
  section.id = "gc-extension-controls";
  const head = createElement("div", "inline-drawer-toggle inline-drawer-header");
  const main = createElement("div", "gc-head-main");
  const master = document.createElement("input");
  master.type = "checkbox";
  master.id = "gc-master-toggle";
  master.className = "gc-master-toggle";
  master.checked = isEnabled();
  // 方框只负责启停，不能顺手把抽屉也展开/收起。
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
  main.append(master, createElement("b", "", "万物匣子 · 测试版"));
  head.append(
    main,
    createElement("div", "inline-drawer-icon fa-solid fa-circle-chevron-down down"),
  );
  const content = createElement("div", "inline-drawer-content");
  content.style.display = "block";
  content.append(panel);
  section.append(head, content);
  host.append(section);
}

// ---------- 应用入口设置 ----------

function closeFabTray() {
  const tray = byId("gc-fab-tray");
  if (tray) tray.hidden = true;
  byId("gc-fab")?.classList.remove("gc-fab-open");
  byId("gc-fab-capsule")?.classList.remove("gc-capsule-open");
  byId("gc-fab")?.setAttribute("aria-expanded", "false");
}

function applyFabVisibility() {
  const fab = byId("gc-fab");
  const capsule = byId("gc-fab-capsule");
  const visible = isFeatureEnabled("fab");
  if (fab) fab.hidden = !visible;
  if (capsule) capsule.hidden = !visible;
  if (!visible || settings?.entries?.mode !== "fab") closeFabTray();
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
  ensureSendBar();
  ensureWandBlocks();
  watchWandMenus();
  applyWandTuck();
  applyQrTuck();
  applyQrBarMode();
  const casket = byId("gc-qr-casket");
  if (casket?.hidden && popAnchor === casket) closePopover();
  if (!isFeatureEnabled("quickReplies") && !isFeatureEnabled("tuck")) closePopover();
  if (!byId("gc-popover")?.hidden) renderPopover();
  if (isFeatureEnabled("fab") && settings.entries.mode === "fab") renderFabTray();
}

// ---------- 事件绑定 ----------

function bindEvents() {
  const panel = byId("gc-panel");
  panel.addEventListener("click", (event) => {
    handlePanelClick(event).catch((error) => reportError(error));
  });
  panel.addEventListener("input", handlePanelInput);
  panel.addEventListener("change", handlePanelInput);

  document.querySelector("[data-gc-close-pop]").addEventListener("click", closePopover);

  const fab = byId("gc-fab");
  fab?.addEventListener("click", (event) => {
    event.stopPropagation();
    const tray = byId("gc-fab-tray");
    if (!tray) return;
    // 没有可展开的小球时，直接打开匣子弹层，避免在胶囊里显示一段空提示。
    const hasMini = settings.entries.mode === "fab" && settings.fabTucked.length > 0;
    if (!hasMini) {
      closeFabTray();
      togglePopover(fab);
      return;
    }
    if (tray.hidden) {
      renderFabTray();
      tray.hidden = false;
      fab.classList.add("gc-fab-open");
      byId("gc-fab-capsule")?.classList.add("gc-capsule-open");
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

  document.addEventListener("click", (event) => {
    const popover = byId("gc-popover");
    if (popover.hidden || popover.contains(event.target) || popAnchor?.contains(event.target)) return;
    closePopover();
  });
  document.addEventListener("click", (event) => {
    const tray = byId("gc-fab-tray");
    if (!tray || tray.hidden || tray.contains(event.target) || byId("gc-fab")?.contains(event.target)) return;
    closeFabTray();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!byId("gc-popover").hidden) closePopover();
    closeFabTray();
  });
  window.addEventListener("resize", positionPopover);
  window.addEventListener("scroll", positionPopover, true);

  eventSource.on(event_types.MESSAGE_SENT, (messageId) => handleFloorEvent("sent", messageId));
  eventSource.on(event_types.MESSAGE_RECEIVED, (messageId, type) => {
    if (["swipe", "continue", "impersonate"].includes(type)) return;
    return handleFloorEvent("received", messageId);
  });
  eventSource.on(event_types.CHAT_CHANGED, () => {
    lastFloorToken = "";
    applyEntrySettings();
    refreshManager();
    scheduleImageScan();
  });
  eventSource.on(event_types.CHARACTER_RENAMED, migrateCharacterSettings);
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
    ensureSendBar();
    ensureWandBlocks();
    applyWandTuck();
    applyQrTuck();
    applyFabTuck();
  });
}

function startObservers() {
  const domObserver = new MutationObserver((mutations) => {
    const ownUi = "#gc-fab-capsule, #gc-fab, #gc-panel, #gc-extension-controls, #gc-popover, #gc-sendbar, #gc-qr-casket, .gc-wand-block";
    // 胶囊重绘不能再次触发按钮重扫，否则会每 300ms 自行重绘一次。
    if (mutations.every((mutation) => mutation.target.closest?.(ownUi))) return;
    scheduleSync();
    markFabDirty();
  });
  domObserver.observe(document.body, { childList: true, subtree: true });

  const imageObserver = new MutationObserver(scheduleImageScan);
  imageObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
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
