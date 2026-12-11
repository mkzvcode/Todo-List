import { STORAGE_KEY, loadTasks, saveTasks, parseTasks } from "./store.js";
const $ = (id) => document.getElementById(id);
let storage;
try {
  storage = window.localStorage;
} catch {}
const loaded = loadTasks(storage);
let tasks = loaded.tasks;
function warning(show) {
  $("warning").hidden = !show;
  $("warning").textContent =
    "Браузер не позволяет сохранить список. Задачи работают в этой вкладке, но могут пропасть после перезагрузки.";
}
warning(!loaded.available);
function persist() {
  warning(!saveTasks(storage, tasks));
}
function render() {
  const list = $("tasks");
  list.replaceChildren();
  $("empty").hidden = tasks.length > 0;
  $("count").textContent =
    `Выполнено ${tasks.filter((t) => t.completed).length} из ${tasks.length}`;
  for (const task of tasks) {
    const item = document.createElement("li");
    item.classList.toggle("completed", task.completed);
    const label = document.createElement("label"),
      check = document.createElement("input"),
      text = document.createElement("span"),
      remove = document.createElement("button");
    check.type = "checkbox";
    check.checked = task.completed;
    text.textContent = task.text;
    check.addEventListener("change", () => {
      task.completed = check.checked;
      item.classList.toggle("completed", task.completed);
      persist();
      $("count").textContent =
        `Выполнено ${tasks.filter((t) => t.completed).length} из ${tasks.length}`;
    });
    label.append(check, text);
    remove.type = "button";
    remove.textContent = "Удалить";
    remove.setAttribute("aria-label", `Удалить: ${task.text}`);
    remove.onclick = () => {
      const index = tasks.indexOf(task);
      tasks = tasks.filter((t) => t.id !== task.id);
      persist();
      render();
      const next = $("tasks").children[Math.min(index, tasks.length - 1)];
      (next?.querySelector("button") || $("task-input")).focus();
      $("notice").textContent = "Задача удалена.";
    };
    item.append(label, remove);
    list.append(item);
  }
}
$("task-form").onsubmit = (event) => {
  event.preventDefault();
  const text = $("task-input").value.trim();
  if (!text) {
    $("task-input").focus();
    return;
  }
  tasks.push({
    id: crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`,
    text,
    completed: false,
  });
  persist();
  render();
  $("task-input").value = "";
  $("task-input").focus();
  $("notice").textContent = "Задача добавлена.";
};
window.addEventListener("storage", (event) => {
  if (event.key === STORAGE_KEY) {
    tasks = parseTasks(event.newValue);
    render();
  }
});
render();
// Import the previous server-backed version once, without changing its database.
(async () => {
  try {
    if (!storage || storage.getItem("todo-list.server-imported")) return;
    const response = await fetch("/api/legacy", {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return;
    const data = await response.json();
    const imported = parseTasks(JSON.stringify(data.tasks));
    const existing = new Set(tasks.map((t) => t.id));
    const combined = [...tasks, ...imported.filter((t) => !existing.has(t.id))];
    if (saveTasks(storage, combined)) {
      tasks = combined;
      storage.setItem("todo-list.server-imported", "true");
      render();
    }
  } catch {
    /* Existing browser tasks remain available. */
  }
})();
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition,
  active = false,
  cancelled = false,
  timer;
function resetVoice() {
  clearTimeout(timer);
  active = false;
  $("voice").setAttribute("aria-pressed", "false");
  $("voice-label").textContent = "Ввести голосом";
  $("cancel-voice").hidden = true;
}
if (!Recognition) {
  $("voice").disabled = true;
  $("voice-status").textContent =
    "Голосовой ввод недоступен в этом браузере. Введите задачу вручную.";
}
$("voice").onclick = () => {
  if (active) {
    recognition.stop();
    $("voice-status").textContent = "Завершаю распознавание…";
    return;
  }
  cancelled = false;
  recognition = new Recognition();
  recognition.lang = "ru-RU";
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  active = true;
  $("voice").setAttribute("aria-pressed", "true");
  $("voice-label").textContent = "Завершить запись";
  $("cancel-voice").hidden = false;
  $("voice-status").textContent = "Разрешите микрофон и произнесите задачу.";
  recognition.onstart = () => {
    if (!cancelled) $("voice-status").textContent = "Слушаю…";
  };
  recognition.onresult = (event) => {
    if (cancelled) return;
    let final = "",
      interim = "";
    for (let i = 0; i < event.results.length; i++) {
      const result = event.results[i];
      if (result.isFinal) final += result[0].transcript;
      else interim += result[0].transcript;
    }
    if (final.trim()) {
      $("task-input").value = final.trim();
      $("voice-status").textContent =
        "Текст распознан. Проверьте его и нажмите «Добавить».";
      $("task-input").focus();
    } else if (interim) $("voice-status").textContent = interim;
  };
  recognition.onerror = (event) => {
    if (cancelled) return;
    const messages = {
      "not-allowed":
        "Доступ к микрофону запрещён. Разрешите его в настройках браузера или введите текст.",
      "service-not-allowed":
        "Сервис распознавания недоступен. Введите текст вручную.",
      "audio-capture": "Микрофон не найден. Введите текст вручную.",
      "no-speech": "Речь не обнаружена. Попробуйте ещё раз.",
      network:
        "Ошибка сети при распознавании. Попробуйте ещё раз или введите текст.",
    };
    $("voice-status").textContent =
      messages[event.error] ||
      "Не удалось распознать речь. Введите текст вручную.";
  };
  recognition.onend = () => {
    resetVoice();
    if (
      !cancelled &&
      ["Слушаю…", "Завершаю распознавание…"].includes(
        $("voice-status").textContent,
      )
    )
      $("voice-status").textContent =
        "Запись завершена. Если текст не появился, попробуйте ещё раз.";
  };
  try {
    recognition.start();
    timer = setTimeout(() => recognition.stop(), 30000);
  } catch {
    resetVoice();
    $("voice-status").textContent =
      "Не удалось включить микрофон. Введите текст вручную.";
  }
};
$("cancel-voice").onclick = () => {
  cancelled = true;
  recognition?.abort();
  resetVoice();
  $("voice-status").textContent = "Запись отменена.";
};
window.addEventListener("pagehide", () => {
  cancelled = true;
  recognition?.abort();
  resetVoice();
});
