from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
import argparse, json, mimetypes, re, os, sys
from urllib.parse import urlsplit,parse_qs,unquote
sys.path.insert(0,str(Path(__file__).resolve().parent))
import review_store as store
import loudness
import media_tools

ROOT=Path(__file__).resolve().parent
WEB=ROOT/'web'
DATA=ROOT/'data'
PORT=8879
LOCAL_HOSTS=('127.0.0.1','localhost')
PAGE_FILE_TYPES=('.html','.css','.js','.json','.mp4')

def page_files():
    """The files that make up the page, by address: everything in web/ of a known type. A request is only looked up
    here, never turned into a path, so no address reaches a file outside web/."""
    found={path.relative_to(WEB):path for path in WEB.rglob('*') if path.suffix in PAGE_FILE_TYPES}
    return {'/'+name.as_posix():path for name,path in found.items() if not any(part.startswith('.') for part in name.parts)}

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args): pass
    def parse_request(self):
        """Every request must name this computer and port in its Host header. A website can point its own name at
        127.0.0.1 (DNS rebinding); the browser then sends that name, and the request is refused before any route."""
        if not super().parse_request():return False
        if (self.headers.get('Host') or '').lower() not in [f'{host}:{PORT}' for host in LOCAL_HOSTS]:
            self.send_error(403,'Unknown host');return False
        return True
    def send_json(self, data, status=200, extra=None):
        payload=json.dumps(data,ensure_ascii=False).encode('utf-8')
        self.send_response(status);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Content-Length',str(len(payload)));self.send_header('Cache-Control','no-store')
        for name,value in (extra or {}).items():self.send_header(name,value)
        self.end_headers();self.wfile.write(payload)
    def own_origin(self):return self.headers.get('Origin') in [f'http://127.0.0.1:{PORT}',f'http://localhost:{PORT}']
    def do_GET(self):
        route=self.path.split('?',1)[0]
        if route=='/api/videos':
            entries=store.videos(DATA)
            listed_ids={video['id'] for video in entries}
            return self.send_json([
                {**{k:v for k,v in video.items() if k!='path'},
                 'fileVersion':store.file_version(store.available_file(video)),
                 'wordsVersion':store.words_version(DATA,video['id'],listed_ids=listed_ids)}
                for video in entries])
        if route=='/api/comments':return self.send_json({'comments':store.comments(DATA)})
        if route=='/api/local':return self.send_json({'local':True})
        if route=='/api/agent':return self.send_json({'connected':store.agent_connected(DATA)})
        if route=='/api/library/search':return self.send_json(store.search_library(DATA,parse_qs(urlsplit(self.path).query).get('q',[''])[0]))
        if route=='/api/library/removed':return self.send_json([{k:v for k,v in item.items() if k!='path'} for item in store.newest_videos(store.read(DATA/'library-archive.json',[]))])
        if route.startswith('/api/transcript/'):
            try:return self.send_json(store.page_transcript(DATA,route[len('/api/transcript/'):]))
            except ValueError as error:return self.send_json({'error':str(error)},404)
        if route.startswith('/api/loudness/'):return self.send_loudness(route[len('/api/loudness/'):])
        if route=='/api/view-request':return self.send_json(store.read(DATA/'view-request.json',{}))
        if route.startswith('/media/'):
            key=route[7:];item=next((x for x in store.videos(DATA) if x['id']==key),None)
            if not item:return self.send_error(404)
            path=Path(store.available_file(item))
        else:path=page_files().get('/index.html' if route=='/' else route)
        if not path or not path.is_file():return self.send_error(404)
        size=path.stat().st_size;start=0;end=size-1;status=200
        requested=self.headers.get('Range')
        if requested:
            match=re.fullmatch(r'bytes=(\d*)-(\d*)',requested)
            if not match:return self.send_error(416)
            lo,hi=match.groups()
            if lo:start=int(lo);end=min(int(hi),size-1) if hi else size-1
            elif hi:start=max(0,size-int(hi))
            if start> end or start>=size:return self.send_error(416)
            status=206
        self.send_response(status);self.send_header('Content-Type',{'.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8'}.get(path.suffix) or mimetypes.guess_type(str(path))[0] or 'application/octet-stream');self.send_header('Content-Length',str(end-start+1));self.send_header('Accept-Ranges','bytes');self.send_header('Cache-Control','no-cache')
        if status==206:self.send_header('Content-Range',f'bytes {start}-{end}/{size}')
        self.end_headers()
        try:
            with path.open('rb') as f:
                f.seek(start);remaining=end-start+1
                while remaining:
                    chunk=f.read(min(1024*1024,remaining))
                    if not chunk:break
                    self.wfile.write(chunk);remaining-=len(chunk)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):pass
    def send_loudness(self,key):
        """The video's loudness every 5 ms, one byte each (loudness.py), measured once per file version."""
        item=next((x for x in store.videos(DATA) if x['id']==unquote(key)),None)
        version=store.file_version(store.available_file(item)) if item else None
        if version is None:return self.send_json({'error':'Unknown video'},404)
        try:payload=loudness.cached(DATA,item['path'],version)
        except media_tools.MediaToolError as error:return self.send_json({'error':str(error)},503)
        except loudness.NoSound as error:return self.send_json({'error':f'No sound to measure: {error}'},422)
        self.send_response(200);self.send_header('Content-Type','application/octet-stream');self.send_header('Content-Length',str(len(payload)));self.send_header('Cache-Control','no-store')
        self.end_headers()
        try:self.wfile.write(payload)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):pass
    def do_POST(self):
        if self.path not in ['/api/comments','/api/view','/api/library'] and not self.path.startswith('/api/transcript/'):return self.send_error(404)
        if not self.own_origin():return self.send_error(403)
        if self.headers.get('Content-Type','').split(';')[0]!='application/json':return self.send_error(415)
        try:
            size=int(self.headers.get('Content-Length','0'))
            limit=8*1024*1024 if self.path.startswith('/api/transcript/') or self.path=='/api/comments' else 65536
            if size<=0 or size>limit:raise ValueError('Invalid request size')
            cmd=json.loads(self.rfile.read(size))
            # Every request below reads fields from the body, so null or a list gets a plain 400, not a dropped connection.
            if not isinstance(cmd,dict):raise ValueError('The request must be a JSON object')
            if self.path=='/api/library':
                if cmd.get('action')=='remove':store.archive_video(DATA,cmd['videoId'])
                elif cmd.get('action')=='restore':store.restore_video(DATA,cmd['videoId'])
                elif cmd.get('action')=='add':
                    item=store.add_local_video(DATA,cmd.get('path',''),cmd.get('title',''))
                    return self.send_json({key:value for key,value in item.items() if key!='path'})
                else:raise ValueError('Unknown library action')
                return self.send_json({'ok':True})
            if self.path.startswith('/api/transcript/'):
                return self.send_json(store.save_transcript(DATA,self.path[len('/api/transcript/'):],cmd,edits_only=cmd.get('editsOnly') is True))
            if self.path=='/api/view':store.set_view(DATA,cmd);return self.send_json({'ok':True})
            # The browser always speaks as the reviewer; only the MCP server writes as the AI.
            if cmd.get('action') in ['add','update','reply']:cmd['author']=store.RULES['pageAuthor']
            data,_=store.apply(DATA,cmd)
            self.send_json({'comments':data['comments']})
        except store.TextChanged as e:self.send_json({'error':str(e),'now':e.now},409)
        except (ValueError,KeyError,TypeError,json.JSONDecodeError) as e:self.send_json({'error':str(e)},400)
        except OSError as e:self.send_json({'error':f'The change could not be saved: {e}'},500)

def create_server(port=8879, data_dir=None):
    global DATA, PORT
    DATA=store.data_dir(data_dir)
    httpd=ThreadingHTTPServer(('127.0.0.1',port),Handler)
    PORT=httpd.server_port
    return httpd

if __name__=='__main__':
    parser=argparse.ArgumentParser(description='Local video review server')
    parser.add_argument('--port',type=int,default=int(os.environ.get('VIDEO_REVIEW_PORT','8879')))
    parser.add_argument('--data-dir',default=None)
    args=parser.parse_args()
    httpd=create_server(args.port,args.data_dir)
    print(f'Video Review: http://127.0.0.1:{PORT}',flush=True)
    try:httpd.serve_forever()
    except KeyboardInterrupt:pass
    finally:httpd.server_close()
