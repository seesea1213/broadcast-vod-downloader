// The desktop process only reads localhost. Media is fetched inside the user's
// existing Opera MBC page, using that browser's proxy and ordinary CORS rules.
const http=require('node:http');
const {randomBytes}=require('node:crypto');
const CHUNK_SIZE=4*1024*1024;
function allowedMediaURL(value){
  try{const u=new URL(value),h=u.hostname.toLowerCase();return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&h.includes('.')&&!/^[\d.]+$/.test(h)&&!h.includes(':')&&!/(^|\.)(localhost|local|internal|test-invalid)$/.test(h);}catch{return false;}
}
class MediaRelay {
  constructor(bridge,signal){this.bridge=bridge;this.signal=signal;this.token=randomBytes(24).toString('hex');this.urls=new Map();this.ids=new Map();this.controllers=new Set();this.bytes=0;this.lastError='';}
  async start(url){
    if(!allowedMediaURL(url))throw Error('Opera에서 받을 수 있는 HTTPS 영상 주소가 아닙니다.');
    this.server=http.createServer((req,res)=>{this.serve(req,res).catch(e=>{this.lastError=e.message;if(!res.headersSent)res.writeHead(502,{'Content-Type':'text/plain; charset=utf-8'});if(res.headersSent&&res.writableEnded)return;res.end('Opera 영상 전달 실패');});});
    await new Promise((resolve,reject)=>{this.server.once('error',reject);this.server.listen(0,'127.0.0.1',resolve);});
    this.port=this.server.address().port;
    return this.register(url);
  }
  register(url){
    if(!allowedMediaURL(url))throw Error('지원하지 않는 영상 연결 주소입니다.');
    let id=this.ids.get(url);if(!id){id=String(this.ids.size+1);this.ids.set(url,id);this.urls.set(id,url);}
    const name=new URL(url).pathname.split('/').pop()||'video';
    return `http://127.0.0.1:${this.port}/${this.token}/${id}/${encodeURIComponent(name)}`;
  }
  rewrite(text,base){
    if(!text.replace(/^\uFEFF/,'').trimStart().startsWith('#EXTM3U'))throw Error('정상 HLS 영상 목록이 아닙니다.');
    // Never proxy encryption keys or license requests.
    if(/^#EXT-X-(?:SESSION-)?KEY:(?![^\r\n]*\bMETHOD=NONE\b)/m.test(text)||/\bSAMPLE-AES\b|\bKEYFORMAT\s*=/i.test(text))throw Error('암호화 또는 DRM 보호 영상은 지원하지 않습니다.');
    const absolute=value=>this.register(new URL(value,base).href);
    return text.split(/\r?\n/).map(line=>{
      if(!line.trim())return line;
      if(line.startsWith('#'))return line.replace(/\bURI="([^"]+)"/g,(_,u)=>`URI="${absolute(u)}"`);
      return absolute(line.trim());
    }).join('\n');
  }
  async read(url,start,end,signal){
    const data=await this.bridge.requestMedia(url,{Range:`bytes=${start}-${end}`},signal);
    if(!data||![200,206,416].includes(data.status)||typeof data.base64!=='string'||data.base64.length>Math.ceil(CHUNK_SIZE/3)*4+8)throw Error('Opera 영상 응답이 올바르지 않습니다.');
    const bytes=Buffer.from(data.base64,'base64');
    if(bytes.length>CHUNK_SIZE)throw Error('Opera 영상 응답의 크기 제한을 초과했습니다.');
    this.bytes+=bytes.length;
    return {...data,bytes};
  }
  async serve(req,res){
    const u=new URL(req.url,'http://127.0.0.1'),parts=u.pathname.split('/');
    if(!['GET','HEAD'].includes(req.method)||parts[1]!==this.token||!this.urls.has(parts[2])||req.headers.origin){res.writeHead(403);res.end();return;}
    if(this.signal?.aborted)throw Error('사용자 중단');
    const url=this.urls.get(parts[2]),range=req.headers.range;
    if(range&&!/^bytes=\d+-\d*$/.test(range)){res.writeHead(416);res.end();return;}
    const match=range?.match(/^bytes=(\d+)-(\d*)$/),start=match?Number(match[1]):0,requestedEnd=match?.[2]?Number(match[2]):null;
    if(!Number.isSafeInteger(start)||requestedEnd!==null&&(!Number.isSafeInteger(requestedEnd)||requestedEnd<start)){res.writeHead(416);res.end();return;}
    const ctl=new AbortController(),abort=()=>ctl.abort();this.controllers.add(ctl);this.signal?.addEventListener('abort',abort,{once:true});
    res.once('close',abort);
    try{
      const first=await this.read(url,start,Math.min(requestedEnd??Infinity,start+CHUNK_SIZE-1),ctl.signal);
      if(first.status===416){res.writeHead(416);res.end();return;}
      const kind=first.contentType||'application/octet-stream',sample=first.bytes.subarray(0,100).toString('utf8').replace(/^\uFEFF/,'').trimStart();
      if(sample.startsWith('#EXTM3U')){
        const cr=first.contentRange?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
        if(start!==0||(cr&&Number(cr[3])!==first.bytes.length))throw Error('HLS 영상 목록을 끝까지 읽지 못했습니다.');
        const rewritten=this.rewrite(first.bytes.toString('utf8'),first.url||url),body=Buffer.from(rewritten);
        res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl','Content-Length':body.length,'Cache-Control':'no-store'});res.end(req.method==='HEAD'?undefined:body);return;
      }
      if(/mpegurl|dash\+xml|text\/html|application\/json/i.test(kind)||sample.startsWith('<?xml')||sample.startsWith('<MPD'))throw Error('지원하지 않는 영상 응답 또는 접근 제한 화면입니다.');
      // Some CDNs allow the HLS player to fetch media but don't expose the
      // Content-Range header to JavaScript. Stream until upstream 416 instead
      // of assuming that the first small response is the complete video.
      if(first.status===206&&!first.contentRange){
        if(range&&requestedEnd===null&&start!==0)throw Error('이 영상 서버는 이어받기 정보를 제공하지 않습니다. 해당 회차의 부분 파일을 다른 곳으로 옮긴 뒤 다시 시작해주세요.');
        const closedRange=range&&requestedEnd!==null;
        const headers={'Content-Type':kind,'Cache-Control':'no-store'};
        if(closedRange){headers['Content-Range']=`bytes ${start}-${requestedEnd}/*`;headers['Content-Length']=requestedEnd-start+1;}
        res.writeHead(closedRange?206:200,headers);
        if(req.method==='HEAD'){res.end();return;}
        let current=first,offset=start;
        while(true){
          if(ctl.signal.aborted)throw Error('사용자 중단');
          if(current.status===416){if(closedRange&&offset<=requestedEnd)throw Error('영상 범위가 끝나기 전에 응답이 종료됐습니다.');break;}
          if(current.status!==206||!current.bytes.length)throw Error('연속 영상 범위 응답이 올바르지 않습니다.');
          const cr=current.contentRange?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
          if(current.contentRange&&(!cr||Number(cr[1])!==offset||Number(cr[2])-offset+1!==current.bytes.length))throw Error('영상 범위가 일치하지 않습니다.');
          const bytes=closedRange?current.bytes.subarray(0,requestedEnd-offset+1):current.bytes;
          if(!res.write(bytes))await new Promise((resolve,reject)=>{const drained=()=>{res.off('close',closed);resolve();},closed=()=>{res.off('drain',drained);reject(Error('영상 연결 종료'));};res.once('drain',drained);res.once('close',closed);});
          offset+=bytes.length;if(closedRange&&offset>requestedEnd)break;
          if(cr&&offset===Number(cr[3]))break;
          current=await this.read(url,offset,Math.min(requestedEnd??Infinity,offset+CHUNK_SIZE-1),ctl.signal);
        }
        res.end();return;
      }
      let total,initial=first.bytes;
      if(first.status===206){
        const cr=first.contentRange?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
        if(!cr||Number(cr[1])!==start||Number(cr[2])-start+1!==initial.length)throw Error('영상의 바이트 범위가 일치하지 않습니다.');
        total=Number(cr[3]);
      }else{total=initial.length;if(start>=total&&total!==0){res.writeHead(416,{'Content-Range':`bytes */${total}`});res.end();return;}initial=initial.subarray(start);}
      const end=Math.min(requestedEnd??total-1,total-1),length=Math.max(0,end-start+1);
      const headers={'Content-Type':kind,'Content-Length':length,'Cache-Control':'no-store','Accept-Ranges':'bytes'};
      if(range)headers['Content-Range']=`bytes ${start}-${end}/${total}`;
      res.writeHead(range?206:200,headers);
      if(req.method==='HEAD'){res.end();return;}
      let offset=start;
      const write=async bytes=>{if(ctl.signal.aborted)throw Error('사용자 중단');if(!res.write(bytes))await new Promise((resolve,reject)=>{const done=()=>{res.off('drain',done);res.off('close',closed);resolve();},closed=()=>{res.off('drain',done);res.off('close',closed);reject(Error('영상 연결 종료'));};res.once('drain',done);res.once('close',closed);});offset+=bytes.length;};
      await write(initial.subarray(0,length));
      while(offset<=end){
        const next=await this.read(url,offset,Math.min(end,offset+CHUNK_SIZE-1),ctl.signal),cr=next.contentRange?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
        if(next.status!==206||!cr||Number(cr[1])!==offset||Number(cr[3])!==total||Number(cr[2])-offset+1!==next.bytes.length||!next.bytes.length||next.bytes.length>end-offset+1)throw Error('연속 영상 범위가 일치하지 않아 저장을 중단했습니다.');
        await write(next.bytes);
      }
      res.end();
    }catch(e){this.lastError=e.message;if(res.headersSent){res.destroy();return;}throw e;}
    finally{this.controllers.delete(ctl);this.signal?.removeEventListener('abort',abort);res.off('close',abort);}
  }
  close(){for(const ctl of this.controllers)ctl.abort();this.controllers.clear();this.server?.closeAllConnections();this.server?.close();this.urls.clear();this.ids.clear();}
}
module.exports={MediaRelay,allowedMediaURL,CHUNK_SIZE};
