const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");

class Element {}

function createContext() {
  const storage = new Map();
  const document = {
    readyState: "complete",
    body: null,
    documentElement: null,
    head: { appendChild() {} },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getElementById() {
      return null;
    },
    createElement() {
      return {
        dataset: {},
        style: {},
        appendChild() {},
        querySelectorAll() {
          return [];
        },
        set textContent(value) {
          this._text = value;
        },
        get textContent() {
          return this._text || "";
        },
      };
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const history = {
    pushState() {},
    replaceState() {},
  };
  const window = {
    document,
    location: { pathname: "/thread/test-session", search: "", hash: "", href: "https://example.local/thread/test-session" },
    history,
    performance: { now: () => Date.now() },
    setInterval: () => 1,
    setTimeout: (fn) => {
      if (typeof fn === "function") fn();
      return 1;
    },
    clearTimeout() {},
    addEventListener() {},
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, String(value)),
    },
  };
  return {
    window,
    document,
    Element,
    Node: { DOCUMENT_POSITION_PRECEDING: 2 },
    Blob: class Blob {},
    Intl,
    Date,
    JSON,
    Math,
    Number,
    String,
    Array,
    Object,
    RegExp,
    Promise,
    Error,
    console,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
  };
}

test("script initializes in a browser-like context", () => {
  const script = fs.readFileSync(path.join(__dirname, "..", "scripts", "codex-message-timestamps.js"), "utf8");
  const context = createContext();

  assert.doesNotThrow(() => {
    vm.runInNewContext(script, context, { filename: "codex-message-timestamps.js" });
  });

  assert.equal(context.window.__codexMessageTimestamps.version, "0.1.0-local");
  assert.equal(typeof context.window.__codexMessageTimestamps.render, "function");
  assert.equal(typeof context.window.__codexMessageTimestamps.export, "function");
});
