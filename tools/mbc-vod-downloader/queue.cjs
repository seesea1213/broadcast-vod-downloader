// One episode per programme, with several programmes running concurrently.
class ProgrammeQueue {
  constructor({jobs,limit,run,change=()=>{},finish=()=>{}}){Object.assign(this,{jobs,limit,run,change,finish});this.tasks=new Map();this.running=false;this.stopped=false;}
  group(job){return job.programId || job.programTitle || job.id;}
  start(){if(!this.running){this.running=true;this.stopped=false;}this.pump();}
  stop(){this.stopped=true;for(const j of this.jobs())if(j.status==='대기')j.status='중단';this.pump();}
  stopGroup(group){
    const affected=[];
    for(const job of this.jobs())if(this.group(job)===group && (job.status==='대기' || this.tasks.has(job))){
      job.cancelRequested=true;
      if(job.status==='대기'){job.status='중단';job.detail='이 방송의 대기 작업을 중단했습니다.';}
      affected.push(job);
    }
    this.change();this.pump();return affected;
  }
  // Hold only queued rows. Never signal, pause or replace a running transfer.
  holdYear(group,year){
    if(typeof year!=='string'||!/^\d{4}$/.test(year))throw Error('방송 연도를 확인하세요.');
    let count=0;
    for(const j of this.jobs()){
      if(j.programId!==group||j.year!==year||j.status!=='대기'||this.tasks.has(j))continue;
      Object.assign(j,{status:'중단',yearHeld:true,detail:'연도별 대기분 보류'});
      count++;
    }
    return count;
  }
  resumeCandidates(group,year,heldOnly){
    if(year!==undefined&&(typeof year!=='string'||!/^\d{4}$/.test(year)))throw Error('방송 연도를 확인하세요.');
    if(heldOnly&&year===undefined)throw Error('보류한 연도를 선택하세요.');
    if(this.running&&this.stopped)throw Error('전체 중단 처리 중입니다.');
    const rows=this.jobs().filter(j=>j.programId===group);
    if(rows.some(j=>this.tasks.has(j)&&(j.stopAfterCurrent||j.cancelRequested)))
      throw Error('이 방송의 중단 처리가 끝난 뒤 재개하세요.');
    if(year===undefined&&rows.some(j=>this.tasks.has(j)||j.status==='대기'))
      throw Error('진행 중에는 연도별로 재개하세요.');
    return rows.filter(j=>!this.tasks.has(j)&&(year===undefined||j.year===year)&&
      (heldOnly?j.status==='중단'&&j.yearHeld:year===undefined||!j.yearHeld));
  }
  pauseGroup(group){
    for(const job of this.jobs())if(this.group(job)===group){
      if(job.status==='대기'){job.status='중단';job.detail='현재 회차 완료 후 다음 회차부터 중단합니다.';}
      else if(this.tasks.has(job))job.stopAfterCurrent=true;
    }
    this.change();this.pump();
  }
  pump(){
    const limit=Math.max(1,Math.floor(Number(this.limit())||2));
    while(!this.stopped && this.tasks.size<limit){
      const groups=new Set([...this.tasks.keys()].map(j=>this.group(j)));
      const job=this.jobs().find(j=>j.status==='대기' && !groups.has(this.group(j)));
      if(!job)break;
      job.status='주소 확인';this.tasks.set(job,true);this.change();
      Promise.resolve().then(()=>this.run(job)).catch(e=>{job.status=this.stopped?'중단':'실패';job.detail=e.message;}).finally(()=>{this.tasks.delete(job);this.change();this.pump();});
    }
    if(this.running && !this.tasks.size){this.running=false;this.finish();}
  }
}
module.exports={ProgrammeQueue};
