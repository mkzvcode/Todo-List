import { test, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.NODE_ENV = 'test'; process.env.DATABASE_PATH = ':memory:';
const { server } = await import('../server.js');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
async function call(path, { method = 'GET', body, cookie, key } = {}) { const response = await fetch(base + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(method !== 'GET' ? { Origin: base, 'X-Requested-With': 'VoiceTodo', 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0], data: await response.json() }; }
test('isolated workspaces, idempotency, conflicts and trash confirmation', async () => {
  const a = (await call('/api/session')).cookie, b = (await call('/api/session')).cookie;
  const payload = { title: 'Отчёт', due_date: '2026-12-11', timezone: 'Asia/Yekaterinburg' };
  const created = await call('/api/tasks', { method:'POST', body:payload, cookie:a, key:'request-123' }); assert.equal(created.status, 201);
  const task = created.data.task; assert.equal(task.status, 'planned');
  const repeat = await call('/api/tasks', { method:'POST', body:payload, cookie:a, key:'request-123' }); assert.equal(repeat.data.task.id, task.id);
  assert.equal((await call('/api/tasks', { cookie:b })).data.tasks.length, 0);
  assert.equal((await call(`/api/tasks/${task.id}`, { cookie:b })).status, 404);
  assert.equal((await call(`/api/tasks/${task.id}`, { method:'PATCH', cookie:a, body:{ version:99, status:'completed' } })).status, 409);
  const completed = await call(`/api/tasks/${task.id}`, { method:'PATCH', cookie:a, body:{ version:1, status:'completed' } }); assert.ok(completed.data.task.completed_at);
  const trashed = await call(`/api/tasks/${task.id}`, { method:'DELETE', cookie:a, body:{ version:2 } }); assert.ok(trashed.data.task.deleted_at);
  const preview = await call('/api/actions/preview', { method:'POST', cookie:a, body:{ kind:'permanent_delete', ids:[task.id] } }); assert.equal(preview.data.tasks[0].title, 'Отчёт');
  assert.equal((await call('/api/actions/confirm', { method:'POST', cookie:b, body:{ id:preview.data.id } })).status, 409);
  const restored = await call(`/api/trash/${task.id}/restore`, { method:'POST', cookie:a, body:{ version:3 } }); assert.equal(restored.data.task.status, 'completed');
  assert.equal((await call('/api/actions/confirm', { method:'POST', cookie:a, body:{ id:preview.data.id } })).status, 409);
});
test('validation, csrf, and legacy import', async () => {
  const a = (await call('/api/session')).cookie;
  assert.equal((await call('/api/tasks', { method:'POST', cookie:a, key:'request-456', body:{ title:'   ' } })).status, 422);
  const bad = await fetch(base + '/api/tasks', { method:'POST', headers:{ Cookie:a, 'Content-Type':'application/json' }, body:'{}' }); assert.equal(bad.status, 403);
  const imported = await call('/api/import', { method:'POST', cookie:a, body:{ tasks:[{ text:'Старое дело', completed:true }] } }); assert.equal(imported.data.imported, true);
  assert.equal((await call('/api/import', { method:'POST', cookie:a, body:{ tasks:[{ text:'Старое дело', completed:true }] } })).data.imported, false);
  const tasks = (await call('/api/tasks', { cookie:a })).data.tasks; assert.equal(tasks.length, 1); assert.equal(tasks[0].status, 'completed');
});

test('AI commands use validated intents, idempotency and workspace-scoped confirmation', async () => {
  const { setTestAdapter } = await import('../assistant.js');
  const empty = { target:null, tasks:[], changes:[], question:null, scope:null };
  let calls = 0;
  setTestAdapter(async text => { calls++; if (text === 'create') return { ...empty, intent:'create_tasks', tasks:[{ title:'Хлеб', description:null, due_date:null, due_time:null, priority:null, category:null },{ title:'Отчёт', description:null, due_date:'2027-01-01', due_time:null, priority:'high', category:null }] }; if (text === 'trash') return { ...empty, intent:'trash_tasks', scope:'all' }; return { ...empty, intent:'update_task', target:'Хлеб', changes:[{ field:'workspace_id', value:'other' }] }; });
  const a = (await call('/api/session')).cookie, b = (await call('/api/session')).cookie;
  const body = { text:'create', timezone:'Asia/Yekaterinburg' };
  const create = await call('/api/assistant/command', { method:'POST', cookie:a, key:'command-123', body });
  assert.equal(create.status, 200); assert.equal(create.data.result.created_ids.length, 2);
  const repeat = await call('/api/assistant/command', { method:'POST', cookie:a, key:'command-123', body }); assert.deepEqual(repeat.data.result, create.data.result); assert.equal(calls, 1);
  assert.equal((await call('/api/tasks', { cookie:b })).data.tasks.length, 0);
  const invalid = await call('/api/assistant/command', { method:'POST', cookie:a, key:'command-124', body:{ ...body, text:'bad' } }); assert.equal(invalid.status, 503);
  assert.equal((await call('/api/tasks', { cookie:a })).data.tasks.length, 2);
  const preview = await call('/api/assistant/command', { method:'POST', cookie:a, key:'command-125', body:{ ...body, text:'trash' } }); assert.equal(preview.data.state, 'confirmation_required');
  assert.equal((await call('/api/actions/confirm', { method:'POST', cookie:b, body:{ id:preview.data.pending_action.id } })).status, 409);
  assert.equal((await call('/api/tasks', { cookie:a })).data.tasks.length, 2);
  assert.equal((await call('/api/actions/confirm', { method:'POST', cookie:a, body:{ id:preview.data.pending_action.id } })).data.deleted, 2);
  assert.equal((await call('/api/trash', { cookie:a })).data.tasks.length, 2);
  setTestAdapter(undefined);
});
test('DST gaps and ambiguous local times are rejected', async () => {
  const cookie = (await call('/api/session')).cookie;
  const response = await call('/api/tasks', { method:'POST', cookie, key:'request-dst', body:{ title:'Тест', due_date:'2027-03-28', due_time:'02:30', timezone:'Europe/Berlin' } });
  assert.equal(response.status, 422);
});

test('bulk confirmation rejects a changed target set', async () => {
  const { setTestAdapter } = await import('../assistant.js');
  setTestAdapter(async () => ({ intent:'trash_tasks', target:null, tasks:[], changes:[], question:null, scope:'all' }));
  const cookie = (await call('/api/session')).cookie;
  await call('/api/tasks', { method:'POST', cookie, key:'target-one', body:{ title:'Первое' } });
  const preview = await call('/api/assistant/command', { method:'POST', cookie, key:'bulk-preview', body:{ text:'Удалить все', timezone:'UTC' } });
  await call('/api/tasks', { method:'POST', cookie, key:'target-two', body:{ title:'Второе' } });
  const confirm = await call('/api/actions/confirm', { method:'POST', cookie, body:{ id:preview.data.pending_action.id } });
  assert.equal(confirm.status, 409); assert.equal((await call('/api/tasks', { cookie })).data.tasks.length, 2);
  setTestAdapter(undefined);
});

test('ambiguous targets require a workspace-scoped selection', async () => {
  const { setTestAdapter } = await import('../assistant.js');
  setTestAdapter(async () => ({ intent:'update_task', target:'Отчёт', tasks:[], changes:[{field:'priority',value:'high'}], question:null, scope:null }));
  const cookie = (await call('/api/session')).cookie;
  for (const key of ['duplicate-one','duplicate-two']) await call('/api/tasks',{method:'POST',cookie,key,body:{title:'Отчёт'}});
  const response = await call('/api/assistant/command',{method:'POST',cookie,key:'ambiguous-one',body:{text:'Сделай отчёт важным',timezone:'UTC'}});
  assert.equal(response.data.state,'clarification_required'); assert.equal(response.data.options.length,2);
  const selected = response.data.options[1].id;
  const result = await call('/api/assistant/command',{method:'POST',cookie,key:'ambiguous-two',body:{text:'',timezone:'UTC',choice:selected}});
  assert.equal(result.data.result.task.id, selected); assert.equal(result.data.result.task.priority,'high');
  assert.equal((await call('/api/tasks',{cookie})).data.tasks.filter(t => t.priority === 'high').length,1);
  setTestAdapter(undefined);
});

test('paginated listing converts timed deadlines and preserves date-only deadlines',async()=>{
 const cookie=(await call('/api/session')).cookie;
 await call('/api/tasks',{method:'POST',cookie,key:'zone-timed',body:{title:'Ночная задача',due_date:'2027-01-02',due_time:'01:00',timezone:'Asia/Yekaterinburg'}});
 await call('/api/tasks',{method:'POST',cookie,key:'zone-date',body:{title:'Без времени',due_date:'2027-01-02',timezone:'Asia/Yekaterinburg'}});
 const first=await call('/api/tasks?limit=1&timezone=America%2FNew_York',{cookie});assert.equal(first.data.tasks.length,1);assert.equal(first.data.next_offset,1);assert.equal(first.data.tasks[0].local_due_date,'2027-01-01');
 const second=await call('/api/tasks?limit=1&offset=1&timezone=America%2FNew_York',{cookie});assert.equal(second.data.next_offset,null);assert.equal(second.data.tasks[0].local_due_date,'2027-01-02');
 assert.equal((await call('/api/tasks?limit=-1',{cookie})).status,400);
});
