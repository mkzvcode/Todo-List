'use strict';
const $ = selector => document.querySelector(selector);
const labels = { planned: 'Запланирована', in_progress: 'В работе', paused: 'Приостановлена', completed: 'Выполнена', low: 'Низкий', medium: 'Средний', high: 'Высокий' };
const sections = { home: 'Главная', today: 'Сегодня', upcoming: 'Предстоящие', all: 'Все задачи', completed: 'Выполненные', trash: 'Корзина' };
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
let tasks = [], section = 'home', editing = null, pending = null, undo = null;
async function api(path, method = 'GET', body, key) {
  const response = await fetch(path, { method, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Requested-With': 'VoiceTodo', ...(key ? { 'Idempotency-Key': key } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Ошибка запроса'); return data;
}
function notify(text) { $('#message').textContent = text; }
function day() { return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function dueDay(t) { return t.local_due_date || t.due_date; }
function overdue(t) { if (!t.due_date || t.status === 'completed' || t.deleted_at) return false; const todayInZone = new Intl.DateTimeFormat('en-CA', { timeZone: t.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); if (t.due_date !== todayInZone) return t.due_date < todayInZone; if (!t.due_time) return false; const time = new Intl.DateTimeFormat('en-GB', { timeZone: t.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()); return t.due_time < time; }
function el(tag, text, cls) { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; }
function button(text, fn) { const b = el('button', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
async function reload() { async function pages(path) { let offset=0, result=[]; do { const page=await api(path+'?timezone='+encodeURIComponent(zone)+'&limit=100&offset='+offset); result.push(...page.tasks); offset=page.next_offset; } while(offset!==null); return result; } const [normal,trash]=await Promise.all([pages('/api/tasks'),pages('/api/trash')]); tasks=[...normal,...trash];render(); }
async function action(fn, message) { try { await fn(); await reload(); notify(message); } catch (e) { notify(e.message); if (e.message.includes('изменилась')) await reload(); } }
function showEditor(task) { editing = task || null; const f = $('#task-form'); f.reset(); $('#form-error').textContent = ''; $('#form-title').textContent = task ? 'Редактировать задачу' : 'Новая задача'; for (const k of ['title','description','due_date','due_time','priority','category']) f.elements[k].value = task?.[k] || (k === 'priority' ? 'medium' : ''); f.elements.timezone.value = task?.timezone || zone; $('#editor').showModal(); f.elements.title.focus(); }
function showConfirmation(ids) { action(async () => { pending = await api('/api/actions/preview', 'POST', { ids, kind: 'permanent_delete' }); $('#confirm-text').textContent = `Удалить окончательно задач: ${pending.tasks.length}? Восстановить их будет нельзя.`; $('#confirm-list').replaceChildren(...pending.tasks.map(t => el('li', t.title))); $('#confirm-dialog').showModal(); }, ''); }
function render() {
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-current', b.dataset.section === section ? 'page' : 'false'));
  $('#assistant').hidden = section !== 'home'; $('#section-title').textContent = sections[section];
  const active = tasks.filter(t => !t.deleted_at && t.status !== 'completed');
  $('#summary').textContent = `${new Intl.DateTimeFormat('ru-RU', { dateStyle: 'full', timeZone: zone }).format(new Date())} · Активных: ${active.length} · Просрочено: ${active.filter(overdue).length}`;
  let visible = tasks.filter(t => section === 'trash' ? t.deleted_at : !t.deleted_at);
  if (section === 'today') visible = visible.filter(t => t.status !== 'completed' && dueDay(t) === day());
  if (section === 'upcoming') visible = visible.filter(t => t.status !== 'completed' && dueDay(t) > day());
  if (section === 'completed') visible = visible.filter(t => t.status === 'completed');
  if (section === 'home') visible = visible.filter(t => t.status !== 'completed' && (overdue(t) || dueDay(t) === day() || dueDay(t) > day() || !t.due_date)).sort((a,b) => (a.due_date || '9999').localeCompare(b.due_date || '9999')).slice(0, 10);
  const search = $('#search').value.trim().toLocaleLowerCase(), category = $('#category-filter').value.trim().toLocaleLowerCase(), status = $('#status-filter').value, priority = $('#priority-filter').value, due = $('#due-filter').value;
  visible = visible.filter(t => (!search || `${t.title} ${t.description || ''}`.toLocaleLowerCase().includes(search)) && (!category || (t.category || '').toLocaleLowerCase().includes(category)) && (!status || t.status === status) && (!priority || t.priority === priority) && (!due || (due === 'yes' ? !!t.due_date : due === 'no' ? !t.due_date : overdue(t))));
  const order = $('#sort').value; visible.sort((a,b) => { let n = 0; if (order === 'due') n = `${a.due_date || '9999'} ${a.due_time || '99:99'}`.localeCompare(`${b.due_date || '9999'} ${b.due_time || '99:99'}`); if (order === 'new') n = b.created_at.localeCompare(a.created_at); if (order === 'old') n = a.created_at.localeCompare(b.created_at); if (order === 'priority') n = ({high:0,medium:1,low:2}[a.priority] - {high:0,medium:1,low:2}[b.priority]); if (order === 'title') n = a.title.localeCompare(b.title, 'ru'); return n || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id); });
  const list = $('#tasks'); list.replaceChildren(); $('#empty').hidden = !!visible.length; $('#empty').textContent = search || category || status || priority || due ? 'По вашему запросу задач не найдено.' : section === 'home' ? 'Пока нет ближайших задач. Добавьте первую вручную.' : 'В этом разделе пока нет задач.';
  $('#clear-trash').hidden = section !== 'trash'; $('#clear-trash').disabled = !tasks.some(t => t.deleted_at);
  for (const t of visible) {
    const li = el('li'), head = el('div', undefined, 'task-head');
    if (!t.deleted_at) { const check = document.createElement('input'); check.type = 'checkbox'; check.checked = t.status === 'completed'; check.setAttribute('aria-label', `Выполнена: ${t.title}`); check.addEventListener('change', () => action(() => api(`/api/tasks/${t.id}`, 'PATCH', { version: t.version, status: check.checked ? 'completed' : 'planned' }), 'Статус изменён.')); head.append(check); }
    head.append(el('strong', t.title)); li.append(head);
    if (t.description) li.append(el('p', t.description, 'description'));
    li.append(el('p', [labels[t.status], `Приоритет: ${labels[t.priority]}`, t.category && `Категория: ${t.category}`, t.due_date && `Срок: ${t.due_date}${t.due_time ? ` ${t.due_time}` : ''} (${t.timezone})`, overdue(t) && 'Просрочена'].filter(Boolean).join(' · '), 'meta'));
    const actions = el('div', undefined, 'task-actions');
    if (t.deleted_at) { actions.append(button('Восстановить', () => action(() => api(`/api/trash/${t.id}/restore`, 'POST', { version: t.version }), 'Задача восстановлена.')), button('Удалить окончательно', () => showConfirmation([t.id]))); }
    else {
      actions.append(button('Редактировать', () => showEditor(t)));
      if (t.status !== 'completed') for (const [label, status] of [['Начать', 'in_progress'], ['Приостановить', 'paused'], ['В запланированные', 'planned']]) if (t.status !== status) actions.append(button(t.status === 'paused' && status === 'in_progress' ? 'Продолжить' : label, () => action(() => api(`/api/tasks/${t.id}`, 'PATCH', { version: t.version, status }), 'Статус изменён.')));
      actions.append(button('Удалить', () => action(async () => { const result = await api(`/api/tasks/${t.id}`, 'DELETE', { version: t.version }); undo = result.task; $('#undo').hidden = false; setTimeout(() => { if (undo?.id === t.id) { undo = null; $('#undo').hidden = true; } }, 8000); }, 'Задача перемещена в корзину.')));
    }
    li.append(actions); list.append(li);
  }
}
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => { section = b.dataset.section; render(); }));
for (const id of ['search','status-filter','priority-filter','category-filter','due-filter','sort']) $(`#${id}`).addEventListener('input', render);
$('#reset-filters').addEventListener('click', () => { for (const id of ['search','status-filter','priority-filter','category-filter','due-filter']) $(`#${id}`).value = ''; $('#sort').value = 'due'; render(); });
$('#add').addEventListener('click', () => showEditor(null)); $('#cancel-edit').addEventListener('click', () => $('#editor').close());
$('#task-form').addEventListener('submit', async event => { event.preventDefault(); const f = event.currentTarget; const data = Object.fromEntries(new FormData(f)); for (const k of ['description','due_date','due_time','category']) data[k] = data[k].trim() || null; if (!data.due_date) data.timezone = null; try { const save = $('#task-form button[type=submit]'); save.disabled = true; if (editing) await api(`/api/tasks/${editing.id}`, 'PATCH', { ...data, version: editing.version }); else await api('/api/tasks', 'POST', data, crypto.randomUUID()); $('#editor').close(); await reload(); notify('Задача сохранена.'); } catch (e) { $('#form-error').textContent = e.message; } finally { $('#task-form button[type=submit]').disabled = false; } });
$('#undo').addEventListener('click', () => { if (!undo) return; const t = undo; undo = null; $('#undo').hidden = true; action(() => api(`/api/trash/${t.id}/restore`, 'POST', { version: t.version }), 'Удаление отменено.'); });
$('#clear-trash').addEventListener('click', () => showConfirmation(tasks.filter(t => t.deleted_at).map(t => t.id)));
$('#cancel-delete').addEventListener('click', () => { pending = null; $('#confirm-dialog').close(); });
$('#confirm-delete').addEventListener('click', () => { if (!pending) return; const id = pending.id; pending = null; $('#confirm-dialog').close(); action(() => api('/api/actions/confirm', 'POST', { id }), 'Задачи удалены окончательно.'); });
window.addEventListener('focus', () => reload().catch(() => {}));
(async () => { try { await api('/api/session'); let old; try { const raw = localStorage.getItem('todo-list.tasks'); if (raw !== null) old = JSON.parse(raw); } catch { notify('Не удалось прочитать старый список в браузере.'); } if (old) { await api('/api/import', 'POST', { tasks: old }); try { localStorage.removeItem('todo-list.tasks'); } catch { /* imported list is protected from duplicate imports */ } } await reload(); } catch (e) { notify(`Не удалось загрузить список: ${e.message}`); } })();

