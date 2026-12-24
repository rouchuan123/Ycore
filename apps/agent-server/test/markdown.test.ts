import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Markdown} from '../../word-panel/src/Markdown.tsx';

test('assistant tables and headings render without executing model HTML',()=>{
  const html=renderToStaticMarkup(createElement(Markdown,{text:'# 结果\n\n| 方法 | 误差 |\n| --- | --- |\n| 甲 | 5% |\n\n<script>alert(1)</script>\n\n[bad](javascript:alert)\n\n![remote](https://example.com/tracking.png)'}));
  assert.match(html,/<h1>结果<\/h1>/);
  assert.match(html,/<table>/);
  assert.match(html,/<td>5%<\/td>/);
  assert.doesNotMatch(html,/<script|<img|href="javascript:/i);
  assert.match(html,/&lt;script&gt;/);
});
