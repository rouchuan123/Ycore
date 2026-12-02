import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyEditMode} from '../src/edit-mode.js';
test('user mode overrides model tracking choice and blocks unsupported untracked writes',()=>{
 const args={track_changes:false};applyEditMode('review','word_set_format',{track_changes:{}},args,false);assert.equal(args.track_changes,true);
 applyEditMode('direct','word_set_format',{track_changes:{}},args,false);assert.equal(args.track_changes,false);
 assert.throws(()=>applyEditMode('review','word_merge_table_cells',{}, {},false));
 assert.throws(()=>applyEditMode('review','word_review_revisions',{}, {},false));
 applyEditMode('direct','word_merge_table_cells',{}, {},false);
});
