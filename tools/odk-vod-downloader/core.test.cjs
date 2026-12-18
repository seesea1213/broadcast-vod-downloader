const {test}=require('node:test');const assert=require('node:assert/strict');const c=require('./core.cjs');
const p={id:'11816',slug:'living-in-nature',title:'나는 자연인이다'};
test('ODK route and generic episode title preserve number and calendar date',()=>{
 assert.equal(c.programSlug('https://www.ondemandkorea.com/en/player/vod/living-in-nature?contentId=3533151'),'living-in-nature');
 const ep=c.episode({id:3533151,number:739,title:'739회',sales_type:'FREE',release_date:'2026-12-14'},p);
 assert.equal(c.episodeFileName(ep),'739회 나는 자연인이다 (2026.12.14)');assert.equal(ep.free,true);assert.equal(ep.hasEpisodeTitle,false);
});
test('episode number precedes the real episode subtitle, without programme prefix or duplicated number',()=>{
 const program={id:'1',title:'꼬리에 꼬리를 무는 그날 이야기'};
 const raw={id:2894016,number:190,title:'그해 여름, 조용필 in 평양',release_date:'2025-08-28',sales_type:'GUEST'};
 assert.equal(c.episodeFileName(c.episode(raw,program)),'190회 그해 여름, 조용필 in 평양 (2025.08.28)');
 assert.equal(c.episode({...raw,title:'190회 그해 여름, 조용필 in 평양'},program).title,'190회 그해 여름, 조용필 in 평양');
 assert.equal(c.episode(raw,program).free,true);
});
test('pagination follows provided next URL, preserves order and deduplicates IDs',async()=>{
 const next='https://odkmedia.io/odx/api/v3/program/living-in-nature/episodes/?page=2';let calls=0;
 const rows=await c.listAll(p,async()=>({result:++calls===1?{count:3,results:[{id:3},{id:2}],next}:{count:3,results:[{id:2},{id:1}],next:null}}));
 assert.equal(calls,2);assert.deepEqual(rows.map(r=>r.id),['3','2','1']);
});
test('official wrapper yields original content URL and preserves its signed query',()=>{
 const original='https://hls-mh.ondemandkorea.com/prod/video_3429881/manifests/master_720p.m3u8?token=example';
 const video=c.resolveVideo({result:{duration:3320000,drm:{},sources:[{type:'hls',preset:'720p',url:'https://ol.ondemandkorea.com/gs/stream/master/odk-avod-web/hls.m3u8?ads.content_id=3533151&stream_url='+encodeURIComponent(original)}]}});
 assert.equal(video.url,original);assert.equal(video.quality,'720p');assert.equal(video.duration,3320);
});
test('DRM and an ad-only wrapper never get returned as clean downloadable content',()=>{
 assert.throws(()=>c.resolveVideo({result:{drm:{base:{merchant:'provider'}},sources:[]}}),/DRM/);
 assert.throws(()=>c.resolveVideo({result:{drm:{},sources:[{type:'hls',url:'https://ol.ondemandkorea.com/gs/ad-only.m3u8'}]}}),/분리/);
});
test('native download args disable proxy without a separate empty argument and retain parallel MP4 remux',()=>{
 const a=c.downloadArgs('https://example.test/master.m3u8','F:/test.%(ext)s','C:/bin/ffmpeg.exe',8);
 assert.ok(a.includes('--proxy='));assert.ok(!a.includes(''));assert.equal(a[a.indexOf('-N')+1],'8');assert.equal(a[a.indexOf('--remux-video')+1],'mp4');
});
