import { limits } from './config.js';
import { checkAudioDuration } from './audio.js';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { configured, interpret } from './assistant.js';
import { Temporal } from '@js-temporal/polyfill';

const databasePath = process.env.DATABASE_PATH || './data/tasks.db';
if (databasePath !== ':memory:') mkdirSync(dirname(resolve(databasePath)), { recursive: true });
const db = new DatabaseSync(databasePath);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), title TEXT NOT NULL, description TEXT, due_date TEXT, due_time TEXT, timezone TEXT, priority TEXT NOT NULL, category TEXT, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, deleted_at TEXT, version INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS tasks_owner ON tasks(workspace_id, deleted_at, created_at);
CREATE TABLE IF NOT EXISTS confirmations (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, targets TEXT NOT NULL, kind TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS requests (workspace_id TEXT NOT NULL, id TEXT NOT NULL, hash TEXT NOT NULL, result TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(workspace_id,id));
CREATE TABLE IF NOT EXISTS imports (workspace_id TEXT PRIMARY KEY); `);
db.exec(`CREATE TABLE IF NOT EXISTS ai_usage (workspace_id TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ai_usage_idx ON ai_usage(workspace_id, created_at);
CREATE TABLE IF NOT EXISTS ai_dialogue (workspace_id TEXT PRIMARY KEY, text TEXT NOT NULL, steps INTEGER NOT NULL, expires_at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS ai_pending (workspace_id TEXT PRIMARY KEY, intent TEXT NOT NULL, options TEXT NOT NULL, expires_at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS ai_context (workspace_id TEXT PRIMARY KEY, task_id TEXT, expires_at INTEGER NOT NULL);`);
db.exec(`CREATE TABLE IF NOT EXISTS speech_usage (workspace_id TEXT NOT NULL, created_at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS speech_usage_idx ON speech_usage(workspace_id,created_at); PRAGMA user_version=2;`);
const query = (sql, ...args) => db.prepare(sql).all(...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const run = (sql, ...args) => db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
const err = (status, message) => Object.assign(new Error(message), { status });
const owned = (ws, id) => one('SELECT * FROM tasks WHERE workspace_id=? AND id=?', ws, id);
const zones = new Set(['planned', 'in_progress', 'paused', 'completed']);
const activeCommands = new Set();
const sessionCreations = new Map();
function limitNewSession(address) {
  const time = Date.now();
  for (const [ip, data] of sessionCreations) if (data.reset <= time) sessionCreations.delete(ip);
  const key = address || 'unknown'; let data = sessionCreations.get(key);
  if (!data) { data = { count:0, reset:time + 60000 }; sessionCreations.set(key, data); }
  if (++data.count > 30 || sessionCreations.size > 10000) throw err(429, 'Слишком много новых сессий. Попробуйте позже.');
}
function limitAssistant(ws) {
  const time = Date.now();
  run('DELETE FROM ai_usage WHERE created_at < ?', time - 86400000);
  const minute = one('SELECT count(*) AS n FROM ai_usage WHERE workspace_id=? AND created_at>?', ws, time - 60000).n;
  const daily = one('SELECT count(*) AS n FROM ai_usage WHERE workspace_id=? AND created_at>?', ws, time - 86400000).n;
  const global = one('SELECT count(*) AS n FROM ai_usage WHERE created_at>?', time - 60000).n;
  if (minute >= limits.minute || daily >= limits.day || global >= limits.globalMinute || one('SELECT count(*) AS n FROM ai_usage').n >= limits.globalDay) throw err(429, 'Превышен лимит запросов ассистента. Попробуйте позже.');
  run('INSERT INTO ai_usage VALUES (?,?)', ws, time);
}
function localDateForTask(task, timezone) {
  if (!task.due_date || !task.due_time) return task.due_date;
  return Temporal.ZonedDateTime.from(`${task.due_date}T${task.due_time}[${task.timezone}]`).withTimeZone(timezone).toPlainDate().toString();
}
function taskOverdue(task) {
  if (!task.due_date || task.deleted_at || task.status === 'completed') return false;
  const current = Temporal.Now.zonedDateTimeISO(task.timezone);
  if (!task.due_time) return Temporal.PlainDate.compare(Temporal.PlainDate.from(task.due_date), current.toPlainDate()) < 0;
  return Temporal.ZonedDateTime.compare(Temporal.ZonedDateTime.from(`${task.due_date}T${task.due_time}[${task.timezone}]`), current) < 0;
}
function confirmAction(ws, id) { const confirmation = one('SELECT * FROM confirmations WHERE id=? AND workspace_id=?', id, ws); if (!confirmation || confirmation.expires_at < Date.now()) throw err(409, 'Подтверждение истекло.'); const parsedTargets = JSON.parse(confirmation.targets); const targets = Array.isArray(parsedTargets) ? parsedTargets : parsedTargets.targets; if (parsedTargets.scope && confirmation.kind === 'trash') { let current = query('SELECT * FROM tasks WHERE workspace_id=? AND deleted_at IS NULL', ws); if (parsedTargets.scope === 'completed') current = current.filter(t => t.status === 'completed'); if (current.length !== targets.length || current.some(t => !targets.some(([id, version]) => id === t.id && version === t.version))) throw err(409, 'Список изменился. Подтвердите заново.'); } if (!['trash','restore','update','permanent_delete'].includes(confirmation.kind) || targets.some(([taskId, version]) => { const task = owned(ws, taskId); return !task || (['trash','update'].includes(confirmation.kind) ? !!task.deleted_at : !task.deleted_at) || task.version !== version; })) throw err(409, 'Список изменился. Подтвердите заново.'); for (const [taskId, version] of targets) { if (confirmation.kind === 'trash') updateTask(ws, taskId, {}, version, 'trash'); else if (confirmation.kind === 'restore') updateTask(ws,taskId,{},version,'restore'); else if (confirmation.kind === 'update') { const changes={...parsedTargets.changes}; if ('due_date' in changes) { changes.timezone=changes.due_date ? parsedTargets.timezone : null; if (!changes.due_date) changes.due_time=null; } updateTask(ws,taskId,changes,version); } else run('DELETE FROM tasks WHERE workspace_id=? AND id=?', ws, taskId); } run('DELETE FROM confirmations WHERE id=? AND workspace_id=?', id, ws);  return targets.length; }
function assistantResult(intent, ws, timezone, selectedId = null) {
  if (intent.intent === 'confirm_pending_action') return {state:'success',message:'Операция выполнена.',result:{deleted:confirmAction(ws,intent.id)}};
  if (intent.intent === 'cancel_pending_action') { run('DELETE FROM confirmations WHERE workspace_id=?',ws); run('DELETE FROM ai_pending WHERE workspace_id=?',ws); run('DELETE FROM ai_dialogue WHERE workspace_id=?',ws); return {state:'success',message:'Операция отменена.'}; }
  const result = (state, message, extra = {}) => ({ state, message, ...extra });
  if (intent.intent === 'unsupported') return result('unsupported', 'Я могу создавать, находить и изменять ваши задачи.');
  if (intent.intent === 'clarify') return result('clarification_required', intent.question || 'Уточните, что нужно сделать.');
  if (intent.intent === 'create_tasks') {
    if (intent.tasks.length > limits.tasks) throw err(422,'Слишком много задач в одной команде.');
    const records = intent.tasks.map(t => validate({ ...t, timezone: t.due_date ? timezone : null, priority: t.priority || 'medium' }));
    const created = records.map(data => createTask(ws, data));
    if (created.length === 1) run('INSERT OR REPLACE INTO ai_context VALUES (?,?,?)', ws, created[0].id, Date.now()+limits.confirmation*1000);
    return result('success', `Создано задач: ${created.length}.`, { result: { created_ids: created.map(t => t.id) } });
  }
  const trash = intent.intent === 'restore_tasks' || intent.intent === 'request_permanent_delete';
  let candidates = query(`SELECT * FROM tasks WHERE workspace_id=? AND deleted_at IS ${trash ? 'NOT ' : ''}NULL ORDER BY created_at,id LIMIT 1000`, ws);
  if (intent.intent === 'list_tasks' || intent.intent === 'find_tasks') {
    if (intent.target) candidates = candidates.filter(t => (t.title+' '+(t.description || '')).toLocaleLowerCase('ru').includes(intent.target.toLocaleLowerCase('ru')));
    if (intent.scope === 'completed') candidates = candidates.filter(t => t.status === 'completed');
    if (intent.scope === 'today') { const today = Temporal.Now.zonedDateTimeISO(timezone).toPlainDate().toString(); candidates = candidates.filter(t => localDateForTask(t, timezone) === today && t.status !== 'completed'); }
    if (intent.scope === 'overdue') candidates = candidates.filter(taskOverdue);
    return result('success', `Найдено задач: ${candidates.length}.`, { result: { tasks: candidates.slice(0, 50) } });
  }
  if (selectedId) candidates = candidates.filter(t => t.id === selectedId);
  else if (intent.target) {
    const q = intent.target.trim().toLocaleLowerCase('ru');
    if (!q) return result('clarification_required', 'Уточните название задачи.');
    const exact = candidates.filter(t => t.title.toLocaleLowerCase('ru') === q);
    candidates = exact.length ? exact : candidates.filter(t => t.title.toLocaleLowerCase('ru').includes(q));
  } else if (intent.scope === 'completed') candidates = candidates.filter(t => t.status === 'completed');
  else if (intent.scope !== 'all') return result('clarification_required', 'Уточните название задачи.');
  if (!candidates.length) return result('clarification_required', 'Задача не найдена. Уточните название.');
  if (candidates.length > 1 && !intent.scope) { run('INSERT OR REPLACE INTO ai_pending VALUES (?,?,?,?)', ws, JSON.stringify(intent), JSON.stringify(candidates.map(t => [t.id,t.version])), Date.now()+limits.confirmation*1000); return result('clarification_required', 'Выберите задачу.', { options:candidates.slice(0,20).map(t => ({id:t.id,title:t.title,due_date:t.due_date,status:t.status})) }); }
  if (intent.intent === 'request_permanent_delete' || ['trash_tasks','restore_tasks','update_task','set_task_status'].includes(intent.intent) && (candidates.length > 1 || intent.scope)) {
    const id = randomBytes(32).toString('hex'), expires = Date.now()+limits.confirmation*1000;
    run('INSERT INTO confirmations VALUES (?,?,?,?,?)', id, ws, JSON.stringify({ targets:candidates.map(t => [t.id,t.version]), scope:intent.target ? null : intent.scope, changes:Object.fromEntries(intent.changes.map(c => [c.field,c.value])), timezone }), intent.intent === 'trash_tasks' ? 'trash' : intent.intent === 'restore_tasks' ? 'restore' : ['update_task','set_task_status'].includes(intent.intent) ? 'update' : 'permanent_delete', expires);
    return result('confirmation_required', `Подтвердите изменение задач: ${candidates.length}.`, { pending_action:{ id, expires_at:expires, tasks:candidates.map(t => ({ id:t.id, title:t.title })) } });
  }
  if (candidates.length !== 1) return result('clarification_required', 'Уточните одну задачу.');
  const t = candidates[0]; let updated;
  if (intent.intent === 'trash_tasks') updated = updateTask(ws,t.id,{},t.version,'trash');
  else if (intent.intent === 'restore_tasks') updated = updateTask(ws,t.id,{},t.version,'restore');
  else if (intent.intent === 'update_task' || intent.intent === 'set_task_status') {
    if (!intent.changes.length) return result('clarification_required', 'Уточните, что изменить.');
    const changes = Object.fromEntries(intent.changes.map(c => [c.field,c.value]));
    if ('due_date' in changes) { if (changes.due_date === null) { changes.due_time = null; changes.timezone = null; } else changes.timezone = timezone; }
    updated = updateTask(ws,t.id,changes,t.version);
  } else return result('unsupported', 'Я могу создавать, находить и изменять ваши задачи.');
  run('INSERT OR REPLACE INTO ai_context VALUES (?,?,?)', ws, t.id, Date.now()+limits.confirmation*1000);
  return result('success', `Задача «${updated.title}» обновлена.`, { result:{ task:updated } });
}
function validate(input, old = {}) {
  const allowed = ['title', 'description', 'due_date', 'due_time', 'timezone', 'priority', 'category', 'status'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !allowed.includes(k))) throw err(400, 'Некорректные поля задачи.');
  const v = { title: '', description: null, due_date: null, due_time: null, timezone: null, priority: 'medium', category: null, status: 'planned', ...old, ...input };
  if (typeof v.title !== 'string' || !(v.title = v.title.trim()) || v.title.length > 150) throw err(422, 'Название должно содержать от 1 до 150 символов.');
  for (const [k, max] of [['description', 2000], ['category', 50]]) {
    if (v[k] != null && typeof v[k] !== 'string') throw err(422, 'Некорректное поле: ' + k);
    v[k] = v[k]?.trim() || null;
    if (v[k]?.length > max) throw err(422, 'Слишком длинное поле: ' + k);
  }
  if (!['low', 'medium', 'high'].includes(v.priority) || !zones.has(v.status)) throw err(422, 'Некорректный статус или приоритет.');
  if (v.due_date !== null) {
    if (typeof v.due_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.due_date) || Number.isNaN(Date.parse(v.due_date)) || new Date(v.due_date).toISOString().slice(0, 10) !== v.due_date) throw err(422, 'Некорректная дата.');
    if (typeof v.timezone !== 'string') throw err(422, 'Укажите часовой пояс.');
    try { new Intl.DateTimeFormat('en', { timeZone: v.timezone }); } catch { throw err(422, 'Некорректный часовой пояс.'); }
  } else { if (v.due_time) throw err(422, 'Время нельзя указать без даты.'); v.timezone = null; v.due_time = null; }
  if (v.due_time !== null && (typeof v.due_time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.due_time))) throw err(422, 'Некорректное время.');
  if (v.due_date && v.due_time) {
    try { Temporal.ZonedDateTime.from(`${v.due_date}T${v.due_time}[${v.timezone}]`, { disambiguation:'reject' }); }
    catch { throw err(422, 'Указанное время неоднозначно или не существует в этом часовом поясе.'); }
  }
  return Object.fromEntries(allowed.map(k => [k, v[k]]));
}
function createTask(ws, data) {
  if (one('SELECT count(*) AS n FROM tasks WHERE workspace_id=?',ws).n >= 1000) throw err(422,'В рабочем пространстве достигнут лимит 1000 задач.');
  const v = validate(data), id = randomUUID(), stamp = now();
  run('INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', id, ws, v.title, v.description, v.due_date, v.due_time, v.timezone, v.priority, v.category, v.status, stamp, stamp, v.status === 'completed' ? stamp : null, null, 1);
  return owned(ws, id);
}
function updateTask(ws, id, patch, version, action = '') {
  const old = owned(ws, id); if (!old) throw err(404, 'Задача не найдена.');
  if (!Number.isInteger(version) || old.version !== version) throw err(409, 'Задача изменилась в другой вкладке. Обновите список.');
  if (action === 'trash' && old.deleted_at || action === 'restore' && !old.deleted_at || !action && old.deleted_at) throw err(409, 'Состояние задачи изменилось.');
  const v = validate(patch, old);
  if (!action && Object.entries(v).every(([key, value]) => old[key] === value)) return old;
  const completed = v.status === 'completed' ? (old.completed_at || now()) : null;
  run('UPDATE tasks SET title=?,description=?,due_date=?,due_time=?,timezone=?,priority=?,category=?,status=?,updated_at=?,completed_at=?,deleted_at=?,version=version+1 WHERE workspace_id=? AND id=? AND version=?', v.title, v.description, v.due_date, v.due_time, v.timezone, v.priority, v.category, v.status, now(), completed, action === 'trash' ? now() : action === 'restore' ? null : old.deleted_at, ws, id, version);
  return owned(ws, id);
}
function json(res, code, body, headers = {}) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }); res.end(JSON.stringify(body)); }
async function readJson(req) { let chunks = [], n = 0; for await (const chunk of req) { n += chunk.length; if (n > 100_000) throw err(413, 'Слишком большой запрос.'); chunks.push(chunk); } try { return JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { throw err(400, 'Некорректный JSON.'); } }
async function readAudio(req) { const parts = []; let size = 0; for await (const part of req) { size += part.length; if (size > limits.audio) throw err(413, 'Запись слишком большая.'); parts.push(part); } return Buffer.concat(parts); }
async function provider(path, body, headers = {}) {
  try { const response = await fetch('https://api.openai.com/v1/' + path, { method:'POST', headers:{ Authorization:`Bearer ${process.env.OPENAI_API_KEY}`, ...headers }, body, signal:AbortSignal.timeout(30000) }); if (!response.ok) throw new Error('PROVIDER_ERROR'); return response; }
  catch { throw err(503, 'Сервис обработки речи недоступен.'); }
}
const assets = { '/voice-meter.js':['voice-meter.js','text/javascript'], '/theme.js':['theme.js','text/javascript'], '/rabbit-field.js':['rabbit-field.js','text/javascript'], '/theme.css':['theme.css','text/css'], '/fonts.css':['fonts.css','text/css'], '/voice.js': ['voice.js', 'text/javascript'], '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
const cleanup = setInterval(() => { const time=Date.now(); for (const table of ['confirmations','ai_context','ai_pending','ai_dialogue']) run('DELETE FROM '+table+' WHERE expires_at<?',time); run('DELETE FROM requests WHERE created_at<?',time-86400000); },60000); cleanup.unref();
for (const family of ['oswald','manrope']) for (const subset of ['cyrillic','latin']) { const file=`fonts/${family}-${subset}-500-normal.woff2`; assets['/'+file]=[file,'font/woff2']; }
export const server = createServer(async (req, res) => {
  const requestId = randomUUID();
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && assets[url.pathname]) { const [file, type] = assets[url.pathname]; res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; connect-src 'self'; media-src 'self' blob:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }); return res.end(readFileSync(new URL(file, import.meta.url))); }
    if (!url.pathname.startsWith('/api/')) throw err(404, 'Не найдено.');
    if (!['GET', 'HEAD'].includes(req.method)) {
      const origin = req.headers.origin; const expected = `${process.env.NODE_ENV === 'production' ? 'https' : 'http'}://${req.headers.host}`;
      if (origin !== expected || req.headers['x-requested-with'] !== 'VoiceTodo') throw err(403, 'Запрос отклонён.');
    }
    let ws = /(?:^|;\s*)vt_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
    if (!ws || !one('SELECT id FROM workspaces WHERE id=?', ws)) { limitNewSession(req.socket.remoteAddress); ws = randomBytes(32).toString('hex'); run('INSERT INTO workspaces VALUES (?,?)', ws, now()); res.setHeader('Set-Cookie', `vt_session=${ws}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`); }
    const path = url.pathname, method = req.method;
    if (path === '/api/session' && method === 'GET') return json(res, 200, { ai_enabled: configured(), voice_max_seconds:limits.seconds, audio_max_bytes:limits.audio });
    if ((path === '/api/tasks' || path === '/api/trash') && method === 'GET') {
      const timezone=url.searchParams.get('timezone') || 'UTC';
      try { new Intl.DateTimeFormat('en',{timeZone:timezone}); } catch { throw err(422,'Некорректный часовой пояс.'); }
      const offset=Number(url.searchParams.get('offset') || 0), limit=Number(url.searchParams.get('limit') || 100);
      if (!Number.isSafeInteger(offset) || offset<0 || !Number.isSafeInteger(limit) || limit<1 || limit>1000) throw err(400,'Некорректная страница.');
      const rows=query(`SELECT * FROM tasks WHERE workspace_id=? AND deleted_at IS ${path === '/api/trash' ? 'NOT ' : ''}NULL ORDER BY created_at,id LIMIT ? OFFSET ?`,ws,limit+1,offset);
      return json(res,200,{tasks:rows.slice(0,limit).map(t=>({...t,local_due_date:localDateForTask(t,timezone)})),next_offset:rows.length>limit ? offset+limit : null});
    }
    if (path === '/api/tasks' && method === 'POST') {
      const data = await readJson(req); const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || key.length < 8 || key.length > 100) throw err(400, 'Укажите идентификатор запроса.');
      const hash = createHash('sha256').update(JSON.stringify(data)).digest('hex');
      const prior = one('SELECT hash,result FROM requests WHERE workspace_id=? AND id=?', ws, key);
      if (prior) { if (prior.hash !== hash) throw err(409, 'Идентификатор запроса уже использован.'); return json(res, 200, JSON.parse(prior.result)); }
      db.exec('BEGIN IMMEDIATE'); try { const task = createTask(ws, data); const result = { task }; run('INSERT INTO requests VALUES (?,?,?,?,?)', ws, key, hash, JSON.stringify(result), Date.now()); db.exec('COMMIT'); return json(res, 201, result); } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    if (path === '/api/import' && method === 'POST') {
      const data = await readJson(req); if (!Array.isArray(data.tasks) || data.tasks.length > 1000) throw err(400, 'Некорректный список.');
      if (one('SELECT workspace_id FROM imports WHERE workspace_id=?', ws)) return json(res, 200, { imported: false });
      db.exec('BEGIN IMMEDIATE'); try { for (const t of data.tasks) { if (!t || typeof t.text !== 'string' || typeof t.completed !== 'boolean') throw err(422, 'Некорректные сохранённые задачи.'); createTask(ws, { title: t.text, status: t.completed ? 'completed' : 'planned' }); } run('INSERT INTO imports VALUES (?)', ws); db.exec('COMMIT'); return json(res, 200, { imported: true }); } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    let match = path.match(/^\/api\/(tasks|trash)\/([a-f0-9-]+)(?:\/(restore))?$/);
    if (match) {
      const [, area, id, restore] = match;
      if (method === 'GET' && area === 'tasks' && !restore) { const task = owned(ws, id); if (!task || task.deleted_at) throw err(404, 'Задача не найдена.'); return json(res, 200, { task }); }
      if (method === 'PATCH' && area === 'tasks' && !restore) { const { version, ...patch } = await readJson(req); return json(res, 200, { task: updateTask(ws, id, patch, version) }); }
      if (method === 'DELETE' && area === 'tasks' && !restore) { const { version } = await readJson(req); return json(res, 200, { task: updateTask(ws, id, {}, version, 'trash') }); }
      if (method === 'POST' && area === 'trash' && restore) { const { version } = await readJson(req); return json(res, 200, { task: updateTask(ws, id, {}, version, 'restore') }); }
    }
    if (path === '/api/actions/preview' && method === 'POST') {
      const { ids, kind } = await readJson(req); if (kind !== 'permanent_delete' || !Array.isArray(ids) || !ids.length || ids.length > 1000 || new Set(ids).size !== ids.length) throw err(400, 'Некорректный запрос.');
      const tasks = ids.map(id => owned(ws, id)); if (tasks.some(t => !t || !t.deleted_at)) throw err(409, 'Корзина изменилась.');
      const token = randomBytes(32).toString('hex'), expires = Date.now() + limits.confirmation*1000;
      run('INSERT INTO confirmations VALUES (?,?,?,?,?)', token, ws, JSON.stringify(tasks.map(t => [t.id, t.version])), kind, expires);
      return json(res, 200, { id: token, expires_at: expires, tasks: tasks.map(t => ({ id: t.id, title: t.title })) });
    }
    if (path === '/api/actions/confirm' && method === 'POST') {
      const { id } = await readJson(req); db.exec('BEGIN IMMEDIATE'); try { const deleted = confirmAction(ws, id); db.exec('COMMIT'); return json(res, 200, { deleted }); } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    if (path === '/api/actions/cancel' && method === 'POST') { const { id } = await readJson(req); run('DELETE FROM confirmations WHERE workspace_id=? AND id=?', ws, id); return json(res, 200, { cancelled:true }); }
    if (path === '/api/assistant/command' && method === 'POST') {
      const data = await readJson(req), key = req.headers['idempotency-key'];
      if (!data || Object.keys(data).some(k => !['text','timezone','choice'].includes(k)) || typeof data.text !== 'string' || (!data.text.trim() && !data.choice) || data.text.length > limits.text || typeof data.timezone !== 'string') throw err(400, 'Укажите команду и часовой пояс.');
      try { new Intl.DateTimeFormat('en', { timeZone:data.timezone }); } catch { throw err(422, 'Некорректный часовой пояс.'); }
      if (typeof key !== 'string' || key.length < 8 || key.length > 100) throw err(400, 'Укажите идентификатор запроса.');
      const id = 'assistant:' + key, hash = createHash('sha256').update(JSON.stringify(data)).digest('hex');
      const previous = one('SELECT hash,result FROM requests WHERE workspace_id=? AND id=?', ws, id);
      if (previous) { if (previous.hash !== hash) throw err(409, 'Идентификатор запроса уже использован.'); return json(res, 200, JSON.parse(previous.result)); }
      if (!configured()) throw err(503, 'Ассистент не настроен. Ручное управление доступно.');
      if (activeCommands.has(ws)) throw err(409, 'Предыдущая команда ещё обрабатывается.');
      limitAssistant(ws); activeCommands.add(ws);
      try {
        const context = one('SELECT task_id FROM ai_context WHERE workspace_id=? AND expires_at>?', ws, Date.now());
        const task = context && owned(ws, context.task_id);
        let selectedId = null, parsed;
        const dialogue = one('SELECT * FROM ai_dialogue WHERE workspace_id=? AND expires_at>?',ws,Date.now());
        if (dialogue?.steps >= 3) { run('DELETE FROM ai_dialogue WHERE workspace_id=?',ws); throw err(422,'Сформулируйте команду заново или используйте ручную форму.'); }
        const inputText = dialogue ? dialogue.text+'\nОтвет на уточнение: '+data.text : data.text;
        const ordinal = /^(первую|вторую|третью|1|2|3)[.!]?$/iu.exec(data.text.trim());
        if (!data.choice && ordinal) { const choice = one('SELECT * FROM ai_pending WHERE workspace_id=? AND expires_at>?',ws,Date.now()); if (choice) { const index = ['первую','вторую','третью'].indexOf(ordinal[1].toLowerCase()); data.choice = JSON.parse(choice.options)[index < 0 ? Number(ordinal[1])-1 : index]?.[0]; } }
        if (data.choice) {
          const pending = one('SELECT * FROM ai_pending WHERE workspace_id=? AND expires_at>?', ws, Date.now());
          const candidate = pending && JSON.parse(pending.options).find(([id]) => id === data.choice);
          const selected = candidate && owned(ws, candidate[0]);
          if (!selected || selected.version !== candidate[1]) throw err(409, 'Выбор устарел. Повторите команду.');
          selectedId = selected.id; parsed = JSON.parse(pending.intent); run('DELETE FROM ai_pending WHERE workspace_id=?', ws);
        } else if (/^(да|подтверждаю|подтвердить)[.!]?$/iu.test(data.text.trim())) {
          const pending = one('SELECT id FROM confirmations WHERE workspace_id=? AND expires_at>? ORDER BY expires_at DESC LIMIT 1',ws,Date.now());
          if (!pending) throw err(409,'Нет действующего подтверждения. Повторите команду.');
          parsed = {intent:'confirm_pending_action',id:pending.id};
        } else if (/^(отмена|отмени|нет)[.!]?$/iu.test(data.text.trim())) parsed = {intent:'cancel_pending_action'};
        else parsed = await interpret(inputText.trim(), data.timezone, task && !task.deleted_at ? { title:task.title } : null);
        db.exec('BEGIN IMMEDIATE'); try { const result = { request_id:key, ...assistantResult(parsed, ws, data.timezone, selectedId) }; if (result.state === 'clarification_required') run('INSERT OR REPLACE INTO ai_dialogue VALUES (?,?,?,?)',ws,inputText.slice(0,4000),(dialogue?.steps || 0)+1,Date.now()+limits.confirmation*1000); else run('DELETE FROM ai_dialogue WHERE workspace_id=?',ws); run('INSERT INTO requests VALUES (?,?,?,?,?)', ws, id, hash, JSON.stringify(result), Date.now()); db.exec('COMMIT'); return json(res, 200, result); } catch (e) { db.exec('ROLLBACK'); throw e; }
      } catch (e) { if (e.status) throw e; throw err(503, 'Не удалось обработать команду. Попробуйте позже.'); } finally { activeCommands.delete(ws); }
    }
    const requestMatch = path.match(/^\/api\/assistant\/requests\/([a-zA-Z0-9_-]{8,100})$/);
    if (requestMatch && method === 'GET') { const record = one('SELECT result FROM requests WHERE workspace_id=? AND id=?', ws, 'assistant:' + requestMatch[1]); if (!record) throw err(404, 'Запрос не найден.'); return json(res, 200, JSON.parse(record.result)); }
    if (path === '/api/assistant/transcribe' && method === 'POST') {
      if (!configured() || !process.env.AI_STT_MODEL) throw err(503, 'Распознавание речи не настроено.');
      if (activeCommands.has(ws)) throw err(409, 'Другая команда ещё обрабатывается.');
      const audio = await readAudio(req);
      const isWebm = audio.length > 4 && audio.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
      const isOgg = audio.length > 4 && audio.subarray(0,4).toString('ascii') === 'OggS';
      if (!isWebm && !isOgg) throw err(415, 'Неподдерживаемый или пустой формат записи.');
      try { await checkAudioDuration(audio,isWebm ? 'webm' : 'ogg'); } catch { throw err(422,'Запись должна содержать не более 30 секунд аудио.'); }
      limitAssistant(ws); activeCommands.add(ws);
      try { const form = new FormData(); form.append('model', process.env.AI_STT_MODEL); form.append('file', new Blob([audio], { type:isWebm ? 'audio/webm' : 'audio/ogg' }), isWebm ? 'voice.webm' : 'voice.ogg'); const response = await provider('audio/transcriptions', form); const result = await response.json(); if (typeof result.text !== 'string' || !result.text.trim() || result.text.length > 1000) throw err(422, 'Не удалось распознать команду.'); return json(res, 200, { text:result.text.trim() }); } finally { activeCommands.delete(ws); }
    }
    if (path === '/api/assistant/speech' && method === 'POST') {
      if (!configured() || !process.env.AI_TTS_MODEL || !process.env.AI_TTS_VOICE) throw err(503, 'Озвучивание не настроено.');
      const { request_id } = await readJson(req); if (typeof request_id !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(request_id)) throw err(400, 'Некорректный идентификатор.');
      const record = one('SELECT result FROM requests WHERE workspace_id=? AND id=?', ws, 'assistant:' + request_id); if (!record) throw err(404, 'Ответ не найден.');
      const message = JSON.parse(record.result).message; if (typeof message !== 'string' || message.length > 1000) throw err(400, 'Ответ недоступен.');
      run('DELETE FROM speech_usage WHERE created_at<?',Date.now()-86400000); if (one('SELECT count(*) AS n FROM speech_usage WHERE workspace_id=?',ws).n >= limits.speechDay) throw err(429,'Лимит озвучивания исчерпан.'); limitAssistant(ws); run('INSERT INTO speech_usage VALUES (?,?)',ws,Date.now()); const response = await provider('audio/speech', JSON.stringify({ model:process.env.AI_TTS_MODEL, voice:process.env.AI_TTS_VOICE, input:message }), { 'Content-Type':'application/json' });
      const audio = Buffer.from(await response.arrayBuffer()); if (audio.length > 10*1024*1024) throw err(502, 'Ответ сервиса слишком велик.');
      res.writeHead(200, { 'Content-Type':'audio/mpeg', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' }); return res.end(audio);
    }
    if (path.startsWith('/api/assistant/')) throw err(503, 'Ассистент пока недоступен. Используйте ручное управление.');
    throw err(404, 'Не найдено.');
  } catch (e) { const status = e.status || 500; if (status === 500) console.error(JSON.stringify({ request_id: requestId, code: 'INTERNAL_ERROR' })); if (!res.headersSent) json(res, status, { error: status === 500 ? 'Ошибка сервера. Попробуйте позже.' : e.message, request_id: requestId }); else res.end(); }
});
if (process.env.NODE_ENV !== 'test') server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Voice To-Do server ready'));


