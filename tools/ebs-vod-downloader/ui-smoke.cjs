'use strict';
// Run only with Electron and a fresh temporary profile. Mock the two external interfaces.
const electron=require('electron'),{app,BrowserWindow}=electron;
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const source=path.resolve(process.env.EBS_SMOKE_SOURCE||__dirname);
const profile=app.getPath('userData');
assert.ok(path.basename(profile).startsWith('ebs-smoke-'));
const api=require(path.join(source,'api.cjs'));
const catalog=require(path.join(source,'catalog.json'));
const program=catalog[0];
const errors=[];
let window;
const timeout=setTimeout(()=>{console.error('timeout',errors);app.exit(1);},20000);
api.list=async()=>({rows:Array.from({length:105},(_,i)=>({
 id:String(1000+i),title:'모의 회차 '+(i+1),date:i>=102?'2024.02.01':'2023.02.01',
 seriesId:String(Math.floor(i/2)),page:program.url})),missing:[]});
class TestBridge{
 get connected(){return true;}
 start(){}
 close(){}
 request(type,url,signal){
  assert.equal(type,'video');
  return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('중단')),{once:true}));
 }
}
const desktop={...electron,BrowserWindow:class extends BrowserWindow{
 constructor(options){
  super({...options,show:false});window=this;
  this.webContents.on('console-message',details=>{if(details.level==='error')errors.push(details.message);});
 }
},dialog:{showErrorBox(title,text){console.error(title,text);app.exit(1);}}};
const localRequire=require('node:module').createRequire(path.join(source,'main.cjs'));
const main=fs.readFileSync(path.join(source,'main.cjs'),'utf8');
const load=name=>name==='electron'?desktop:name==='./bridge.cjs'?{OperaBridge:TestBridge}:localRequire(name);
fs.mkdirSync(profile,{recursive:true});
fs.writeFileSync(path.join(profile,'settings.json'),JSON.stringify({folder:profile}));
new Function('require','__dirname',main)(load,source);
async function check(){
 const js=code=>window.webContents.executeJavaScript(code);
 async function until(code){
  for(let i=0;i<90;i++){if(await js(code))return;await delay(60);}
  throw Error('Timeout '+code+' '+errors.join(','));
 }
 while(!window||window.webContents.isLoading()||!window.webContents.getURL())await delay(80);
 await until('document.querySelectorAll("#shows option").length>1');
 await js('document.getElementById("load").click()');
 await until('document.querySelectorAll(".episode").length===100');
 for(const width of [1300,960]){
  window.setContentSize(width,width===960?660:880);await delay(100);
  const layout=await js(`[...document.querySelectorAll('header,.panes section,.toolbar,.foot,.controls,.heading,.speedBar')].filter(n=>n.scrollWidth>n.clientWidth+1||n.scrollHeight>n.clientHeight+1).map(n=>n.className||n.tagName)`);
  assert.deepEqual(layout,[]);
 }
 await js('$("all").click();$("next").click()');
 assert.equal(await js('$("selected").textContent'),'105편 선택');
 assert.equal(await js('document.querySelectorAll(".episode :checked").length'),5);
 await js('$("year").value="2023";$("year").onchange();document.querySelector(".basis").click();$("series").click()');
 assert.equal(await js('$("selected").textContent'),'2편 선택');
 await js('$("all").click();$("speedPreset").click()');
 await until('$("speedPreset").textContent.includes("기본 8")');
 await js('$("setup").click();$("parallelEpisodes").value="2";$("parallelEpisodes").onchange();$("closeHelp").click()');
 await until('$("speed").textContent.includes("방송당 2편")');
 await js('$("start").click();$("accept").click()');
 await until('document.querySelectorAll(".current").length===2');
 await js(`document.querySelector('[data-action="hold"]').click()`);
 await until('$("jobs").textContent.includes("보류 100")');
 assert.equal(await js('document.querySelectorAll(".current").length'),2);
 await js(`document.querySelector('[data-action="resumeHeld"]').click()`);
 await until('$("jobs").textContent.includes("대기 100")');
 await js('$("stop").click()');await until('$("stop").disabled');
 const data=JSON.parse(fs.readFileSync(path.join(profile,'annual-v1.json'),'utf8'));
 assert.equal(data.jobs.length,102);
 assert.equal(data.concurrent,16);assert.equal(data.parallelEpisodes,2);
 assert.ok(data.jobs.every(j=>j.status==='중단'&&path.dirname(j.final)===path.join(profile,program.title,'2023')));
 assert.deepEqual(errors,[]);
 clearTimeout(timeout);console.log('PASS: window sizes, paging, series, year, 16 ranges, 2 active, 100 held and resumed, stopped queue saved');app.exit(0);
}
check().catch(e=>{console.error(e,errors);app.exit(1);});
