'use strict';
(() => {
  const get = id => document.getElementById(id);
  let busy = false, recorder, stream, chunks = [], cancelled = false, timer, tick, audio, objectUrl, lastRequest, requestPayload;
  const meter = new VoiceMeter(document.querySelectorAll('.voice-wave span'));
  let permissionPending = false, disposed = false;
  const state = text => { get('ai-state').textContent = text; };
  const recordState = active => { get('assistant').dataset.recording = String(active); get('record').setAttribute('aria-pressed',String(active)); get('record').setAttribute('aria-label',active ? 'Завершить голосовой ввод' : 'Начать голосовой ввод'); get('record-label').textContent = active ? 'Завершить запись' : 'Голосовой ввод'; get('send-command').disabled = active; };
  let maxSeconds=30, maxBytes=10485760; api('/api/session').then(config=>{maxSeconds=config.voice_max_seconds || 30;maxBytes=config.audio_max_bytes || 10485760;}).catch(()=>{});
  const sound = get('sound');
  try { sound.checked = localStorage.getItem('voice-todo.sound') === 'true'; } catch {}
  sound.onchange = () => { try { localStorage.setItem('voice-todo.sound', sound.checked); } catch {} if (!sound.checked) stopAudio(); };
  function stopAudio() { audio?.pause(); audio = null; if (objectUrl) URL.revokeObjectURL(objectUrl); objectUrl = null; get('stop-audio').hidden = true; }
  async function speech(id) {
    stopAudio(); state('Подготовка озвучивания');
    try { const r = await fetch('/api/assistant/speech', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Requested-With':'VoiceTodo' }, body:JSON.stringify({ request_id:id }) }); if (!r.ok) throw new Error('Озвучивание недоступно; текст ответа сохранён.'); objectUrl = URL.createObjectURL(await r.blob()); audio = new Audio(objectUrl); get('stop-audio').hidden = false; audio.onended = () => { stopAudio(); state('Готов к команде'); }; await audio.play(); state('Озвучивание ответа'); } catch (e) { stopAudio(); state(e.message); }
  }
  function renderAnswer(result) {
    get('ai-answer').textContent = result.message || ''; get('ai-options').replaceChildren();
    if (result.result?.tasks) for (const task of result.result.tasks) { const p = document.createElement('p'); p.textContent = `${task.title}${task.due_date ? ' — '+task.due_date : ''}`; get('ai-options').append(p); }
    if (result.pending_action) { const pending = result.pending_action; const p = document.createElement('p'); p.textContent = pending.tasks.map(t => t.title).join(', '); get('ai-options').append(p); for (const [label, endpoint] of [['Подтвердить','confirm'],['Отмена','cancel']]) { const button = document.createElement('button'); button.textContent = label; button.onclick = async () => { button.disabled = true; try { await api('/api/actions/'+endpoint, 'POST', { id:pending.id }); get('ai-options').replaceChildren(); get('ai-answer').textContent = endpoint === 'confirm' ? 'Операция выполнена.' : 'Операция отменена.'; await reload(); } catch(e) { get('ai-answer').textContent = e.message; } }; get('ai-options').append(button); } }
    if (result.options) for (const option of result.options) { const button = document.createElement('button'); button.textContent = `${option.title} ${option.due_date || 'без срока'}`; button.onclick = () => sendCommand('', false, option.id); get('ai-options').append(button); }
    state(result.state === 'clarification_required' ? 'Нужно уточнение' : result.state === 'confirmation_required' ? 'Ожидается подтверждение' : 'Готов к команде');
  }
  async function sendCommand(text, voice = false, choice) {
    if (busy || permissionPending || recorder?.state === 'recording') return; busy = true; get('send-command').disabled = true; stopAudio(); state('Обработка команды');
    const payload = { text, timezone:Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', ...(choice ? { choice } : {}) };
    if (JSON.stringify(payload) !== JSON.stringify(requestPayload)) { lastRequest = crypto.randomUUID(); requestPayload = payload; }
    try { let result; try { result = await api('/api/assistant/command','POST',payload,lastRequest); } catch(e) { try { result = await api('/api/assistant/requests/'+lastRequest); } catch { throw e; } } renderAnswer(result); await reload(); get('replay').hidden = false; get('replay').onclick = () => speech(result.request_id); if (voice && sound.checked && result.state === 'success') await speech(result.request_id); requestPayload = undefined; } catch(e) { state(e.message); } finally { busy = false; get('send-command').disabled = false; }
  }
  get('command-form').onsubmit = e => { e.preventDefault(); sendCommand(get('command-text').value.trim()); };
  function release() { meter.stop(); recordState(false); permissionPending = false; clearTimeout(timer); clearInterval(tick); stream?.getTracks().forEach(t => t.stop()); stream = null; get('record').disabled = false; get('stop-record').hidden = true; get('cancel-record').hidden = true; }
  async function record() {
    if (recorder?.state === 'recording') { recorder.stop(); return; }
    if (busy || permissionPending) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { state('Голосовая запись не поддерживается. Используйте текстовый ввод.'); return; }
    permissionPending = true; get('record').disabled = true; stopAudio(); state('Запрос разрешения микрофона'); cancelled = false;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio:true }); if (disposed) { release(); return; } const mimeType = ['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/webm'].find(t => MediaRecorder.isTypeSupported(t)); if (!mimeType) throw new Error('Формат записи не поддерживается. Используйте текст.'); recorder = new MediaRecorder(stream, { mimeType }); chunks = []; recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); }; recorder.onstop = async () => { release(); if (cancelled) { state('Запись отменена'); return; } busy = true; state('Распознавание речи'); try { const blob = new Blob(chunks, { type:mimeType }); if (blob.size > maxBytes) throw new Error('Запись слишком большая.'); const response = await fetch('/api/assistant/transcribe', { method:'POST', headers:{ 'Content-Type':mimeType, 'X-Requested-With':'VoiceTodo' }, body:blob }); const data = await response.json(); if (!response.ok) throw new Error(data.error); get('command-text').value = data.text; busy = false; await sendCommand(data.text,true); } catch(e) { state(e.message); } finally { busy = false; chunks = []; } }; recorder.start(); permissionPending = false; get('record').disabled = false; recordState(true); meter.start(stream).catch(() => meter.stop()); get('stop-record').hidden = false; get('cancel-record').hidden = false; const started = Date.now(); state('Запись: 0 с'); tick = setInterval(() => state(`Запись: ${Math.floor((Date.now()-started)/1000)} с`),1000); timer = setTimeout(() => recorder.state === 'recording' && recorder.stop(),maxSeconds*1000); } catch(e) { release(); state(e.name === 'NotAllowedError' ? 'Микрофон запрещён. Разрешите доступ в настройках браузера или используйте текст.' : e.message); }
  }
  get('record').onclick = record; get('stop-record').onclick = () => recorder?.state === 'recording' && recorder.stop(); get('cancel-record').onclick = () => { cancelled = true; if(recorder?.state === 'recording') recorder.stop(); release(); }; get('stop-audio').onclick = stopAudio;
  window.addEventListener('pagehide', () => { disposed = true; cancelled = true; if(recorder?.state === 'recording') recorder.stop(); release(); stopAudio(); });
})();
