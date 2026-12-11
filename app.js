'use strict';

const STORAGE_KEY = 'todo-list.tasks';
const form = document.querySelector('#task-form');
const input = document.querySelector('#task-input');
const list = document.querySelector('#tasks');
const empty = document.querySelector('#empty');
const warning = document.querySelector('#storage-warning');

function loadTasks() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return [];
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const ids = new Set();
    for (const task of data) {
      if (!task || typeof task.id !== 'string' || !task.id || ids.has(task.id) ||
          typeof task.text !== 'string' || !task.text.trim() || typeof task.completed !== 'boolean') return [];
      ids.add(task.id);
    }
    return data;
  } catch {
    return [];
  }
}

let tasks = loadTasks();

function saveTasks() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
    warning.hidden = true;
  } catch {
    warning.hidden = false;
  }
}

function render() {
  list.replaceChildren();
  empty.hidden = tasks.length > 0;
  for (const task of tasks) {
    const item = document.createElement('li');
    item.classList.toggle('completed', task.completed);
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = task.completed;
    const text = document.createElement('span');
    text.textContent = task.text;
    checkbox.addEventListener('change', () => {
      task.completed = checkbox.checked;
      item.classList.toggle('completed', task.completed);
      saveTasks();
    });
    label.append(checkbox, text);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Удалить';
    remove.setAttribute('aria-label', `Удалить задачу: ${task.text}`);
    remove.addEventListener('click', () => {
      tasks = tasks.filter(entry => entry.id !== task.id);
      saveTasks();
      render();
      input.focus();
    });
    item.append(label, remove);
    list.append(item);
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) { input.focus(); return; }
  let id;
  do { id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`; }
  while (tasks.some(task => task.id === id));
  tasks.push({ id, text, completed: false });
  saveTasks();
  render();
  input.value = '';
  input.focus();
});

render();
