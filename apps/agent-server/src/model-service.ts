import {Type, type Static, type TSchema} from '@sinclair/typebox';
import {Value} from '@sinclair/typebox/value';
import type {ModelConfiguration} from './model-config.js';
import type {Store} from './store.js';

const text=(maxLength:number)=>Type.String({minLength:1,maxLength});
const provider=text(100);
const id=text(100);
const model=text(200);
const strict={additionalProperties:false};
const connection=Type.Object({
  provider, model:Type.Optional(Type.String({maxLength:200})),
  apiKey:Type.Optional(text(8192)), baseUrl:Type.Optional(text(2000)),
  mode:Type.Optional(Type.Union([Type.Literal('catalog'),Type.Literal('custom')])),
  api:Type.Optional(Type.Union([Type.Literal('openai-completions'),Type.Literal('openai-responses'),Type.Literal('anthropic-messages')])),
  contextWindow:Type.Optional(Type.Integer({minimum:1024,maximum:10000000})),
  maxTokens:Type.Optional(Type.Integer({minimum:1,maximum:1000000}))
},strict);

function validate<T extends TSchema>(schema:T,input:unknown):Static<T>{
  if(!Value.Check(schema,input))throw Error('模型配置参数无效');
  return input;
}

// Local commands only. The host owns the transport and the active document.
export class ModelService {
  private updating=false;
  constructor(private store:Store,private models:ModelConfiguration){}
  get busy(){return this.updating||this.models.busy}

  async execute(action:string,body:unknown,active=false){
    const m=this.models;
    if(action==='catalog')return m.catalog();
    if(action==='loginState')return m.loginState(validate(Type.Object({id:Type.Optional(id)},strict),body??{}).id);
    if(active)throw Error('请等待当前任务完成再配置模型');
    if(action==='answer'){
      const input=validate(Type.Object({id,promptId:text(80),value:text(16384)},strict),body);
      return m.answerLogin(input.id,input.promptId,input.value);
    }
    if(action==='cancel')return m.cancelLogin(validate(Type.Object({id},strict),body).id);
    if(this.busy)throw Error('请等待登录或设置更新结束');
    this.updating=true;
    try{
      switch(action){
        case 'login':{
          const input=validate(Type.Object({provider:Type.Literal('openai-codex'),type:Type.Literal('oauth')},strict),body);
          return await m.startLogin(input.provider,input.type);
        }
        case 'select':{
          const input=validate(Type.Object({provider,model},strict),body);
          await this.store.write('settings.json',await m.select(input.provider,input.model));
          return {ok:true};
        }
        case 'remove':
        case 'refresh':
        case 'logout':{
          const input=validate(Type.Object({provider},strict),body);
          if(action==='refresh')return await m.refresh(input.provider);
          if(action==='remove')await m.deleteConnection(input.provider);
          else await m.logout(input.provider);
          return {ok:true};
        }
        case 'discover':
        case 'test':
        case 'save':{
          const {apiKey,contextWindow,maxTokens,...draft}=validate(connection,body);
          const settings={...draft,model:draft.model??''};
          if(action==='discover'&&draft.baseUrl)return await m.discover(settings,apiKey);
          if(action==='test'&&draft.mode)return await m.testConnection(settings,apiKey);
          if(action!=='save'||!settings.model)throw Error('请检查模型配置');
          if(settings.mode==='catalog'){delete settings.baseUrl;delete settings.api}
          await m.configure(settings,apiKey);
          await this.store.write('settings.json',settings);
          return {ok:true};
        }
        default:throw Error('不支持的模型操作');
      }
    }finally{this.updating=false}
  }
}
