import {createRequire} from 'node:module';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const packageRoot=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const req=createRequire(packageRoot+'/package.json');
const pty=req('node-pty'),{Terminal}=req('@xterm/headless');
const home=mkdtempSync(join(tmpdir(),'pi-term-e2e-'));
mkdirSync(join(home,'.pi/agent'),{recursive:true});
writeFileSync(join(home,'.pi/agent/pi-term.json'),JSON.stringify({apps:[{name:'terminal',cmd:'$SHELL',shell:process.env.TEST_SHELL || '/bin/zsh',key:'ctrl+shift+y',toggle:true,width:'95%',height:'95%'}]}));
const cli=process.env.PI_TERM_E2E_CLI;
if(!cli)throw Error('Set PI_TERM_E2E_CLI to the Pi CLI JavaScript entry point');
const term=new Terminal({cols:120,rows:40,allowProposedApi:true});
let proc,output='',exited=false;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const screen=()=>Array.from({length:40},(_,i)=>term.buffer.active.getLine(term.buffer.active.viewportY+i)?.translateToString(true)||'').join('\n');
const log=m=>console.log(new Date().toISOString(),m);
async function wait(check,label){for(let i=0;i<100;i++){if(check())return;if(exited)break;await sleep(100);}throw Error(label+'\n'+screen()+'\n'+output.slice(-2000));}
try{
log('launch isolated real Pi UI');
proc=pty.spawn(process.execPath,[cli,'--offline','--no-session','--no-extensions','--no-skills','--no-prompt-templates','--no-context-files','--no-tools','--no-approve','--extension',packageRoot+'/src/index.ts'],{cols:120,rows:40,cwd:home,env:{HOME:home,PATH:'/usr/bin:/bin',SHELL:process.env.TEST_SHELL || '/bin/zsh',ZDOTDIR:home,TERM:'xterm-256color',PI_CODING_AGENT_DIR:join(home,'.pi/agent'),PI_OFFLINE:'1'}});
proc.onData(d=>{output+=d;term.write(d);});proc.onExit(()=>{exited=true;});
await sleep(2500);log('open');proc.write('\x1b[121;6u');await wait(()=>screen().includes('─ terminal'),'not opened');await sleep(500);
proc.write("export TOGGLE_TEST=still-here; printf 'PIDMARK=%s VALUE=%s\\n' \"$$\" \"$TOGGLE_TEST\"\r");
await wait(()=>/PIDMARK=\d+ VALUE=still-here/.test(screen()),'shell failed');
const pid=screen().match(/PIDMARK=(\d+) VALUE=still-here/)[1];log('hide PID '+pid);proc.write('\x1b[121;6u');
await wait(()=>!screen().includes('─ terminal'),'not hidden');log('restore');proc.write('\x1b[121;6u');await wait(()=>screen().includes('─ terminal'),'not restored');
proc.write("printf 'RESTORED=%s VALUE=%s\\n' \"$$\" \"$TOGGLE_TEST\"\r");await wait(()=>screen().includes('RESTORED='+pid+' VALUE=still-here'),'state lost');
for(let i=0;i<5;i++){proc.write('\x1b[121;6u');await wait(()=>!screen().includes('─ terminal'),'repeat hide failed');proc.write('\x1b[121;6u');await wait(()=>screen().includes('─ terminal'),'repeat restore failed');}log('five repeated toggles passed');
if ((process.env.TEST_SHELL || '/bin/zsh').endsWith('zsh')) {
log('extended Right Arrow edits the shell line');
proc.write("printf 'ARROW_%s\\n' 'ac'");await sleep(100);
for (const key of ['\x1b[D','\x1b[D','\x1b[1;1:1C','\x1b[1;1:1D']) { proc.write(key); await sleep(100); }
proc.write("b\r");await wait(()=>screen().includes('│ARROW_abc '),'extended arrow corrupted command');
}
for (const [name,key,bytes] of [['Ctrl+Space','\x1b[32;5u','00'],['Shift+Tab','\x1b[9;2u','1b 5b 5a']]) {
log('check '+name+' PTY bytes');
proc.write(`stty -echo -icanon min 1 time 0; printf '\\nKEY_READY_${name.replace(/\W/g,'')}\\n'; od -An -tx1 -N${bytes.split(' ').length}; stty sane\r`);
await wait(()=>screen().split('\n').some(line=>line.includes('│KEY_READY_'+name.replace(/\W/g,''))),'raw reader not ready');
proc.write(key);
await wait(()=>screen().split('\n').some(line=>line.includes('│')&&line.split('│')[1]?.trim().replace(/\s+/g,' ')===bytes),name+' PTY bytes changed');
}
log('close');proc.write('\x11');await wait(()=>!screen().includes('─ terminal'),'not closed');
proc.write('\x1b[121;6u');await wait(()=>screen().includes('─ terminal'),'not reopened');await sleep(300);
proc.write("printf 'NEWPID=%s VALUE=%s\\n' \"$$\" \"$TOGGLE_TEST\"\r");await wait(()=>/NEWPID=\d+ VALUE=/.test(screen()),'new shell failed');assert.notEqual(screen().match(/NEWPID=(\d+) VALUE=/)[1],pid);assert.ok(!/NEWPID=\d+ VALUE=still-here/.test(screen()));
log('PASS real Pi UI: same PID and state across hide/show, new PID after close');
}finally{proc?.kill();for(let i=0;i<50&&!exited;i++)await sleep(100);term.dispose();rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
