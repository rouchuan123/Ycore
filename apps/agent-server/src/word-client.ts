import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {existsSync} from 'node:fs';
import {join} from 'node:path';

export class WordClient {
  private client?:Client;
  private transport?:StdioClientTransport;
  private pending?:Promise<Client>;
  private toolCatalog?:ReturnType<Client['listTools']>;
  private closing=false;
  constructor(readonly root:string){}
  async connect():Promise<Client>{
    if(this.closing)throw new Error('Word MCP 正在关闭');
    if(this.client)return this.client;
    if(this.pending)return this.pending;
    this.pending=(async()=>{
      const local=join(this.root,'.venv','Scripts','python.exe');
      const command=process.env.YCORE_PYTHON||(existsSync(local)?local:'python');
      const env=Object.fromEntries(Object.entries(process.env).filter((entry):entry is [string,string]=>entry[1]!==undefined));
      const transport=new StdioClientTransport({command,args:['-m','ycore_word_mcp'],stderr:'pipe',env:{...env,YCORE_WORKBENCH:'1',YCORE_CONTEXT_DATA_DIR:process.env.YCORE_DATA_DIR??join(this.root,'.ycore-web')}});
      const client=new Client({name:'ycore-workbench',version:'0.2.0'});
      transport.stderr?.on('data',()=>{}); // Do not copy document-bearing errors into HTTP logs.
      client.onclose=()=>{if(this.client===client){this.client=undefined;this.transport=undefined;this.toolCatalog=undefined}};
      try{await client.connect(transport);this.transport=transport;this.client=client;return client}
      catch(e){await transport.close().catch(()=>{});throw e}
    })().finally(()=>{this.pending=undefined});
    return this.pending;
  }
  async tools(){
    const client=await this.connect();
    this.toolCatalog??=client.listTools().catch(error=>{this.toolCatalog=undefined;throw error});
    return (await this.toolCatalog).tools;
  }
  async call(name:string,args:Record<string,unknown>={},signal?:AbortSignal){
    const contextTool=['word_open_working_copy','word_finish_working_copy','word_read_format_map','word_audit_format','word_inspect_format_plan','word_apply_format_plan','word_read_structure','word_search_content','word_read_section','word_prepare_format_batch','word_inspect_format_batch','word_apply_format_batch'].includes(name);
    return (await this.connect()).callTool({name,arguments:args},undefined,{signal,timeout:contextTool?135000:45000});
  }
  async data(name:string,args:Record<string,unknown>={}){const result=await this.call(name,args);if(result.isError){const text=(result.content as any[]).filter(x=>x.type==='text').map(x=>x.text).join('\n');let message=text;try{message=JSON.parse(text).error.message}catch{}throw new Error(message)}if(result.structuredContent)return result.structuredContent;const text=(result.content as any[]).find(x=>x.type==='text')?.text;return text?JSON.parse(text):{}}
  async close(){this.closing=true;try{await this.pending?.catch(()=>{});await this.client?.close()}finally{this.client=undefined;this.transport=undefined;this.toolCatalog=undefined;this.closing=false}}
}
