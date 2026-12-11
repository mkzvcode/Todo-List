export const STORAGE_KEY = "todo-list.tasks";
export function parseTasks(raw) {
  try {
    if (raw === null) return [];
    const tasks = JSON.parse(raw);
    if (!Array.isArray(tasks)) return [];
    const ids = new Set();
    for (const t of tasks) {
      if (
        !t ||
        typeof t.id !== "string" ||
        !t.id ||
        ids.has(t.id) ||
        typeof t.text !== "string" ||
        !t.text.trim() ||
        typeof t.completed !== "boolean"
      )
        return [];
      ids.add(t.id);
    }
    return tasks.map(({ id, text, completed }) => ({ id, text, completed }));
  } catch {
    return [];
  }
}
export function loadTasks(storage) {
  try {
    return { tasks: parseTasks(storage.getItem(STORAGE_KEY)), available: true };
  } catch {
    return { tasks: [], available: false };
  }
}
export function saveTasks(storage, tasks) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(tasks));
    return true;
  } catch {
    return false;
  }
}
