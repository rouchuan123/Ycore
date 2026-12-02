import type {ModelRuntime} from '@earendil-works/pi-coding-agent';
import type {Api,Model,ModelsSimpleStreamOptions} from '@earendil-works/pi-ai';

export const MISTRAL_CHAT_COMPAT={
  supportsStore:false,supportsReasoningEffort:false,maxTokensField:'max_tokens' as const,
  requiresReasoningContentOnAssistantMessages:false,thinkingFormat:'openai' as const,
};
function isMistralChat(model:Model<Api>){
  try{return model.api==='openai-completions'&&new URL(model.baseUrl).hostname==='api.mistral.ai'}catch{return false}
}
/** Local connection names must not override the actual endpoint's wire format. */
export function compatibleRequest(model:Model<Api>,options:ModelsSimpleStreamOptions={}):{model:Model<Api>;options:ModelsSimpleStreamOptions}{
  if(!isMistralChat(model))return {model,options};
  return {
    model:{...model,compat:{...model.compat,...MISTRAL_CHAT_COMPAT}},
    options:{...options,onPayload:async(payload,requestModel)=>{
      const transformed=await options.onPayload?.(payload,requestModel)??payload;
      if(!transformed||typeof transformed!=='object'||Array.isArray(transformed))return transformed;
      // Do not mutate persisted history or the caller's payload. Old thinking signatures
      // can replay fields even when automatic empty reasoning fields are disabled.
      const cleaned={...transformed} as Record<string,unknown>;
      if(Array.isArray(cleaned.messages))cleaned.messages=cleaned.messages.map(message=>{
        if(!message||message.role!=='assistant')return message;
        const copy={...message};
        for(const field of ['reasoning_content','reasoning','reasoning_details','reasoning_opaque'])delete copy[field];
        return copy;
      });
      return cleaned;
    }},
  };
}

/** Covers Agent turns, compaction and explicit probes, including restored sessions. */
export function installModelCompatibility(runtime:ModelRuntime){
  const stream=runtime.streamSimple.bind(runtime),complete=runtime.completeSimple.bind(runtime);
  runtime.streamSimple=(model,context,options)=>{const request=compatibleRequest(model,options);return stream(request.model,context,request.options)};
  runtime.completeSimple=(model,context,options)=>{const request=compatibleRequest(model,options);return complete(request.model,context,request.options)};
  return runtime;
}
