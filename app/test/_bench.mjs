import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import puppeteer from "puppeteer-core";
const DIST="/home/sam/softwarefactory/projects/spontalearn/dist";
const TYPES={".html":"text/html",".js":"text/javascript",".css":"text/css",".json":"application/json",".wasm":"application/wasm",".mp3":"audio/mpeg",".tsv":"text/plain",".txt":"text/plain"};
const server=http.createServer((req,res)=>{const rel=decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/,"")||"index.html"; const f=path.join(DIST,rel); if(!fs.existsSync(f)){res.writeHead(404);res.end();return;} res.writeHead(200,{"content-type":TYPES[path.extname(f)]||"application/octet-stream","content-length":fs.statSync(f).size}); fs.createReadStream(f).pipe(res);});
await new Promise(r=>server.listen(0,"127.0.0.1",r)); const port=server.address().port;
const browser=await puppeteer.launch({executablePath:"/usr/bin/google-chrome-stable",protocolTimeout:600000,args:["--no-sandbox","--disable-gpu","--disable-dev-shm-usage"]});
const page=await browser.newPage();
const cdp=await page.createCDPSession();
const rate=Number(process.argv[2]||4);
await cdp.send("Emulation.setCPUThrottlingRate",{rate});
await page.goto(`http://127.0.0.1:${port}/index.html`,{waitUntil:"domcontentloaded"});
await page.waitForFunction(()=>document.querySelector(".en")!==null,{timeout:60000});
console.log("page loaded; running bench at cpu rate", rate);
const out=await page.evaluate(async()=>{
  const time=async(fn)=>{const t=performance.now(); const v=await fn(); return [Math.round(performance.now()-t), v];};
  const [tModel, model] = await time(async()=>new Uint8Array(await (await fetch("pronunciada/models/model.onnx")).arrayBuffer()));
  const [tBundle, bundle] = await time(async()=>new Uint8Array(await (await fetch("pronunciada/models/pronunciada-en.bin")).arrayBuffer()));
  const deck = await (await fetch("phrases.json")).json();
  const target = JSON.stringify(deck.phrases[0].target);
  // wait for module
  const t0=performance.now();
  while(!window.Module || !window.Module.calledRun) await new Promise(r=>setTimeout(r,50));
  const tModule=Math.round(performance.now()-t0);
  const [tCreate, scorer] = await time(async()=>createPronunciationScorer(window.Module, model, bundle));
  // decode
  const ab = await (await fetch("audio/good-morning.mp3")).arrayBuffer();
  const [tDecode, samples] = await time(async()=>{
    const ctx=new AudioContext(); const audio=await ctx.decodeAudioData(ab).finally(()=>ctx.close());
    const off=new OfflineAudioContext(1,Math.ceil(audio.duration*16000),16000);
    const s=off.createBufferSource(); s.buffer=audio; s.connect(off.destination); s.start();
    return (await off.startRendering()).getChannelData(0).slice();
  });
  const [tScore1, r1] = await time(()=>scorer.score(samples, 16000, target, 0.5));
  const [tScore2] = await time(()=>scorer.score(samples, 16000, target, 0.5));
  const [tScore3] = await time(()=>scorer.score(samples, 16000, target, 0.5));
  return {tModel,tBundle,tModule,tCreate,tDecode,tScore1,tScore2,tScore3,prob:r1.prob};
});
console.log(JSON.stringify(out,null,1));
await browser.close(); server.close();
