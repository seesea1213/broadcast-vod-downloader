// Two slots in total. Give a waiting second programme priority over a second episode.
class ProgrammeQueue {
  constructor({jobs,limit,perProgram=()=>1,run,change=()=>{},finish=()=>{}}){Object.assign(this,{jobs,limit,perProgram,run,change,finish});this.tasks=new Map();this.running=false;this.stopped=false;}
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
      if(job.status==='대기'){job.status='중단';job.detail='진행 중인 회차가 끝나면 멈춥니다.';}
      else if(this.tasks.has(job))job.stopAfterCurrent=true;
    }
    this.change();this.pump();
  }
  pump(){
    const programs=this.limit()>=2?2:1, episodes=this.perProgram()>=2?2:1;
    while(this.running && !this.stopped && this.tasks.size<Math.max(programs,episodes)){
      const live=[...this.tasks.keys()],groups=new Set(live.map(j=>this.group(j)));
      const waiting=this.jobs().filter(j=>j.status==='대기'&&!this.tasks.has(j));
      let job;
      if(groups.size<programs)job=waiting.find(j=>!groups.has(this.group(j)));
      if(!job&&episodes===2){
        job=waiting.find(j=>groups.has(this.group(j))&&!live.some(t=>
          t.id===j.id || (j.final && t.final===j.final) || t.cancelRequested || t.stopAfterCurrent));
      }
      if(!job)break;
      job.status='주소 확인';this.tasks.set(job,true);this.change();
      Promise.resolve().then(()=>this.run(job)).catch(e=>{job.status=this.stopped?'중단':'실패';job.detail=e.message;}).finally(()=>{this.tasks.delete(job);this.change();this.pump();});
    }
    if(this.running && !this.tasks.size){this.running=false;this.finish();}
  }
}
module.exports={ProgrammeQueue};
