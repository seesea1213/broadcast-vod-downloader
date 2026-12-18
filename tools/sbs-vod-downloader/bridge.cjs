const http=require('node:http');
const {randomBytes,randomUUID}=require('node:crypto');
const ALLOWED=new Set(['apis.sbs.co.kr','static.apis.sbs.co.kr']);
function allowedAPI(value) {
  try {const u=new URL(value);return u.protocol==='https:' && ALLOWED.has(u.hostname) && /^\/(?:play-api|program-api)\//.test(u.pathname);}catch{return false;}
}
function sbsPage(value) {try {const u=new URL(value);return u.protocol==='https:' && /(^|\.)sbs\.co\.kr$/.test(u.hostname);}catch{return false;}}
class OperaBridge {
  constructor(onPage=()=>{}) {this.key=randomBytes(24).toString('hex');this.pending=new Map();this.onPage=onPage;this.lastSeen=0;this.page='';}
  async start() {
    this.server=http.createServer((req,res)=>this.route(req,res).catch(e=>{if(!res.headersSent)res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.message}));}));
    await new Promise((resolve,reject)=>{this.server.once('error',reject);this.server.listen(0,'127.0.0.1',resolve);});
    this.port=this.server.address().port;
  }
  connectionURL(target) {return `http://127.0.0.1:${this.port}/connect#key=${this.key}&target=${encodeURIComponent(target)}`;}
  get connected() {return Date.now()-this.lastSeen<10000;}
  async route(req,res) {
    const route=new URL(req.url,'http://127.0.0.1').pathname;
    if(route==='/connect' && req.method==='GET') {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
      res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><title>SBS 다운로더 Opera 연결</title><body style="font-family:Malgun Gothic;padding:40px"><h2>SBS 다운로더에 연결하는 중입니다.</h2><p id="sbs-connect-status">처음이라면 Opera의 확장 기능 페이지(opera://extensions)에서 개발자 모드를 켜고, ZIP의 opera-extension 폴더를 「압축 해제된 확장 기능 로드」로 추가해주세요. 설치 후 프로그램에서 Opera 열기를 다시 누르면 연결됩니다.</p></body></html>');return;
    }
    const origin=req.headers.origin;
    if(origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) {res.writeHead(403);res.end();return;}
    if(origin)res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Access-Control-Allow-Headers','Content-Type, X-SBS-Key');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
    if(req.headers['x-sbs-key']!==this.key){res.writeHead(403);res.end();return;}
    res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');
    const body=async()=>{let data='';for await(const chunk of req){data+=chunk;if(data.length>16*1024*1024)throw Error('응답이 너무 큽니다.');}return JSON.parse(data || '{}');};
    if(route==='/next' && req.method==='POST') {
      const data=await body();
      if(!sbsPage(data.page)){res.end(JSON.stringify({task:null}));return;}
      this.lastSeen=Date.now();this.page=data.page;this.canSelectPage=data.manualSelection===true;this.onPage(data.page);
      const entry=[...this.pending.values()].find(x=>!x.dispatched);
      if(entry)entry.dispatched=true;
      res.end(JSON.stringify({task:entry ? {id:entry.id,url:entry.url,format:entry.format||'json'} : null}));return;
    }
    if(route==='/result' && req.method==='POST') {
      const data=await body(),entry=this.pending.get(data.id);
      if(entry){this.pending.delete(data.id);clearTimeout(entry.timer);entry.cleanup?.();data.error?entry.reject(Error(data.error)):entry.resolve(data.data);}
      res.end(JSON.stringify({ok:true}));return;
    }
    res.writeHead(404);res.end('{}');
  }
  requestJSON(url,signal) {
    if(!allowedAPI(url))return Promise.reject(Error('지원하는 SBS 공식 API 주소가 아닙니다.'));
    if(!this.connected)return Promise.reject(Error('Opera 연결이 없습니다. Opera 열기를 누르고, 확장 기능이 설치된 SBS 페이지를 열어주세요.'));
    return new Promise((resolve,reject)=>{
      const id=randomUUID(),entry={id,url,resolve,reject,dispatched:false};
      const cancel=()=>{this.pending.delete(id);clearTimeout(entry.timer);entry.cleanup?.();reject(Error('작업이 중단됐습니다.'));};
      entry.timer=setTimeout(()=>{this.pending.delete(id);entry.cleanup?.();reject(Error('Opera 응답 대기 시간 초과. SBS 탭을 열고 VPN 연결 및 확장 기능을 확인해주세요.'));},45000);
      if(signal){entry.cleanup=()=>signal.removeEventListener('abort',cancel);signal.addEventListener('abort',cancel,{once:true});if(signal.aborted){cancel();return;}}
      this.pending.set(id,entry);
    });
  }
  requestPage(signal){
    if(!this.connected||!this.canSelectPage)return Promise.reject(Error('SBS 연동 확장 0.2.2를 설치·새로고침하고 Opera의 SBS 페이지도 새로고침해주세요.'));
    return new Promise((resolve,reject)=>{
      const id=randomUUID(),entry={id,format:'page',resolve,reject,dispatched:false};
      const cancel=()=>{this.pending.delete(id);clearTimeout(entry.timer);entry.cleanup?.();reject(Error('목록 불러오기를 중단했습니다.'));};
      entry.timer=setTimeout(()=>{this.pending.delete(id);entry.cleanup?.();reject(Error('Opera 현재 탭 확인 시간 초과'));},15000);
      if(signal){entry.cleanup=()=>signal.removeEventListener('abort',cancel);signal.addEventListener('abort',cancel,{once:true});if(signal.aborted){cancel();return;}}
      this.pending.set(id,entry);
    });
  }
  close() {for(const e of this.pending.values()){clearTimeout(e.timer);e.cleanup?.();e.reject(Error('프로그램 종료'));}this.pending.clear();this.server?.close();}
}
module.exports={OperaBridge,allowedAPI,sbsPage};
