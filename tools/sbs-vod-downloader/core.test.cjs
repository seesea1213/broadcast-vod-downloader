const {test}=require('node:test');const assert=require('node:assert/strict');
const {cleanName,episode,listAll,resolveVideo,freshVideo,downloadArgs}=require('./core.cjs');
test('episode title keeps number and actual subtitle as Windows filename',()=>{
 const e=episode({mediaid:'123',content:{contentnumber:1424,contenttitle:'스승과 법사 - 대통령과 무속의 그림자'},free:true});
 assert.equal(cleanName(e.title),'1424회 스승과 법사 - 대통령과 무속의 그림자');
 assert.equal(cleanName('제목: A/B?'),'제목 A B');
});
test('pagination continues even if server returns fewer than requested, deduplicates IDs, excludes paid',async()=>{
 const offsets=[];const pages=[[{mediaid:'3',free:true},{mediaid:'2',free:false}],[{mediaid:'2',free:false},{mediaid:'1',free:true}],[]];
 const rows=await listAll({id:'S01_V1'},async u=>{offsets.push(new URL(u).searchParams.get('offset'));return {list:pages.shift()};});
 assert.deepEqual(offsets,['0','2','4']);assert.deepEqual(rows.map(e=>e.id),['3','1']);
});
test('region restriction and previews never pass as full downloadable episodes',()=>{
 assert.throws(()=>resolveVideo({vod:{info:{overseas_yn:'N',overseas_text:'US/Canada'},source:{}}}),/地域|지역 제한/);
 assert.throws(()=>resolveVideo({vod:{info:{preview_yn:'Y'},source:{mediasource:{mediaurl:'https://example.test/preview.m3u8'}}}}),/미리보기/);
 assert.throws(()=>resolveVideo({vod:{info:{},source:{duration:60,mediasource:{mediaurl:'https://example.test/preview.m3u8'}}}}),/미리보기/);
});
test('official complete HLS source uses eight bounded native fragments and MP4 remux',()=>{
 const v=resolveVideo({vod:{info:{type:'VODMALL_FULL_AD',duration:'6930'},source:{duration:-1,mediasource:{mediarscuse:'02',quality:'480p',mediaurl:'https://example.test/full.m3u8'}}}});
 assert.equal(v.duration,6930);const args=downloadArgs(v.url,'F:\\1424회.%(ext)s','F:\\bin\\ffmpeg.exe',8);
 assert.equal(args[args.indexOf('--downloader')+1],'m3u8:native');assert.equal(args[args.indexOf('-N')+1],'8');assert.ok(args.includes('--proxy='));assert.ok(!args.includes(''));assert.equal(args[args.indexOf('--remux-video')+1],'mp4');assert.ok(args.includes('--abort-on-unavailable-fragments'));assert.ok(args.includes('--no-keep-fragments'));assert.equal(args[args.indexOf('--use-postprocessor')+1],'SBSBoundedFragments:when=before_dl');assert.equal(downloadArgs(v.url,'file','ffmpeg',100)[downloadArgs(v.url,'file','ffmpeg',100).indexOf('-N')+1],'16');
});
