import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readEfforts} from '../src/model-config.js';
import {getSupportedThinkingLevels} from '@earendil-works/pi-ai';

test('DeepSeek official fallback applies to existing saved models and explicit provider levels win',()=>{
  for(const id of ['deepseek-flash','deepseek-v4-pro']){
    const defaults=readEfforts({id},'api.deepseek.com','openai-completions');
    assert.deepEqual(getSupportedThinkingLevels(defaults as any),['off','low','high','max']);
    assert.equal(defaults.defaultEffort,'high');
    const live=readEfforts({id,effort:{supported_levels:['low','max'],default_level:'low'}},'api.deepseek.com','openai-completions');
    assert.deepEqual(getSupportedThinkingLevels(live as any),['off','low','max']);
    assert.equal(live.defaultEffort,'low');
    assert.deepEqual(readEfforts({id},'other.example','openai-completions'),{});
  }
});
test('Custom efforts reject unknown choices and unsupported off',()=>{
  const model=readEfforts({reasoning_efforts:['invalid','high','medium']},'example.org','openai-completions');
  assert.deepEqual(getSupportedThinkingLevels(model as any),['medium','high']);
  assert.equal(readEfforts({capabilities:{reasoning:false},effort:{supported_levels:['high']}},'example.org','openai-completions').reasoning,false);
});
