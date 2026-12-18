const named=require('./html-entities.json');
function decodeEntities(input){
 let value=String(input??'');
 for(let pass=0;pass<4;pass++){
  const next=value.replace(/&(#(?:x[\da-f]+|\d+)|[a-z][\da-z]+);/gi,(whole,key)=>{
   if(key[0]!=='#')return Object.hasOwn(named,key)?named[key]:whole;
   const hex=/^#x/i.test(key),code=Number.parseInt(key.slice(hex?2:1),hex?16:10);
   return code>0&&code<=0x10ffff&&!(code>=0xd800&&code<=0xdfff)?String.fromCodePoint(code):'\ufffd';
  });
  if(next===value)break;value=next;
 }
 return value.normalize('NFC');
}
module.exports={decodeEntities};
