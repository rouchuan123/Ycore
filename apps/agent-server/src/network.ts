import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fetch,ProxyAgent,EnvHttpProxyAgent,setGlobalDispatcher} from 'undici';
import {resolveHttpProxyUrlForTarget} from '@earendil-works/pi-ai/utils/node-http-proxy';

let initialized:Promise<void>|undefined;
const proxies=new Map<string,ProxyAgent>();
/** Match the Windows desktop's explicit HTTP proxy, unless the process overrides it. */
export function initializeNetwork(){
  return initialized??=(async()=>{
    await loadSystemProxy();
    if(['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy'].some(k=>process.env[k])){
      setGlobalDispatcher(new EnvHttpProxyAgent({
        httpProxy:process.env.http_proxy??process.env.HTTP_PROXY??process.env.all_proxy??process.env.ALL_PROXY,
        httpsProxy:process.env.https_proxy??process.env.HTTPS_PROXY??process.env.all_proxy??process.env.ALL_PROXY,
        noProxy:process.env.no_proxy??process.env.NO_PROXY??'localhost,127.0.0.1,::1',
      }));
    }
  })();
}
async function loadSystemProxy(){
    if(process.platform!=='win32'||['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy'].some(k=>process.env[k]))return;
    try{
      const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$p=Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'; if($p.ProxyEnable -eq 1){[Console]::Out.Write($p.ProxyServer)}"],{windowsHide:true,timeout:5000});
      const raw=stdout.trim();if(!raw)return;
      const entries=Object.fromEntries(raw.split(';').filter(x=>x.includes('=')).map(x=>x.split('=',2)));
      for(const protocol of ['http','https']){
        const value=raw.includes('=')?entries[protocol]:raw;if(!value)continue;
        const url=new URL(value.includes('://')?value:'http://'+value);
        if(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password)process.env[protocol.toUpperCase()+'_PROXY']=url.href;
      }
      process.env.NO_PROXY=process.env.NO_PROXY??process.env.no_proxy??'localhost,127.0.0.1,::1';
    }catch{/* No explicit system proxy: retain direct networking. */}
}
export async function fetchModels(url:URL,headers:Record<string,string>,signal:AbortSignal){
  await initializeNetwork();
  const proxy=resolveHttpProxyUrlForTarget(url);
  let dispatcher:ProxyAgent|undefined;
  if(proxy){
    dispatcher=proxies.get(proxy.href);
    if(!dispatcher){dispatcher=new ProxyAgent(proxy.href);proxies.set(proxy.href,dispatcher)}
  }
  return fetch(url,{headers,signal,redirect:'error',dispatcher});
}
