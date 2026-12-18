const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const a=require('./annual.cjs'),{prepareWorkspace}=require('./workspace.cjs');
const program={title:'런닝맨',id:'S01_V0000330171',slug:'runningman'};
function fixture(t){
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'sbs-year-test-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const cfg={folder,programFolders:{},names:{},completed:{}};
  const rows=['2012-10-21','2011-01-01','2010.07.11','2011-01-01','2011-02-30'].map((date,i)=>({id:String(22000000000+i),title:'같은 방송',free:true,number:i,date}));
  const episodes=a.catalogue(rows,program,cfg,new Set());
  return {cfg,state:{episodes,program,jobs:[]},ids:episodes.map(e=>e.id)};
}
test('oldest first, year destination, same title collisions and invalid dates',t=>{
 const {cfg,state,ids}=fixture(t);
 assert.equal(a.queueSelected(state,cfg,ids,new Set()),4);
 assert.deepEqual(state.jobs.map(j=>j.year),['2010','2011','2011','2012']);
 assert.equal(state.jobs[0].folder,path.join(cfg.folder,'런닝맨','2010'));
 assert.notEqual(state.jobs[1].final,state.jobs[2].final);
 assert.equal(a.queueSelected(state,cfg,ids,new Set()),0);
});
test('restart holds queued jobs, selected year resumes in original folder without duplicates',t=>{
 const {cfg,state,ids}=fixture(t);
 cfg.programFolders[program.id]=path.join(cfg.folder,'전용');
 a.queueSelected(state,cfg,ids,new Set());state.jobs[0].status='완료';
 state.jobs[1].status='다운로드';state.jobs[2].status='실패';state.jobs[2].cancelRequested=true;
 state.jobs=a.restore(state.jobs);cfg.programFolders={};
 assert.equal(a.resume(state.jobs,cfg,program.id,'2011',new Set()),2);
 assert.deepEqual(state.jobs.map(j=>j.status),['완료','대기','대기','중단']);
 assert.equal(state.jobs[2].folder,path.join(cfg.folder,'전용','2011'));
 assert.equal(state.jobs[2].cancelRequested,false);
 assert.equal(a.queueSelected(state,cfg,[ids[3]],new Set()),1);assert.equal(state.jobs.length,4);
});
test('old completed, published, and already present MP4s survive selection and folder changes',t=>{
 const {cfg,state,ids}=fixture(t);
 cfg.completed[ids[0]]=path.join(cfg.folder,'old.mp4');fs.writeFileSync(cfg.completed[ids[0]],'old');
 const dir=path.join(cfg.folder,'SBS Year Uploader','registrations','a'.repeat(64));
 fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'record.json'),JSON.stringify({state:'done',archiveId:'a',postId:'b',episodeIds:[ids[1]]}));
 assert.equal(a.queueSelected(state,cfg,ids,a.posted(cfg.folder)),2);
 const job=state.jobs[0];fs.mkdirSync(job.folder,{recursive:true});fs.writeFileSync(job.final,'ok');
 job.status='실패';assert.equal(a.resume(state.jobs,cfg,program.id,job.year,new Set()),0);
 assert.equal(fs.readFileSync(job.final,'utf8'),'ok');
});
test('network retry only removes owned fragments and leaves unrelated files untouched',async t=>{
 const {cfg,state,ids}=fixture(t);
 a.queueSelected(state,cfg,ids,new Set());
 const job=state.jobs[0],w=await prepareWorkspace(job.folder,job.id);
 const safe=path.join(w.directory,'other.mp4');
 fs.writeFileSync(safe,'keep');fs.writeFileSync(w.working+'.part','failed');
 await a.cleanup(job);
 assert.equal(fs.existsSync(w.working+'.part'),false);assert.ok(fs.existsSync(safe));
 for(const msg of ['NETWORK_FAILED','HTTP Error 502','Connection reset'])assert.ok(a.transient(Error(msg)));
 for(const msg of ['HTTP Error 403','사용자 중단','로그인','지역 제한','디스크 공간 부족'])assert.ok(!a.transient(Error(msg)));
});
test('restore a legacy failure as skipped, exclude it from bulk resume and allow an explicit retry',t=>{
 const {cfg,state,ids}=fixture(t);a.queueSelected(state,cfg,ids,new Set());
 const detail='제공 중단: 영상 정보를 확인하여 주시기 바랍니다.';
 Object.assign(state.jobs[0],{status:'완료'});
 Object.assign(state.jobs[1],{status:'실패',detail});
 Object.assign(state.jobs[2],{status:'실패',detail:'제공 중단: 이용권 확인 필요'});
 state.jobs=a.restore(state.jobs);
 assert.deepEqual(state.jobs.map(j=>j.status),['완료','건너뜀','실패','중단']);
 assert.equal(a.resume(state.jobs,cfg,program.id,undefined,new Set()),2);
 const skipped=state.jobs[1];assert.equal(skipped.status,'건너뜀');
 assert.equal(a.queueSelected(state,cfg,[skipped.id],new Set()),0);
 assert.equal(a.retrySkipped(skipped,cfg,new Set()),true);
 assert.equal(a.retrySkipped(skipped,cfg,new Set()),false);
 assert.equal(skipped.status,'대기');assert.equal(skipped.detail,'');
 const published={...skipped,detail,status:'건너뜀'};
 assert.equal(a.retrySkipped(published,cfg,new Set([published.id])),false);
 assert.equal(published.status,'완료');
});
