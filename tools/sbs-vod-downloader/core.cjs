const path = require('node:path');
const {decodeEntities}=require('./html-text.cjs');
const API = 'https://apis.sbs.co.kr/play-api/1.0';
const STATIC = 'https://static.apis.sbs.co.kr';
function cleanName(s) {
  let value = decodeEntities(String(s || '').replace(/<[^>]*>/g, ''))
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/g, '').trim();
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(value)) value = '_' + value;
  return value || '제목 없음';
}
function episodeFileName(ep) {
  const date=String(ep.date || '').match(/^(\d{4})[-.](\d{2})[-.](\d{2})/);
  return cleanName(ep.title)+(date?` (${date[1]}.${date[2]}.${date[3]})`:'');
}
function episode(raw) {
  const c = raw.content || {}, number = c.contentnumber ?? c.number ?? '';
  let title = decodeEntities(c.contenttitle || c.title || raw.title || '').replace(/^\[다시보기\]\s*/, '').trim();
  if (number !== '' && !new RegExp('^' + String(number).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*회(?:\\s|$)').test(title)) title = `${number}회 ${title}`;
  return { id: String(raw.mediaid), title, number, date: String(raw.broaddate || '').slice(0, 10),
    free: raw.free === true || raw.badge?.free === true, programTitle: decodeEntities(raw.program?.programtitle || ''),
    duration: raw.playtime || 0 };
}
function programSlug(input) {
  const u = new URL(input);
  if (!/^(?:m\.)?programs\.sbs\.co\.kr$/i.test(u.hostname)) return null;
  return u.pathname.split('/').filter(Boolean)[1] || null;
}
async function discover(input, getJSON) {
  const u = new URL(input); let slug = programSlug(input);
  if (!slug && /(^|\.)sbs\.co\.kr$/i.test(u.hostname)) {
    const match = u.pathname.match(/\/(?:watch\/|main\/\d+\/)(\d+)/);
    if (match) slug = (await getJSON(`${API}/sbs_vodall/${match[1]}?platform=pc&protocol=hls&rscuse=02&ssl=Y`)).vod?.info?.program?.programcd;
  }
  if (!slug) throw Error('SBS 사이트에서 특정 프로그램을 연 뒤 「회차 불러오기」를 눌러주세요.');
  const menu = await getJSON(`${STATIC}/program-api/1.0/menu/${encodeURIComponent(slug)}?platform=pc`);
  if (!menu.program?.fullprogramid) throw Error('프로그램 정보를 찾지 못했습니다. 프로그램 메인 또는 다시보기 주소를 열어주세요.');
  return { id: menu.program.fullprogramid, slug, title: decodeEntities(menu.program.title || slug) };
}
async function listAll(program, getJSON, onPage = () => {}, signal) {
  const seen = new Set(), rows = []; let offset = 0;
  for (;;) {
    signal?.throwIfAborted();
    const q = new URLSearchParams({ programid: program.id, absolute_show: 'Y', mdadiv: '01', sort: 'new', offset: String(offset), limit: '50', platform: 'pc' });
    const data = await getJSON(`${STATIC}/play-api/1.0/sbs_vodalls?${q}`, signal);
    if (!Array.isArray(data.list)) throw Error('SBS 회차 목록 응답 형식이 변경됐습니다. 다시 시도해주세요.');
    if (!data.list.length) break;
    let added = 0;
    for (const raw of data.list) {
      if (!raw.mediaid || seen.has(String(raw.mediaid))) continue;
      seen.add(String(raw.mediaid)); rows.push(episode(raw)); added++;
    }
    if (!added) throw Error('SBS가 같은 목록 페이지를 반복 반환했습니다. 전체 회차 로딩이 완료되지 않았습니다.');
    offset += data.list.length; onPage(rows.filter(x => x.free), rows.length);
    // 서버가 요청 limit보다 적게 반환해도 빈 페이지가 나올 때까지 계속한다.
  }
  return rows.filter(x => x.free);
}
class EpisodeUnavailable extends Error {}
// Older releases saved only the Korean error message. Never classify an
// access or temporary service failure as a withdrawn episode.
function stoppedDetail(detail){
  return typeof detail==='string'&&/^제공 중단:\s*\S/.test(detail)&&
    !/로그인|이용권|지역|국가|해외|회원|유료|결제|구매|인증|권한|미리보기|일시적|점검|잠시 후|네트워크|403|401|timeout|forbidden/i.test(detail);
}
function resolveVideo(data) {
  const vod = data?.vod, info = vod?.info || {}, source = vod?.source || {};
  if (!vod) throw Error('SBS 영상 정보를 받지 못했습니다.');
  if (info.overseas_yn === 'N') throw Error('지역 제한: ' + (info.overseas_text || '현재 접속 국가에서는 제공되지 않습니다.'));
  if (info.required_login === 'Y' || vod.login_info?.required_login === 'Y') throw Error('이 회차는 로그인이 필요합니다.');
  if (info.service_yn === 'N') {
    const detail='제공 중단: '+(info.service_text || '현재 서비스되지 않는 회차입니다.');
    if(info.required_payment==='Y'||!stoppedDetail(detail))throw Error('서비스 확인 필요 · '+detail);
    throw new EpisodeUnavailable(detail);
  }
  if (info.preview_yn === 'Y' || /3MIN|PREVIEW/.test(info.type || '') || Number(source.duration) > 0) throw Error('전체 영상 대신 미리보기만 제공되어 다운로드하지 않았습니다.');
  const candidates = [source.mediasource, ...(source.mediasourcelist || [])].filter(x => x?.mediaurl && x.required_payment !== 'Y' && x.required_login !== 'Y');
  const rank = x => ({'07':3,'05':2,'02':1}[x.mediarscuse] || parseInt(x.quality || '0')/1000);
  const media = candidates.sort((a,b)=>rank(b)-rank(a))[0];
  if (!media) throw Error('현재 접속에서 무료 전체 영상 주소가 제공되지 않습니다. 지역 제한 또는 이용권 여부를 확인해주세요.');
  if (!/^https?:\/\//i.test(media.mediaurl)) throw Error('완전한 영상 주소가 제공되지 않았습니다.');
  return { url: media.mediaurl, quality: media.quality || '', country: info.cf_country || '', duration: Number(info.duration || 0) };
}
async function freshVideo(id, getJSON) {
  if (!/^\d+$/.test(String(id))) throw Error('잘못된 회차 ID입니다.');
  const errors=[];
  for (const quality of ['07','05','02']) {
    try {
      const data=await getJSON(`${API}/sbs_vodall/${id}?platform=pc&protocol=hls&rscuse=${quality}&ssl=Y`);
      const video=resolveVideo(data);
      const expected={'07':1080,'05':720,'02':480}[quality];
      if(parseInt(video.quality || '0')<expected) {errors.push('요청한 화질의 전체 영상이 제공되지 않았습니다.');continue;}
      return video;
    } catch(e) {
      if (e instanceof EpisodeUnavailable||/^지역 제한:|^서비스 확인 필요/.test(e.message)) throw e;
      if (!/로그인|이용권|미리보기|무료 전체 영상|완전한 영상 주소/.test(e.message)) throw e;
      errors.push(e.message);
    }
  }
  throw Error([...new Set(errors)].join(' / ') || '다운로드 가능한 무료 전체 영상 주소가 없습니다.');
}
function downloadArgs(url, file, ffmpeg, concurrent=8) {
  const count=Math.min(16,Math.max(1,Math.floor(Number(concurrent)||8)));
  return ['--ignore-config', '--proxy=', '--no-playlist', '--downloader', 'm3u8:native', '-N',String(count),
    '--no-plugin-dirs','--plugin-dirs',path.join(__dirname,'plugins'),'--use-postprocessor','SBSBoundedFragments:when=before_dl',
    '--buffer-size','64K','--socket-timeout','20','--fragment-retries','10','--retry-sleep','fragment:exp=1:5',
    '--abort-on-unavailable-fragments','--no-keep-fragments', '--retries', '3', '--continue', '--newline', '--no-colors', '--progress-delta', '1',
    '--progress-template', 'download:PROGRESS %(progress._percent_str)s | %(progress._speed_str)s | 남음 %(progress._eta_str)s',
    '--ffmpeg-location', path.dirname(ffmpeg), '--remux-video', 'mp4', '--output', file, url];
}
module.exports = { EpisodeUnavailable, stoppedDetail, cleanName, episodeFileName, episode, programSlug, discover, listAll, resolveVideo, freshVideo, downloadArgs };
