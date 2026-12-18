const {decodeEntities}=require('./html-text.cjs');
function text(value){return decodeEntities(String(value??'').replace(/<\/?(?:br|p|span|em|strong|b|i|u|div|a|font|small|img|sup|sub|li|ul|ol|h[1-6])(?:\s[^>]*)?\/?>/gi,' ')).replace(/\s+/g,' ').trim();}
function escape(value){return value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
function compact(value){return text(value).replace(/[\s\[\](){}【】<>〈〉「」『』._\-–—:]/g,'').toLocaleLowerCase();}
function subtitleOf(value,number,programTitle){
 let title=text(value).replace(/^\[다시보기\]\s*/,'');const n=String(number??'').trim(),program=text(programTitle);
 if(n){
  const digits=escape(n.replace(/^0+(?=\d)/,'')),marker='(?:제\\s*0*'+digits+'\\s*[회화]|0*'+digits+'\\s*[회화]|(?:e(?:p(?:isode)?)?\\.?\\s*)0*'+digits+')';
  title=title.replace(new RegExp('^\\[\\s*'+marker+'\\s*\\]\\s*[-–—:·.]?\\s*','i'),'');
  if(program)title=title.replace(new RegExp('^'+escape(program)+'\\s*'+marker+'(?:\\s*[-–—:·.]\\s*|\\s*)','i'),'');
  if(new RegExp('^(?:제\\s*|e(?:p(?:isode)?)?\\.?\\s*)?0*'+digits+'\\s*(?:[회화])?$','i').test(title))return '';
  title=title.replace(new RegExp('^'+marker+'(?:\\s*[-–—:·.]\\s*|\\s+)','i'),'');
  title=title.replace(new RegExp('^(?:제\\s*)?0*'+digits+'\\s*[회화]\\s*'),'');
 }
 if(!title||program&&compact(title)===compact(program)||/^\d{4}[-./]\d{1,2}[-./]\d{1,2}$/.test(title))return '';
 const bare=compact(title),p=compact(program),suffix=compact(n);
 if(p&&suffix&&[p+suffix+'회',p+suffix+'화',suffix+'회'+p,suffix+'화'+p,p+suffix,suffix+p].includes(bare))return '';
 return title;
}
function calendarDate(value){
 const match=String(value??'').match(/^(\d{4})[-.](\d{1,2})[-.](\d{1,2})(?:\D|$)/);if(!match)return '';
 const [,year,month,day]=match,y=Number(year),m=Number(month),d=Number(day);
 if(m<1||m>12||d<1||d>new Date(Date.UTC(y,m,0)).getUTCDate())return '';
 return `${year}-${month.padStart(2,'0')}-${day.padStart(2,'0')}`;
}
module.exports={text,subtitleOf,calendarDate};
