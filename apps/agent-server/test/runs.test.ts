import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Run} from '../src/runs.ts';

test('stopping declines outstanding approval and prevents later approval',async()=>{
  const run=new Run('session');
  const approval=run.approve('word_replace_text',{text:'new'});
  const id=run.events[0].data.id as string;
  run.stop();
  assert.equal(await approval,false);
  assert.equal(run.decide(id,true),false);
  assert.equal(await run.approve('word_delete_range',{}),false);
  assert.equal(run.terminal,false,'stop request must not claim COM work already ended');
  run.finish('run.stopped');assert.equal(run.terminal,true);
});

test('reconnecting replays only events after cursor, including terminal event',()=>{
  const run=new Run('session');run.emit('run.started');run.emit('assistant.delta',{text:'hello'});
  const seen:number[]=[];const unsubscribe=run.subscribe(1,e=>seen.push(e.id));
  run.emit('assistant.delta',{text:' world'});unsubscribe();run.finish('run.completed');
  assert.deepEqual(seen,[2,3]);
  const replay:number[]=[];run.subscribe(3,e=>replay.push(e.id));
  assert.deepEqual(replay,[4,5]);
  assert.equal(run.events[3].type,'context.metrics');
  assert.equal(run.events[4].type,'run.completed');
  run.finish('run.failed');assert.equal(run.events.length,5);
});
