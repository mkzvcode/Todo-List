import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { loadTasks, saveTasks, parseTasks, STORAGE_KEY } from "../store.js";
test("recognized speech fills the input; cancellation ignores late results", () => {
  const nodes = new Map();
  const node = () => ({
    value: "",
    textContent: "",
    hidden: false,
    children: [],
    classList: { toggle() {} },
    setAttribute() {},
    addEventListener() {},
    replaceChildren() {
      this.children = [];
    },
    append(...children) {
      this.children.push(...children);
    },
    focus() {},
  });
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, node());
    return nodes.get(id);
  };
  let instance;
  class Recognition {
    constructor() {
      instance = this;
    }
    start() {
      this.onstart();
    }
    stop() {
      this.onend();
    }
    abort() {
      this.onend();
    }
  }
  const context = vm.createContext({
    document: { getElementById: get, createElement: node },
    window: {
      localStorage: {
        getItem: (key) => (key === "todo-list.server-imported" ? "true" : null),
        setItem() {},
      },
      SpeechRecognition: Recognition,
      addEventListener() {},
    },
    loadTasks,
    saveTasks,
    parseTasks,
    STORAGE_KEY,
    setTimeout: () => 1,
    clearTimeout() {},
    crypto: { randomUUID: () => "test-id" },
  });
  vm.runInContext(
    readFileSync("app.js", "utf8").replace(/^import .*?;\r?\n/, ""),
    context,
  );
  get("voice").onclick();
  assert.equal(instance.lang, "ru-RU");
  const result = [{ transcript: "Купить хлеб" }];
  result.isFinal = true;
  instance.onresult({ results: [result] });
  assert.equal(get("task-input").value, "Купить хлеб");
  instance.onend();
  get("voice").onclick();
  get("cancel-voice").onclick();
  const late = [{ transcript: "Не добавлять" }];
  late.isFinal = true;
  instance.onresult({ results: [late] });
  assert.equal(get("task-input").value, "Купить хлеб");
});
