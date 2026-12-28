// Measurement tool: time-to-card, scorer-ready and scoring at a CPU throttle.
//   node app/test/perf.mjs [cpuRate=4]
// Not a pass/fail test; prints one JSON line.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { execFileSync } from "node:child_process"; import { fileURLToPath } from "node:url"; import puppeteer from "puppeteer-core";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "spontalearn-perf-"));
const wav = path.join(TMP, "one.wav");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(ROOT, "content/audio/good-morning.mp3"), "-ar", "16000", "-ac", "1", wav]);
const wav2 = path.join(TMP, "two.wav");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(ROOT, "content/audio/need-doctor.mp3"), "-ar", "16000", "-ac", "1", wav2]);
const DIST=path.join(ROOT,"dist");
const TYPES={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm",".mp3":"audio/mpeg",".tsv":"text/plain",".txt":"text/plain"};
const server=http.createServer((req,res)=>{const rel=decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/,"")||"index.html"; const f=path.join(DIST,rel); if(!fs.existsSync(f)){res.writeHead(404);res.end();return;} res.writeHead(200,{"content-type":TYPES[path.extname(f)]||"application/octet-stream","content-length":fs.statSync(f).size}); fs.createReadStream(f).pipe(res);});
await new Promise(r=>server.listen(0,"127.0.0.1",r)); const port=server.address().port;
const browser=await puppeteer.launch({executablePath:"/usr/bin/google-chrome-stable",protocolTimeout:600000,args:["--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--autoplay-policy=no-user-gesture-required"]});
const page=await browser.newPage();
await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
const cdp=await page.createCDPSession();
const rate=Number(process.argv[2]||4);
await cdp.send("Emulation.setCPUThrottlingRate",{rate});
await page.evaluateOnNewDocument(()=>{
  window.Audio=class{constructor(s){this.src=s}play(){return Promise.resolve()}};
  window.__recBytes=null;
  navigator.mediaDevices.getUserMedia=async()=>({getTracks:()=>[{stop(){}}]});
  window.MediaRecorder=class{start(){} stop(){this.ondataavailable({data:new Blob([window.__recBytes],{type:"audio/wav"})}); this.onstop();}};
  try { if (!localStorage.getItem("spontalearn:progress")) localStorage.setItem("spontalearn:progress", JSON.stringify({v:3, welcomed:true, deck:"clinic", goal:"clinic", level:1, levels:{clinic:1}})); } catch(e) {}
});
const t=Date.now();
await page.goto(`http://127.0.0.1:${port}/index.html`,{waitUntil:"domcontentloaded"});
await page.waitForFunction(()=>document.querySelector(".home")!==null,{timeout:30000});
const card=Date.now()-t;
await page.waitForFunction(()=>document.documentElement.dataset.scorer==="ready",{timeout:240000});
const ready=Date.now()-t;
await page.click('[data-action="start"]'); await page.waitForSelector(".card .en", {timeout:10000});
const info=await page.evaluate(()=>({iso:crossOriginIsolated, threads:document.documentElement.dataset.threads, hw:navigator.hardwareConcurrency}));
const wavB64=fs.readFileSync(wav).toString("base64");
const wav2B64=fs.readFileSync(wav2).toString("base64");
const inject=async(b64)=>{await page.evaluate((s)=>{const bin=atob(s);const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);window.__recBytes=u.buffer;}, b64);};
await inject(wavB64);
const t1=Date.now();
await page.click('[data-action="record"]'); await page.waitForSelector('[data-action="stop"]'); await page.click('[data-action="stop"]');
await page.waitForFunction(()=>document.querySelector(".verdict")?.textContent.trim()==="Yaxshi!",{timeout:120000});
const score1=Date.now()-t1;
// Wait for the Good auto-advance to the second learn card, then score that one warm.
await page.waitForFunction(()=>document.querySelector(".card .en")?.textContent==="I need a doctor.",{timeout:6000});
await inject(wav2B64);
const t2=Date.now();
await page.click('[data-action="record"]'); await page.waitForSelector('[data-action="stop"]'); await page.click('[data-action="stop"]');
await page.waitForFunction(()=>["Yaxshi!","Zoʼr!","Ajoyib!"].includes(document.querySelector(".verdict")?.textContent.trim()),{timeout:60000});
const score2=Date.now()-t2;
console.log(JSON.stringify({rate, cardMs:card, readyMs:ready, ...info, score1Ms:score1, score2Ms:score2}));
await browser.close(); server.close();
