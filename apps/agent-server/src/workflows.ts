import {readFile} from 'node:fs/promises';

/** Product instructions are resources; no legacy runtime or model dependencies. */
export async function documentWorkflow():Promise<string>{
  return readFile(new URL('../../../workflows/document-workbench.md',import.meta.url),'utf8');
}
