/*
@codex-plus-script
name: Codex Message Timestamps
description: Show send time on user messages and completion time on Codex replies.
version: 0.1.0-local
author: local
*/

(() => {
  "use strict";

  const SCRIPT_ID = "codex-message-timestamps";
  const SCRIPT_VERSION = "0.1.0-local";
  const INSTALL_KEY = "__codexMessageTimestamps";
  const STYLE_ID = "codex-message-timestamps-style";
  const TIMESTAMP_CLASS = "codex-message-timestamp";
  const STORAGE_KEY = "__codexMessageTimestampsV1";
  const MAX_STORED_ITEMS = 1000;
  const COMPLETION_FOLLOWUP_DELAYS_MS = [80, 250, 700, 1500, 3000];
  const USER_FOLLOWUP_DELAYS_MS = [60, 180, 500, 1200, 2500, 5000];

  if (window[INSTALL_KEY]?.version === SCRIPT_VERSION) return;
  window[INSTALL_KEY]?.stop?.();

  const state = {
    observer: null,
    timers: new Set(),
    pendingUser: null,
    awaitingAssistant: false,
    assistantCountBefore: 0,
    pendingAssistantCompletedAt: 0,
    pendingAssistantSource: "",
    routePatched: false,
    originalFetch: null,
    originalXhrOpen: null,
    originalXhrSend: null,
    nativeWebSocket: null,
    sendHandler: null,
  };

  function normalizeId(value) {
    const text = String(value || "").trim();
    if (!text || text === "__proto__" || text === "prototype" || text === "constructor") return "";
    return /^[A-Za-z0-9_.:-]{3,180}$/.test(text) ? text : "";
  }

  function projectIdFromLocation() {
    const locationText = `${window.location?.pathname || ""}${window.location?.search || ""}${window.location?.hash || ""}`;
    const match = locationText.match(/(?:project|workspace)(?:\/|=|:|-)([A-Za-z0-9_.:-]+)/i);
    return normalizeId(match?.[1]);
  }

  function projectIdFromActiveRow() {
    try {
      const row = document.querySelector?.(
        "[data-app-action-sidebar-project-active='true'],[data-project-id],[data-workspace-id]",
      );
      return normalizeId(
        row?.getAttribute?.("data-project-id") ||
          row?.getAttribute?.("data-workspace-id") ||
          row?.getAttribute?.("data-testid"),
      );
    } catch (_) {
      return "";
    }
  }

  function conversationIdFromLocation() {
    const locationText = `${window.location?.pathname || ""}${window.location?.search || ""}${window.location?.hash || ""}`;
    const match =
      locationText.match(/(?:session|conversation|thread)(?:\/|=|:|-)([A-Za-z0-9_.:-]+)/i) ||
      locationText.match(/\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?:[/?#]|$)/) ||
      locationText.match(/\/([A-Za-z0-9_-]{12,})(?:[/?#]|$)/);
    return normalizeId(match?.[1]);
  }

  function conversationIdFromActiveRow() {
    try {
      const row = document.querySelector?.(
        "[data-app-action-sidebar-thread-active='true'],[aria-current='page'],[aria-current='true']",
      );
      return normalizeId(
        row?.getAttribute?.("data-app-action-sidebar-thread-id") ||
          row?.getAttribute?.("data-session-id") ||
          row?.getAttribute?.("data-testid"),
      );
    } catch (_) {
      return "";
    }
  }

  function currentProjectId() {
    return projectIdFromActiveRow() || projectIdFromLocation();
  }

  function currentConversationId() {
    return conversationIdFromActiveRow() || conversationIdFromLocation();
  }

  function currentScopeKey() {
    const conversationId = currentConversationId();
    if (!conversationId) return `location:${window.location?.pathname || ""}${window.location?.search || ""}`;
    const projectId = currentProjectId();
    return projectId ? `${projectId}:${conversationId}` : conversationId;
  }

  function readStore() {
    try {
      const parsed = JSON.parse(window.localStorage?.getItem(STORAGE_KEY) || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeStore(store) {
    try {
      const entries = Object.entries(store)
        .filter(([, item]) => item && Number.isFinite(item.at))
        .sort((left, right) => (left[1].at || 0) - (right[1].at || 0))
        .slice(-MAX_STORED_ITEMS);
      window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch (_) {
      // Storage can be unavailable in restricted renderer contexts.
    }
  }

  function timestampLabel(role, at) {
    const formatted = new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date(at));
    return `${role === "user" ? "发送时间" : "完成时间"} ${formatted}`;
  }

  function messageKey(role, index) {
    return `${currentScopeKey()}::${role}::${index}`;
  }

  function documentOrder(left, right) {
    if (left === right) return 0;
    return left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1;
  }

  function visibleRect(node) {
    if (!(node instanceof Element)) return null;
    const rect = node.getBoundingClientRect();
    if (!rect.width && !rect.height) return null;
    return rect;
  }

  function classNameText(node) {
    return typeof node?.className === "string" ? node.className : "";
  }

  function scoreMessageContainer(node, role) {
    if (!(node instanceof Element)) return -1;
    if (node === document.body || node === document.documentElement || node.matches?.("main")) return -1;
    const rect = visibleRect(node);
    if (!rect || rect.width < 120 || rect.height < 18) return -1;
    if (node.querySelector?.("textarea,[contenteditable='true']")) return -1;
    const text = node.innerText || node.textContent || "";
    if (!text || text.length < 1) return -1;

    let score = 0;
    if (node.matches?.(`[data-message-author-role="${role}"]`)) score += 8;
    if (node.querySelector?.(`[data-message-author-role="${role}"]`)) score += 6;
    if (node.matches?.("article")) score += 3;
    if (/message|group flex min-w-0 flex-col/i.test(classNameText(node))) score += 2;
    if (role === "assistant" && node.querySelector?.("button[aria-label='复制'],button[aria-label='Copy']")) score += 4;
    score -= Math.max(0, text.length / 5000);
    return score;
  }

  function closestMessageContainer(fromNode, role) {
    let best = null;
    let bestScore = -1;
    for (let node = fromNode; node && node !== document.body; node = node.parentElement) {
      const score = scoreMessageContainer(node, role);
      if (score > bestScore) {
        best = node;
        bestScore = score;
      }
      if (score >= 10) break;
    }
    return bestScore > 0 ? best : null;
  }

  function roleMarkers(role) {
    const selectors =
      role === "user"
        ? [
            '[data-message-author-role="user"]',
            '[data-testid*="user-message"]',
            '[data-testid*="message-user"]',
          ]
        : [
            '[data-message-author-role="assistant"]',
            '[data-testid*="assistant-message"]',
            '[data-testid*="message-assistant"]',
          ];
    const markers = [];
    selectors.forEach((selector) => {
      try {
        markers.push(...document.querySelectorAll(selector));
      } catch (_) {
        // Ignore selectors unsupported by the current Chromium build.
      }
    });
    if (role === "assistant") {
      markers.push(...Array.from(document.querySelectorAll("button")).filter(isAssistantActionButton));
    }
    return markers.filter((node) => node instanceof Element);
  }

  function collectRoleNodes(role) {
    const seen = new Set();
    const nodes = [];
    roleMarkers(role).forEach((marker) => {
      const container = closestMessageContainer(marker, role);
      if (!container || seen.has(container)) return;
      seen.add(container);
      nodes.push(container);
    });
    return nodes.sort(documentOrder);
  }

  function ensureStyle() {
    let style = document.getElementById?.(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      document.head?.appendChild(style);
    }
    style.textContent = `
      .${TIMESTAMP_CLASS} {
        display: block;
        width: fit-content;
        margin: 5px 0 0;
        padding: 0;
        color: rgba(113, 113, 122, .92);
        font: 11px/1.3 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        letter-spacing: 0;
        user-select: text;
      }
      .${TIMESTAMP_CLASS}[data-role="user"] {
        margin-left: auto;
        text-align: right;
      }
    `;
  }

  function ensureTimestampNode(node, role, at) {
    if (!(node instanceof Element) || !Number.isFinite(at)) return;
    ensureStyle();
    let label = node.querySelector?.(`:scope > .${TIMESTAMP_CLASS}[data-role="${role}"]`);
    if (!label) {
      label = document.createElement("div");
      label.className = TIMESTAMP_CLASS;
      label.dataset.role = role;
      node.appendChild(label);
    }
    label.dataset.at = String(at);
    label.textContent = timestampLabel(role, at);
  }

  function setStoredTime(role, index, at, source) {
    const store = readStore();
    const key = messageKey(role, index);
    store[key] = { role, at, source: source || "runtime" };
    writeStore(store);
    return store[key];
  }

  function renderStoredTimes() {
    const store = readStore();
    ["user", "assistant"].forEach((role) => {
      collectRoleNodes(role).forEach((node, index) => {
        const item = store[messageKey(role, index)];
        if (item?.role === role && Number.isFinite(item.at)) ensureTimestampNode(node, role, item.at);
      });
    });
  }

  function normalizedText(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function messageText(node) {
    try {
      const clone = node.cloneNode(true);
      clone.querySelectorAll?.(`.${TIMESTAMP_CLASS}`).forEach((item) => item.remove());
      return normalizedText(clone.innerText || clone.textContent || "");
    } catch (_) {
      return normalizedText(node?.innerText || node?.textContent || "");
    }
  }

  function isEditableTarget(target) {
    return !!(
      target &&
      (target.tagName === "TEXTAREA" ||
        target.tagName === "INPUT" ||
        target.isContentEditable ||
        target.closest?.("textarea,input,[contenteditable='true']"))
    );
  }

  function editableText(node) {
    if (!(node instanceof Element)) return "";
    if (node.tagName === "TEXTAREA" || node.tagName === "INPUT") return normalizedText(node.value || "");
    return normalizedText(node.innerText || node.textContent || "");
  }

  function readComposerText(target) {
    const editable = target?.closest?.("textarea,input,[contenteditable='true']");
    if (editable) return editableText(editable);
    const roots = [
      target?.closest?.("form"),
      document.querySelector(".composer-footer")?.parentElement,
      document.querySelector("footer"),
      document.body,
    ].filter(Boolean);
    for (const root of roots) {
      const fields = Array.from(root.querySelectorAll?.("textarea,input,[contenteditable='true']") || []).filter(
        (node) => visibleRect(node),
      );
      const text = fields.map(editableText).filter(Boolean).pop();
      if (text) return text;
    }
    return "";
  }

  function isSendTrigger(event) {
    const target = event.target;
    if (event.type === "submit") return true;
    if (event.type === "keydown") {
      return event.key === "Enter" && !event.shiftKey && !event.isComposing && isEditableTarget(target);
    }
    if (event.type === "click") {
      const button = target?.closest?.("button,[role='button']");
      if (!button) return false;
      const label = `${button.getAttribute?.("aria-label") || ""} ${button.textContent || ""}`;
      return /^(发送|提交|Send|Submit)$|send|submit/i.test(label);
    }
    return false;
  }

  function setManagedTimeout(fn, ms) {
    let timer = 0;
    timer = window.setTimeout(() => {
      state.timers.delete(timer);
      fn();
    }, ms);
    state.timers.add(timer);
  }

  function assignPendingUserTime() {
    const pending = state.pendingUser;
    if (!pending) return false;
    const nodes = collectRoleNodes("user");
    if (nodes.length <= pending.userCountBefore) return false;
    const index = nodes.length - 1;
    const node = nodes[index];
    const store = readStore();
    if (!store[messageKey("user", index)]) {
      setStoredTime("user", index, pending.at, "send-event");
      ensureTimestampNode(node, "user", pending.at);
    }
    state.pendingUser = null;
    return true;
  }

  function assignPendingAssistantTime() {
    if (!state.pendingAssistantCompletedAt) return false;
    const nodes = collectRoleNodes("assistant");
    if (nodes.length <= state.assistantCountBefore) return false;
    const index = nodes.length - 1;
    const node = nodes[index];
    const store = readStore();
    if (!store[messageKey("assistant", index)]) {
      setStoredTime("assistant", index, state.pendingAssistantCompletedAt, state.pendingAssistantSource || "completion");
      ensureTimestampNode(node, "assistant", state.pendingAssistantCompletedAt);
    }
    state.awaitingAssistant = false;
    state.pendingAssistantCompletedAt = 0;
    state.pendingAssistantSource = "";
    return true;
  }

  function renderAll() {
    renderStoredTimes();
    assignPendingUserTime();
    assignPendingAssistantTime();
    maybeMarkAssistantCompleteFromDom();
  }

  function scheduleRender(delay = 80) {
    setManagedTimeout(renderAll, delay);
  }

  function markUserSent(event) {
    const at = Date.now();
    state.pendingUser = {
      at,
      text: readComposerText(event.target),
      userCountBefore: collectRoleNodes("user").length,
    };
    state.awaitingAssistant = true;
    state.assistantCountBefore = collectRoleNodes("assistant").length;
    state.pendingAssistantCompletedAt = 0;
    USER_FOLLOWUP_DELAYS_MS.forEach((delay) => scheduleRender(delay));
  }

  function markAssistantCompleted(source) {
    if (!state.awaitingAssistant || state.pendingAssistantCompletedAt) return;
    state.pendingAssistantCompletedAt = Date.now();
    state.pendingAssistantSource = source || "completion";
    COMPLETION_FOLLOWUP_DELAYS_MS.forEach((delay) => scheduleRender(delay));
  }

  function isAssistantActionButton(node) {
    if (!(node instanceof Element)) return false;
    const label = node.getAttribute("aria-label") || "";
    return /^(复制|喜欢|不喜欢|从此处开始分叉|Copy|Good response|Bad response|Branch from here)$/i.test(label);
  }

  function assistantHasFinalActions(node) {
    if (!(node instanceof Element)) return false;
    return Array.from(node.querySelectorAll("button")).some(isAssistantActionButton);
  }

  function maybeMarkAssistantCompleteFromDom() {
    if (!state.awaitingAssistant || state.pendingAssistantCompletedAt) return;
    const nodes = collectRoleNodes("assistant");
    if (nodes.length <= state.assistantCountBefore) return;
    const latest = nodes[nodes.length - 1];
    if (assistantHasFinalActions(latest)) markAssistantCompleted("dom-actions");
  }

  function requestUrl(input) {
    if (typeof input === "string") return input;
    if (input?.url) return input.url;
    return String(input || "");
  }

  function isCodexApiUrl(url) {
    const text = String(url || "");
    return /\/(responses|chat\/completions|conversation|thread|api)\b/i.test(text) || /codex/i.test(text);
  }

  function looksLikeCompletionPayload(text) {
    const value = String(text || "");
    if (!value) return false;
    return /(?:response\.completed|thread\.message\.completed|message\.completed|\[DONE\]|"usage"\s*:|input_tokens|output_tokens|completion_tokens|total_tokens|finish_reason|stop_reason)/i.test(
      value,
    );
  }

  function installSendObserver() {
    if (state.sendHandler) return;
    state.sendHandler = (event) => {
      try {
        if (!isSendTrigger(event)) return;
        markUserSent(event);
      } catch (_) {
        // Keep page input handling untouched.
      }
    };
    ["click", "submit", "keydown"].forEach((type) => document.addEventListener?.(type, state.sendHandler, true));
  }

  function installFetchObserver() {
    if (typeof window.fetch !== "function" || window.fetch.__codexMessageTimestampsWrapped === SCRIPT_VERSION) return;
    const originalFetch = window.fetch.__codexMessageTimestampsOriginal || window.fetch;
    state.originalFetch = originalFetch;
    function wrappedFetch(input, init) {
      const url = requestUrl(input);
      return originalFetch.apply(this, arguments).then((response) => {
        if (state.awaitingAssistant && isCodexApiUrl(url) && response?.clone) {
          response
            .clone()
            .text()
            .then((text) => {
              if (looksLikeCompletionPayload(text)) markAssistantCompleted("fetch");
            })
            .catch(() => {});
        }
        return response;
      });
    }
    wrappedFetch.__codexMessageTimestampsOriginal = originalFetch;
    wrappedFetch.__codexMessageTimestampsWrapped = SCRIPT_VERSION;
    window.fetch = wrappedFetch;
  }

  function installXhrObserver() {
    const Xhr = window.XMLHttpRequest;
    if (!Xhr || Xhr.prototype.__codexMessageTimestampsWrapped === SCRIPT_VERSION) return;
    const originalOpen = Xhr.prototype.__codexMessageTimestampsOriginalOpen || Xhr.prototype.open;
    const originalSend = Xhr.prototype.__codexMessageTimestampsOriginalSend || Xhr.prototype.send;
    state.originalXhrOpen = originalOpen;
    state.originalXhrSend = originalSend;
    Xhr.prototype.open = function open(method, url, ...rest) {
      this.__codexMessageTimestampsUrl = url;
      return originalOpen.call(this, method, url, ...rest);
    };
    Xhr.prototype.send = function send(...args) {
      this.addEventListener?.("loadend", () => {
        if (!state.awaitingAssistant || !isCodexApiUrl(this.__codexMessageTimestampsUrl)) return;
        try {
          if (looksLikeCompletionPayload(this.responseText || "")) markAssistantCompleted("xhr");
        } catch (_) {
          // Ignore unreadable XHR bodies.
        }
      });
      return originalSend.apply(this, args);
    };
    Xhr.prototype.__codexMessageTimestampsOriginalOpen = originalOpen;
    Xhr.prototype.__codexMessageTimestampsOriginalSend = originalSend;
    Xhr.prototype.__codexMessageTimestampsWrapped = SCRIPT_VERSION;
  }

  function installWebSocketObserver() {
    if (typeof window.WebSocket !== "function" || window.__codexMessageTimestampsWebSocketWrapped === SCRIPT_VERSION) return;
    const NativeWebSocket = window.__codexMessageTimestampsNativeWebSocket || window.WebSocket;
    state.nativeWebSocket = NativeWebSocket;

    function TimestampWebSocket(...args) {
      const socket = new NativeWebSocket(...args);
      socket.addEventListener?.("message", (event) => {
        try {
          if (!state.awaitingAssistant) return;
          if (typeof event.data === "string" && looksLikeCompletionPayload(event.data)) {
            markAssistantCompleted("websocket");
          } else if (event.data instanceof Blob && event.data.size <= 512000) {
            event.data
              .text()
              .then((text) => {
                if (looksLikeCompletionPayload(text)) markAssistantCompleted("websocket");
              })
              .catch(() => {});
          }
        } catch (_) {
          // Keep socket delivery untouched.
        }
      });
      return socket;
    }

    try {
      TimestampWebSocket.prototype = NativeWebSocket.prototype;
      Object.defineProperty(TimestampWebSocket, "CONNECTING", { value: NativeWebSocket.CONNECTING });
      Object.defineProperty(TimestampWebSocket, "OPEN", { value: NativeWebSocket.OPEN });
      Object.defineProperty(TimestampWebSocket, "CLOSING", { value: NativeWebSocket.CLOSING });
      Object.defineProperty(TimestampWebSocket, "CLOSED", { value: NativeWebSocket.CLOSED });
    } catch (_) {
      // Constants are best-effort compatibility helpers.
    }

    window.WebSocket = TimestampWebSocket;
    window.__codexMessageTimestampsNativeWebSocket = NativeWebSocket;
    window.__codexMessageTimestampsWebSocketWrapped = SCRIPT_VERSION;
  }

  function installDomObserver() {
    if (!window.MutationObserver) return;
    state.observer?.disconnect?.();
    state.observer = new MutationObserver(() => scheduleRender(80));
    const root = document.querySelector("main") || document.body || document.documentElement;
    if (root) state.observer.observe(root, { childList: true, subtree: true });
  }

  function installRouteObserver() {
    if (state.routePatched) return;
    state.routePatched = true;
    const sync = () => scheduleRender(120);
    const originals = window.__codexMessageTimestampsRouteOriginals || {};
    window.__codexMessageTimestampsRouteOriginals = originals;
    ["pushState", "replaceState"].forEach((method) => {
      const original = originals[method] || window.history?.[method];
      originals[method] = original;
      if (typeof original !== "function") return;
      window.history[method] = function codexMessageTimestampsPatchedHistory(...args) {
        const result = original.apply(window.history, args);
        window.setTimeout(sync, 0);
        return result;
      };
    });
    window.addEventListener?.("popstate", sync, true);
    window.addEventListener?.("hashchange", sync, true);
  }

  function stop() {
    state.observer?.disconnect?.();
    state.timers.forEach((timer) => window.clearTimeout(timer));
    state.timers.clear();
    if (state.sendHandler) {
      ["click", "submit", "keydown"].forEach((type) => document.removeEventListener?.(type, state.sendHandler, true));
    }
    if (state.originalFetch && window.fetch?.__codexMessageTimestampsWrapped === SCRIPT_VERSION) {
      window.fetch = state.originalFetch;
    }
    const Xhr = window.XMLHttpRequest;
    if (Xhr?.prototype?.__codexMessageTimestampsWrapped === SCRIPT_VERSION) {
      if (state.originalXhrOpen) Xhr.prototype.open = state.originalXhrOpen;
      if (state.originalXhrSend) Xhr.prototype.send = state.originalXhrSend;
      delete Xhr.prototype.__codexMessageTimestampsWrapped;
    }
    if (state.nativeWebSocket && window.__codexMessageTimestampsWebSocketWrapped === SCRIPT_VERSION) {
      window.WebSocket = state.nativeWebSocket;
      window.__codexMessageTimestampsWebSocketWrapped = "";
    }
  }

  window[INSTALL_KEY] = {
    version: SCRIPT_VERSION,
    render: renderAll,
    export: () => ({
      version: SCRIPT_VERSION,
      scopeKey: currentScopeKey(),
      pendingUser: state.pendingUser,
      awaitingAssistant: state.awaitingAssistant,
      pendingAssistantCompletedAt: state.pendingAssistantCompletedAt,
      stored: readStore(),
    }),
    stop,
  };

  installSendObserver();
  installFetchObserver();
  installXhrObserver();
  installWebSocketObserver();
  installDomObserver();
  installRouteObserver();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => scheduleRender(0), { once: true });
  } else {
    scheduleRender(0);
  }
})();
