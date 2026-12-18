const {spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const app=process.argv[2];if(!['sbs','mbc','odk','ebs','sbs-upload','mbc-upload','ebs-upload'].includes(app)){console.error('Usage: node scripts/start.cjs sbs|mbc|odk|ebs|sbs-upload|mbc-upload|ebs-upload');process.exit(2);}
let electron;try{electron=require('../tools/desktop-transfer/node_modules/electron');}catch{console.error('Run npm run setup:electron first.');process.exit(1);}
if(typeof electron!=='string'||!fs.existsSync(electron)){console.error('Electron executable is missing. Reinstall the Electron runtime.');process.exit(1);}
const folder=app.endsWith('-upload')?app.slice(0,3)+'-year-uploader':app+'-vod-downloader';
const child=spawn(electron,[path.resolve(__dirname,'../tools',folder)],{stdio:'inherit',windowsHide:false});
child.on('error',error=>{console.error(error.message);process.exitCode=1;});child.on('exit',code=>{process.exitCode=code||0;});
