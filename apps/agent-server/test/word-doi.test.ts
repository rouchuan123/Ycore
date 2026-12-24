import {test} from 'node:test';
import assert from 'node:assert/strict';
import {crossrefClient,identifiers} from '../src/word-doi.js';

const signal=new AbortController().signal;
const doi='10.1038/nature14539';
test('extracts unique identifiers and rejects paths and links as queries',()=>{
  assert.deepEqual(identifiers('(https://doi.org/10.1038/NATURE14539). [7] doi:10.1038/nature14539; 10.1000/abc(2020) 10.1234/a/../b'),[doi,'10.1000/abc(2020)']);
});
test('fixed destination, no redirects, field allowlist and memory cache',async()=>{
  let calls=0;
  const lookup=crossrefClient(async(url,options)=>{
    calls++;
    assert.equal(url,'https://api.crossref.org/works/10.1038%2Fnature14539');
    assert.equal(options?.redirect,'error');
    return Response.json({message:{DOI:doi,title:['<i>Test</i>'],abstract:'not needed',author:[{family:'A'}]}});
  },0);
  await assert.rejects(lookup('https://example.org',signal));
  const result=await lookup(doi,signal);
  assert.equal(result.title,'Test');
  assert.ok(!('abstract' in result));
  assert.deepEqual(await lookup(doi,signal),result);
  assert.equal(calls,1);
});
test('mismatched results, missing metadata and throttling are not successes',async()=>{
  const bad=crossrefClient(async()=>Response.json({message:{DOI:'10.1000/other',title:['wrong']}}),0);
  assert.match((await bad(doi,signal)).status,/不一致/);
  const missing=crossrefClient(async()=>new Response('',{status:404}),0);
  assert.match((await missing(doi,signal)).status,/未找到/);
  let requests=0;
  const rate=crossrefClient(async()=>{requests++;return new Response('',{status:429})},0);
  assert.match((await rate(doi,signal)).status,/429/);
  assert.match((await rate(doi,signal)).status,/限流/);
  await assert.rejects(rate(doi,AbortSignal.abort()));
  assert.equal(requests,1);
});
