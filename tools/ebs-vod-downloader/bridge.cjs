'use strict';
const http=require('node:http');
const {randomBytes,randomUUID}=require('node:crypto');
const {ebsURL}=require('./api.cjs');
function pageURL(value){
 const u=ebsURL(value);
 if(!['worldtrip.ebs.co.kr','docuprime.ebs.co.kr','jisike.ebs.co.kr'].includes(u.hostname))throw Error('Opera에서 기행 또는 다큐 페이지를 열어주세요.');
 return u;
}
function replayURL(value){
 const u=pageURL(value);
 const path=u.hostname==='worldtrip.ebs.co.kr'?'/worldtrip/replayView':u.hostname==='jisike.ebs.co.kr'?'/jisike/vodReplayView':'/docuprime/vodReplayView';
 if(u.pathname!==path||!/^\d+$/.test(u.searchParams.get('lectId')))throw Error('EBS 회차 주소가 아닙니다.');
 return u.href;
}
class OperaBridge{
 constructor(){this.key=randomBytes(24).toString('hex');this.pending=new Map();this.seen=0;}
 get connected(){return Date.now()-this.seen<12000;}
 async start(){
  this.server=http.createServer((req,res)=>this.route(req,res).catch(()=>{res.writeHead(400);res.end();}));
  await new Promise((resolve,reject)=>{this.server.once('error',reject);this.server.listen(0,'127.0.0.1',resolve);});
  this.port=this.server.address().port;
 }
 connectionURL(target){return 'http://127.0.0.1:'+this.port+'/ebs-connect#key='+this.key+'&target='+encodeURIComponent(pageURL(target).href);}
 async route(req,res){
  if(req.headers.host!=='127.0.0.1:'+this.port){res.writeHead(403);res.end();return;}
  res.setHeader('Cache-Control','no-store');
  if(req.url==='/ebs-connect'&&req.method==='GET'){
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"});
   res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><title>EBS Opera 연결</title><h2>EBS 다운로더 연결 중</h2><p id="ebs-status">이 화면이 계속 보이면 opera://extensions 에서 개발자 모드를 켜고 EBS ZIP의 opera-extension 폴더를 압축 해제된 확장 기능으로 추가한 후 다시 연결하세요.</p></html>');return;
  }
  const origin=req.headers.origin;
  if(origin&&!/^chrome-extension:\/\/[a-p]{32}$/.test(origin)){res.writeHead(403);res.end();return;}
  if(origin)res.setHeader('Access-Control-Allow-Origin',origin);
  if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Headers':'Content-Type, X-EBS-Key','Access-Control-Allow-Methods':'POST'});res.end();return;}
  if(req.method!=='POST'||req.headers['x-ebs-key']!==this.key){res.writeHead(403);res.end();return;}
  res.setHeader('Content-Type','application/json;charset=utf-8');
  if(req.url==='/next'){
   req.resume();this.seen=Date.now();
   const jobs=[];
   for(const item of this.pending.values()){
    if(item.sent)continue;
    item.sent=true;jobs.push(item.task);
    if(jobs.length===3)break;
   }
   res.end(JSON.stringify({jobs}));return;
  }
  if(req.url==='/result'){
   let data='';req.setEncoding('utf8');
   for await(const chunk of req){data+=chunk;if(data.length>131072)throw Error();}
   const answer=JSON.parse(data),item=this.pending.get(answer.id);
   if(item)item.finish(answer.error?Error(String(answer.error)):null,answer.data);
   res.end('{}');return;
  }
  res.writeHead(404);res.end();
 }
 request(type,url,signal){
  if(!this.connected)return Promise.reject(Error('Opera 열기·연결을 누른 뒤 EBS 연동 상태를 확인하세요.'));
  const id=randomUUID(),task={id,type,url:type==='video'?replayURL(url):undefined};
  return new Promise((resolve,reject)=>{
   const cancel=()=>finish(Error('중단했습니다.'));
   const finish=(error,data)=>{clearTimeout(timer);this.pending.delete(id);signal?.removeEventListener('abort',cancel);error?reject(error):resolve(data);};
   const timer=setTimeout(()=>finish(Error('Opera 응답 시간 초과 · EBS 탭을 열고 다시 연결하세요.')),45000);
   this.pending.set(id,{task,finish});signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
  });
 }
 close(){for(const item of this.pending.values())item.finish(Error('연결 종료'));this.server?.close();this.server?.closeAllConnections();}
}
module.exports={OperaBridge,replayURL,pageURL};
