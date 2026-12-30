import { buildApp } from './app.js';
import { existsSync } from 'node:fs';

// Development only: discover the already-installed, loopback-only Ollama model.
// Explicit provider settings (including "none") and production remain unchanged.
if(process.env.NODE_ENV!=='production'&&process.env.ASSISTANT_PROVIDER===undefined){
  try{
    const response=await fetch('http://127.0.0.1:11434/api/show',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({model:'qwen3:4b-instruct'}),signal:AbortSignal.timeout(2500),redirect:'error'
    });
    const info=response.ok?await response.json() as Record<string,unknown>:null;
    if(info?.model_info&&info.details&&!info.remote_model&&!info.remote_host){
      process.env.ASSISTANT_PROVIDER='local';
      process.env.ASSISTANT_RUNTIME='ollama';
      process.env.ASSISTANT_ENDPOINT='http://127.0.0.1:11434/v1/chat/completions';
      process.env.ASSISTANT_MODEL='qwen3:4b-instruct';
      console.info('Converge Assistant: local Qwen ready for development.');
    }
  }catch{console.info('Converge Assistant: local model not reachable; document extraction remains available.');}
}
const {app,config}=await buildApp();
await app.listen({host:config.host,port:config.port});
let closing=false;
const localStop=process.env.CONVERGE_LOCAL_STOP;
const stopTimer=localStop&&!config.production?setInterval(()=>{if(existsSync(localStop))void shutdown();},1000):undefined;
stopTimer?.unref();
async function shutdown() {
  if (closing) return;
  closing=true;
  if(stopTimer)clearInterval(stopTimer);
  await app.close();
}
process.on('SIGINT',()=>{void shutdown();});
process.on('SIGTERM',()=>{void shutdown();});
