function integer(name, fallback, max) {
 const value=Number(process.env[name] || fallback);
 if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('Invalid configuration: '+name);
 return value;
}
export const limits=Object.freeze({
 text:integer('AI_TEXT_MAX_CHARS',1000,10000), audio:integer('AI_AUDIO_MAX_BYTES',10485760,25000000), seconds:integer('AI_VOICE_MAX_SECONDS',30,120), minute:integer('AI_REQUESTS_PER_MINUTE',5,100), day:integer('AI_REQUESTS_PER_DAY',30,10000), globalMinute:integer('AI_GLOBAL_REQUESTS_PER_MINUTE',60,1000), globalDay:integer('AI_GLOBAL_REQUESTS_PER_DAY',300,100000), speechDay:integer('AI_SPEECH_REQUESTS_PER_DAY',30,1000), tasks:integer('AI_MAX_TASKS_PER_COMMAND',10,10), confirmation:integer('AI_CONFIRMATION_TTL_SECONDS',300,3600)
});
