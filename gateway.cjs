"use strict";
const http=require("node:http"),crypto=require("node:crypto"),fs=require("node:fs"),{spawn}=require("node:child_process");
const engine="http://127.0.0.1:11470", port=Number(process.env.PORT||10000);
const token=process.env.SMARTPLAY_TOKEN;
if(!/^[a-f0-9]{48,128}$/.test(token||""))throw Error("Configure SMARTPLAY_TOKEN");
const auth=t=>/^[a-f0-9]+$/.test(t)&&t.length===token.length&&crypto.timingSafeEqual(Buffer.from(t),Buffer.from(token));
const appPath=process.env.APP_PATH||"/tmp/stremio-engine";
fs.mkdirSync(appPath,{recursive:true});
const child=spawn(process.execPath,["--max-old-space-size=240","server.js","--noCache"],{stdio:"inherit",env:{...process.env,APP_PATH:appPath,NO_HTTPS_SERVER:"1",CASTING_DISABLED:"1"}});
child.on("exit",code=>process.exit(code||1));
process.on("SIGTERM",()=>{child.kill("SIGTERM");process.exit(0)});
const hashPattern=/^[0-9a-f]{40}$/;
const idxPattern=/^(?:-1|0|[1-9][0-9]{0,3})$/;
const pathPattern=/^(?:master\.m3u8|(?:video|audio|subtitle)[0-9]+\.m3u8|(?:video|audio)[0-9]+\/(?:init\.mp4|segment[0-9]+\.m4s)|subtitle[0-9]+\/segment[0-9]+\.vtt)$/;
let session=null,selfTest={status:"pending"};
if(process.env.SMARTPLAY_SELFTEST!=="off"){const timer=setInterval(async()=>{try{await official("/heartbeat");clearInterval(timer);selfTest={status:"running"};selfTest=await require("./selftest.cjs")();console.log("SmartPlay self-test",JSON.stringify(selfTest));}catch(e){/* heartbeat not ready yet */}},2000);timer.unref();}
function json(res,status,value){res.writeHead(status,{"content-type":"application/json","cache-control":"no-store"});res.end(JSON.stringify(value))}
async function official(path,options={},timeout=10000){const r=await fetch(engine+path,{...options,signal:AbortSignal.timeout(timeout)});if(!r.ok)throw Error("Stremio HTTP "+r.status);return r.json()}
function remove(old){if(!old)return;official("/"+old.hash+"/remove").catch(()=>{})}
function start(hash,index,season,episode){
  const old=session;
  if(old && old.hash!==hash)remove(old);
  const s=session={id:crypto.randomBytes(18).toString("hex"),hash,index,season,episode,state:"waiting",t:Date.now()};
  const body={torrent:{infoHash:hash},guessFileIdx:index<0?{season:season||undefined,episode:episode||undefined}:false};
  official("/"+hash+"/create",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)},90000).then(result=>{
    if(session!==s)return;
    const idx=index<0?result.guessedFileIdx:index,file=result.files&&result.files[idx];
    if(!Number.isInteger(idx)||idx<0||!file||!/\.(mp4|mkv|webm|avi|mov|m4v|ts|mpg|mpeg)$/i.test(file.name||""))throw Error("Arquivo de vídeo não localizado");
    s.fileIdx=idx;s.name=file.name;s.state="ready";
  }).catch(()=>{if(session===s){s.state="error";remove(s)}});
  return s;
}
function safePlaylist(text,upstreamPath){
  function clean(value){
    const u=new URL(value,engine+upstreamPath);
    const prefix=upstreamPath.split("/").slice(0,3).join("/")+"/";
    if(u.origin!==engine||!u.pathname.startsWith(prefix)||!pathPattern.test(u.pathname.slice(prefix.length))) throw Error("Playlist externa não permitida");
    // Relative resource retains the authenticated gateway ticket. Never expose engine URL.
    const tail=u.pathname.slice(prefix.length), dir=upstreamPath.slice(prefix.length).split("/").slice(0,-1).join("/");
    return dir&&tail.startsWith(dir+"/")?tail.slice(dir.length+1):dir?"../"+tail:tail;
  }
  return text.split(/\r?\n/).map(line=>line.charAt(0)==="#"?line.replace(/URI="([^"]+)"/g,(_,u)=>'URI="'+clean(u)+'"'):line.trim()?clean(line.trim()):line).join("\n");
}
function forward(req,res,path,playlist){
  const h={};if(req.headers.range && /^bytes=\d*-\d*$/.test(req.headers.range))h.range=req.headers.range;
  const upstream=http.request(engine+path,{method:req.method,headers:h},r=>{
    const headers={"cache-control":"no-store","content-type":r.headers["content-type"]||"application/octet-stream"};
    if(playlist&&r.statusCode===200&&req.method!=="HEAD"){
      let size=0,parts=[];r.on("data",d=>{size+=d.length;if(size>2e6)r.destroy(new Error("playlist too large"));else parts.push(d)});
      r.on("end",()=>{try{const body=safePlaylist(Buffer.concat(parts).toString("utf8"),path.split("?")[0]);res.writeHead(200,headers);res.end(body)}catch{json(res,502,{error:"playlist"})}});
      r.on("error",()=>{if(!res.headersSent)json(res,502,{error:"playlist"});else res.destroy()});
    }else{
      for(const key of ["content-length","content-range","accept-ranges"])if(r.headers[key])headers[key]=r.headers[key];
      res.writeHead(r.statusCode,headers);r.pipe(res);
    }
  });
  upstream.setTimeout(85000,()=>upstream.destroy(new Error("timeout")));
  upstream.on("error",()=>{if(!res.headersSent)json(res,502,{error:"engine"});else res.destroy()});
  res.on("close",()=>upstream.destroy());
  upstream.end();
}
const server=http.createServer(async(req,res)=>{
  res.setHeader("access-control-allow-origin","*");
  if(req.method!=="GET"&&req.method!=="HEAD")return json(res,405,{error:"method"});
  const u=new URL(req.url,"http://local"),p=u.pathname.split("/").filter(Boolean);
  if(u.pathname==="/healthz"){
    try{await official("/heartbeat");return json(res,200,{ready:true,engine:"Stremio 4.21.1",selfTest:selfTest})}catch{return json(res,503,{ready:false})}
  }
  if(p[0]!=="v1"||!auth(p[1]||""))return json(res,404,{error:"not found"});
  if(p[2]==="prepare"&&p.length===7&&hashPattern.test(p[3])&&idxPattern.test(p[4])&&/^\d{1,3}$/.test(p[5])&&/^\d{1,4}$/.test(p[6])){
    const hash=p[3],idx=+p[4],season=+p[5],episode=+p[6];
    let s=session;
    if(!s||s.hash!==hash||s.index!==idx||s.season!==season||s.episode!==episode||s.state==="error"&&Date.now()-s.t>100000)s=start(hash,idx,season,episode);
    if(s.state==="ready")return json(res,200,{state:"ready",ticket:s.id,filename:s.name,direct:/\.(mp4|m4v)$/i.test(s.name)});
    if(s.state==="error")return json(res,200,{state:"error",message:"Metadados indisponíveis ou arquivo não localizado"});
    return json(res,202,{state:"waiting"});
  }
  const s=session;
  if(p[2]!=="play"||!s||p[3]!==s.id||s.state!=="ready")return json(res,404,{error:"session"});
  s.t=Date.now();
  const media="/"+s.hash+"/"+s.fileIdx;
  if(p.length===5&&p[4]==="direct")return forward(req,res,media,false);
  const tail=p.slice(4).join("/");
  if(!pathPattern.test(tail))return json(res,404,{error:"route"});
  const query=new URLSearchParams({mediaURL:engine+media,maxAudioChannels:"2",maxWidth:"1280"});
  query.append("videoCodecs","h264");query.append("audioCodecs","aac");
  return forward(req,res,"/hlsv2/"+s.id+"/"+tail+"?"+query.toString(),tail.endsWith(".m3u8"));
});
server.listen(port,"0.0.0.0");
setInterval(()=>{if(session&&Date.now()-session.t>20*60*1000){remove(session);session=null}},60000).unref();
