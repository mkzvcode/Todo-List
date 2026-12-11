import { limits } from './config.js';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);
export async function checkAudioDuration(buffer, extension) {
  const dir = await mkdtemp(join(tmpdir(),'voice-todo-'));
  try { const file=join(dir,'recording.'+extension); await writeFile(file,buffer,{mode:0o600}); const {stdout}=await execute(process.env.FFPROBE_PATH || 'ffprobe',['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',file],{timeout:10000,maxBuffer:16384}); const duration=Number(stdout.trim()); if (!Number.isFinite(duration) || duration <= 0 || duration > limits.seconds + 1) throw new Error('INVALID_DURATION'); }
  finally { await rm(dir,{recursive:true,force:true}); }
}
