(async()=>{
  if(location.hostname==='127.0.0.1'&&location.pathname==='/mbc-connect'){
    const p=new URLSearchParams(location.hash.slice(1));
    const result=await chrome.runtime.sendMessage({type:'pair',key:p.get('key'),target:p.get('target')});
    const status=document.getElementById('mbc-connect-status');
    if(result?.ok){if(status)status.textContent='연결됐습니다. MBC 페이지를 엽니다.';try{const u=new URL(p.get('target'));if(u.protocol==='https:'&&['playvod.imbc.com','program.imbc.com','www.imbc.com','m.imbc.com'].includes(u.hostname))location.replace(u.href);}catch{}}
    else if(status)status.textContent=result?.error||'연결하지 못했습니다.';
    return;
  }
  if(!/(^|\.)imbc\.com$/.test(location.hostname))return;
  async function tick(){try{await chrome.runtime.sendMessage({type:'tick'});}catch{}setTimeout(tick,600);}tick();
})();
