import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTasks, loadTasks, saveTasks, STORAGE_KEY } from "../store.js";
test("corrupt and invalid storage opens an empty list", () => {
  for (const raw of [
    null,
    "{",
    "null",
    "{}",
    "[null]",
    JSON.stringify([{ id: "a", text: " ", completed: false }]),
    JSON.stringify([{ id: "a", text: "ok", completed: "false" }]),
    JSON.stringify([
      { id: "a", text: "one", completed: false },
      { id: "a", text: "two", completed: true },
    ]),
  ])
    assert.deepEqual(parseTasks(raw), []);
});
test("storage preserves order, duplicate texts, completion and literal HTML", () => {
  const tasks = [
    { id: "one", text: "<script>alert(1)</script>", completed: false },
    { id: "two", text: "<script>alert(1)</script>", completed: true },
  ];
  const data = new Map();
  const storage = {
    getItem: (key) => data.get(key) || null,
    setItem: (key, value) => data.set(key, value),
  };
  assert.equal(saveTasks(storage, tasks), true);
  assert.deepEqual(loadTasks(storage).tasks, tasks);
  tasks.splice(0, 1);
  saveTasks(storage, tasks);
  assert.deepEqual(parseTasks(data.get(STORAGE_KEY)), tasks);
});
test("storage failures do not throw", () => {
  const storage = {
    getItem() {
      throw Error("disabled");
    },
    setItem() {
      throw Error("quota");
    },
  };
  assert.equal(loadTasks(storage).available, false);
  assert.equal(saveTasks(storage, []), false);
  assert.equal(loadTasks(undefined).available, false);
});
