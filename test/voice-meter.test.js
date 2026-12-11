import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
test('microphone meter follows measured signal and releases audio resources', async () => {
 let amplitude=0, next, closed=0, disconnected=0, cancelled=0;
 const values=Array.from({length:5},()=>new Map()); const bars=values.map(value=>({style:{setProperty:(k,v)=>value.set(k,v),removeProperty:k=>value.delete(k)}}));
 class AudioContext {state='running';createMediaStreamSource(){return {connect(){},disconnect(){disconnected++;}}}createAnalyser(){return {fftSize:512,getFloatTimeDomainData(samples){samples.fill(amplitude);}}}async resume(){}async close(){closed++;}}
 const context=vm.createContext({window:{AudioContext},requestAnimationFrame:callback=>{next=callback;return 1},cancelAnimationFrame:()=>cancelled++});
 vm.runInContext(readFileSync('voice-meter.js','utf8')+';globalThis.Meter=VoiceMeter;',context);
 const meter=new context.Meter(bars); await meter.start({}); const quiet=parseFloat(values[2].get('--meter-height'));
 amplitude=.1; next(); const loud=parseFloat(values[2].get('--meter-height')); assert.ok(loud>quiet);
 amplitude=0; for(let i=0;i<30;i++)next(); assert.ok(parseFloat(values[2].get('--meter-height'))<loud);
 meter.stop();assert.equal(closed,1);assert.equal(disconnected,1);assert.ok(cancelled);assert.equal(values[2].size,0);
});
