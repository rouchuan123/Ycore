import type {ChatMessage} from './store.js';

export function cleanSessionTitle(text:string):string{
  const line=text.trim().split(/\r?\n/).find(line=>line.trim())??'';
  return Array.from(line.replace(/^\s*(?:标题|title)\s*[:：]\s*/i,'')
    .replace(/^[\s#*`"'“”「」《》]+|[\s*`"'“”「」《》。.!！]+$/g,'').replace(/\s+/g,' ').trim()).slice(0,15).join('');
}

export function titleContext(messages:ChatMessage[]):string{
  const selected=messages.length>7?[messages[0],...messages.slice(-6)]:messages;
  return JSON.stringify(selected.map(m=>({role:m.role,content:Array.from(m.content).slice(0,1500).join('')})));
}
