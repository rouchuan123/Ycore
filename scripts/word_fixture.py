"""Small loopback OpenAI-compatible fixture for the native Word test."""
import http.server, json, threading, subprocess, os
from contextlib import contextmanager

class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.end_headers()
        self.wfile.write(b'{"data":[{"id":"YCoreFixture","contextWindow":48000,"maxTokens":4096}]}')
    def do_POST(self):
        request=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        calls=[item for item in request['messages'] if item['role']=='tool']
        self.server.count+=1
        print('Model step',len(calls),flush=True)
        assert self.server.count<=6
        if getattr(self.server,"formatting",False):
            if not calls:
                name,args='word_blocks',{'start':1}
            elif len(calls)==1:
                name,args='word_audit_format',{'groups':[{'role':'body','ids':[1]}],'page':{'width':210,'height':297,'top':30},'body':{'size':13,'line':'exact','linePt':20}}
            elif len(calls)==2:
                plan=json.loads(calls[-1]['content'])['plan']
                name,args='word_apply_format',{'plan':plan}
            else:
                receipt=json.loads(calls[-1]['content'])
                self.server.verified=receipt['textUnchanged'] and not any(receipt['remaining'].values())
                name=None
        elif getattr(self.server,"paragraphs",False):
            if not calls:
                name,args='word_selection',{}
            elif len(calls)==1:
                parts=json.loads(calls[-1]['content'])['parts']
                assert [p['text'] for p in parts]==['原始文字','保留这一段','最后一句']
                name,args='word_apply_patch',{'changes':[{'ref':p['ref'],'action':'replace','text':v}
                    for p,v in zip(parts,['修订后的文字','修改中间段','修订后的末句'])]}
            else:
                receipt=json.loads(calls[-1]['content'])
                self.server.verified=receipt['verified'] and receipt['applied']==2 and receipt['skipped']==1
                name=None
        elif getattr(self.server,"doi",False):
            if not calls:
                name,args='word_verify_doi',{'source':'document','offset':0}
            else:
                record=json.loads(calls[-1]['content'])['records'][0]
                self.server.verified=record.get('year')==2015 and record.get('title')=='Deep learning'
                name=None
        elif getattr(self.server,"audit",False):
            if not calls:
                name,args='word_blocks',{'start':1}
            elif len(calls)==1:
                ids=[r['id'] for r in json.loads(calls[0]['content'])['items']]
                name,args='word_audit_format',{'groups':[{'role':'body','ids':ids}],'body':{'east':'宋体','size':13,'before':12,'after':6,'line':'exact','linePt':20}}
            else:
                name,args=None,{}
        elif not calls:
            name,args='word_selection',{}
        elif len(calls)==1:
            original=json.loads(calls[-1]['content'])
            assert original['text']=='alpha', original.get('text','')=='alpha'
            name,args='word_edit',{'ref':original['ref'],'action':'replace','text':'bravo'}
        else:
            name=None
        self.send_response(200)
        self.send_header('Content-Type','text/event-stream')
        self.end_headers()
        def send(delta,reason=None):
            packet={'id':'mock-1','object':'chat.completion.chunk','created':1,'model':'YCoreFixture','choices':[{'index':0,'delta':delta,'finish_reason':reason}]}
            self.wfile.write(('data: '+json.dumps(packet)+'\n\n').encode())
        send({'role':'assistant'})
        if name:
            send({'tool_calls':[{'index':0,'id':'call_'+str(len(calls)),'type':'function','function':{'name':name,'arguments':json.dumps(args)}}]})
            send({},'tool_calls')
        else:
            send({'content':'Fixture complete'})
            send({},'stop')
        self.wfile.write(b'data: [DONE]\n\n')

@contextmanager
def fixture(root,data):
    with http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
        server.count=0
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            subprocess.run(['node',str(root/'scripts/word-test-config.mjs'),str(server.server_port)],env=dict(os.environ,YCORE_TEST_DATA=str(data),NO_PROXY='127.0.0.1'),check=True)
            yield server
        finally:server.shutdown()
