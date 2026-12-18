const http=require('node:http');
const {randomBytes,randomUUID}=require('node:crypto');
const {allowedMediaURL}=require('./media-relay.cjs');
function allowedAPI(value){try{const u=new URL(value);return u.protocol==='https:'&&((u.hostname==='playvod.imbc.com'&&/^\/(?:api\/ContentList_Templete|templete\/(?:VodList|VodView)|NowFree\/(?:FreePlay|)|Vod\/VodPlay)\/?$/i.test(u.pathname))||(u.hostname==='mediaapi.imbc.com'&&/^\/Player\/(?:Free)?(?:PlayerUtil|PlayURLUtil)$/.test(u.pathname))||(u.hostname==='program.imbc.com'&&u.pathname!=='/')||(u.hostname==='m.imbc.com'&&/^\/(?:program|vod)\//i.test(u.pathname)));}catch{return false;}}
function mbcPage(value){try{const u=new URL(value);return u.protocol==='https:' && ['playvod.imbc.com','program.imbc.com','www.imbc.com','m.imbc.com'].includes(u.hostname);}catch{return false;}}
class OperaBridge {
  constructor(onPage=()=>{}) {this.key=randomBytes(24).toString('hex');this.pending=new Map();this.onPage=onPage;this.lastSeen=0;this.page='';this.mediaRelay=false;}
  async start() {
    this.server=http.createServer((req,res)=>this.route(req,res).catch(e=>{if(!res.headersSent)res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.message}));}));
    await new Promise((resolve,reject)=>{this.server.once('error',reject);this.server.listen(0,'127.0.0.1',resolve);});
    this.port=this.server.address().port;
  }
  connectionURL(target) {return `http://127.0.0.1:${this.port}/mbc-connect#key=${this.key}&target=${encodeURIComponent(target)}`;}
  get connected() {return Date.now()-this.lastSeen<10000;}
  async route(req,res) {
    const route=new URL(req.url,'http://127.0.0.1').pathname;
    if(['/mbc-connect','/mbc-official-connect'].includes(route) && req.method==='GET') {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
      res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><title>MBC 다운로더 Opera 연결</title><body style="font-family:Malgun Gothic;padding:40px"><h2>MBC 다운로더에 연결하는 중입니다.</h2><p id="mbc-connect-status">처음이라면 Opera의 확장 기능 페이지(opera://extensions)에서 개발자 모드를 켜고, ZIP의 opera-extension 폴더를 「압축 해제된 확장 기능 로드」로 추가해주세요. 설치 후 프로그램에서 Opera 열기를 다시 누르면 연결됩니다.</p></body></html>');return;
    }
    const origin=req.headers.origin;
    if(origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) {res.writeHead(403);res.end();return;}
    if(origin)res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Access-Control-Allow-Headers','Content-Type, X-MBC-Key');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
    if(req.headers['x-mbc-key']!==this.key){res.writeHead(403);res.end();return;}
    res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');
    const body=async()=>{let data='';for await(const chunk of req){data+=chunk;if(data.length>16*1024*1024)throw Error('응답이 너무 큽니다.');}return JSON.parse(data || '{}');};
    if(route==='/next' && req.method==='POST') {
      const data=await body();
      if(!mbcPage(data.page)){res.end(JSON.stringify({task:null}));return;}
      this.lastSeen=Date.now();this.page=data.page;this.mediaRelay=data.mediaRelay===true;this.extensionVersion=/^\d+\.\d+\.\d+$/.test(data.extensionVersion||'')?data.extensionVersion:'';this.onPage(data.page);
      this.qualitySelection=data.qualitySelection===true&&data.official===true;
      const limit=data.limit===0?0:Math.min(16,Math.max(1,Number(data.limit)||1));
      const entries=[...this.pending.values()].filter(x=>!x.dispatched&&(this.qualitySelection||!x.headers?.qualityMode||x.headers.qualityMode==='auto')).sort((a,b)=>(a.format==='binary')-(b.format==='binary')).slice(0,limit);
      for(const entry of entries)entry.dispatched=true;
      this.official=data.official===true;
      const tasks=entries.map(e=>({id:e.id,url:e.url,format:e.format,headers:e.headers}));
      res.end(JSON.stringify({task:tasks[0]||null,tasks}));return;
    }
    if(route==='/confirm-job' && req.method==='POST'){
      const {id}=await body(),entry=this.pending.get(id);
      res.end(JSON.stringify({ok:entry?.format==='official'&&entry.dispatched&&entry.headers.action==='begin'}));return;
    }
    if(route==='/result' && req.method==='POST') {
      this.lastSeen=Date.now();
      const data=await body(),entry=this.pending.get(data.id);
      if(entry){this.pending.delete(data.id);clearTimeout(entry.timer);entry.cleanup?.();data.error?entry.reject(Error(data.error)):entry.resolve(data.data);}
      res.end(JSON.stringify({ok:true}));return;
    }
    res.writeHead(404);res.end('{}');
  }
  requestJSON(url,signal) {return this.request(url,'json',signal);}
  officialTask(job,action,signal) {
    if(!this.official)throw Error('Opera 연동 확장 0.2.0을 연결하세요.');
    const qualityMode=action==='begin'?(job.qualityMode??'auto'):'auto';
    if(qualityMode!=='auto'&&!this.qualitySelection)throw Error('화질을 선택하려면 MBC Opera 확장 0.2.1을 연결하세요.');
    return this.request(job.url,'official',signal,{action,qualityMode,content:job.id,item:job.downId,since:job.since,downloadId:job.downloadId});
  }
  requestText(url,signal) {return this.request(url,'text',signal);}
  requestMedia(url,headers={},signal) {
    if(!this.mediaRelay)return Promise.reject(Error('MBC 연동 확장을 v0.1.1 이상으로 업데이트하고 Opera 확장 새로고침 및 MBC 페이지 새로고침을 해주세요.'));
    if(Object.keys(headers).some(k=>k!=='Range') || (headers.Range&&!/^bytes=\d+-\d*$/.test(headers.Range)))return Promise.reject(Error('잘못된 영상 범위 요청입니다.'));
    return this.request(url,'binary',signal,headers);
  }
  request(url,format,signal,headers) {
    if(!(format==='binary'?allowedMediaURL(url):allowedAPI(url)))return Promise.reject(Error('지원하는 MBC 공식 API 또는 영상 주소가 아닙니다.'));
    if(!this.connected)return Promise.reject(Error('Opera 연결이 없습니다. Opera 열기를 누르고, 확장 기능이 설치된 MBC 페이지를 열어주세요.'));
    return new Promise((resolve,reject)=>{
      const id=randomUUID(),entry={id,url,format,headers,resolve,reject,dispatched:false};
      const cancel=()=>{this.pending.delete(id);clearTimeout(entry.timer);entry.cleanup?.();reject(Error('작업이 중단됐습니다.'));};
      entry.timer=setTimeout(()=>{this.pending.delete(id);entry.cleanup?.();reject(Error('Opera 응답 대기 시간 초과. MBC 탭을 열고 VPN 연결 및 확장 기능을 확인해주세요.'));},format==='binary'?90000:45000);
      if(signal){entry.cleanup=()=>signal.removeEventListener('abort',cancel);signal.addEventListener('abort',cancel,{once:true});if(signal.aborted){cancel();return;}}
      this.pending.set(id,entry);
    });
  }
  close() {for(const e of this.pending.values()){clearTimeout(e.timer);e.cleanup?.();e.reject(Error('프로그램 종료'));}this.pending.clear();this.server?.close();}
}
module.exports={OperaBridge,allowedAPI,mbcPage};
