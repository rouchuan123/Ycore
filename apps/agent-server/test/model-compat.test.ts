import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compatibleRequest} from '../src/model-compat.js';

test('Mistral compatibility is endpoint-scoped and removes replay fields without mutating history',async()=>{
  const model:any={api:'openai-completions',baseUrl:'https://api.mistral.ai/v1',provider:'deepseek',reasoning:true};
  const payload={messages:[{role:'assistant',content:'answer',reasoning_content:'private thinking',reasoning_details:[],reasoning_opaque:'signature',tool_calls:[{id:'call'}]},{role:'user',content:'next'}]};
  const snapshot=structuredClone(payload);
  const request=compatibleRequest(model,{onPayload:p=>({...p as object,extraMarker:true})});
  const clean:any=await request.options.onPayload!(payload,request.model);
  assert.equal(request.model.compat?.requiresReasoningContentOnAssistantMessages,false);
  assert.equal(request.model.compat?.thinkingFormat,'openai');
  assert.equal(clean.extraMarker,true);
  assert.equal('reasoning_content' in clean.messages[0],false);
  assert.equal('reasoning_details' in clean.messages[0],false);
  assert.deepEqual(clean.messages[0].tool_calls,[{id:'call'}]);assert.deepEqual(payload,snapshot);
  for(const baseUrl of ['https://api.deepseek.com/v1','https://api.mistral.ai.example.com/v1']){
    const other={...model,baseUrl};const options={maxTokens:32};const untouched=compatibleRequest(other,options);
    assert.equal(untouched.model,other);assert.equal(untouched.options,options);
  }
});
