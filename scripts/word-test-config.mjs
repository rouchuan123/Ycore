import {Store} from '../apps/agent-server/dist/store.js';
import {ModelConfiguration} from '../apps/agent-server/dist/model-config.js';
const store=new Store(process.env.YCORE_TEST_DATA);
await store.init();
const provider=new ModelConfiguration(store);
const settings={mode:'custom',provider:'local-smoke',api:'openai-completions',model:'YCoreFixture',baseUrl:'http://127.0.0.1:'+Number(process.argv[2])+'/v1'};
try{
  await provider.configure(settings,'synthetic-fixture');
  await store.write('settings.json',settings);
}finally{await provider.close()}
