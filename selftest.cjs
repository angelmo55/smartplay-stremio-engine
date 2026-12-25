'use strict';
// One-time, bounded, local-only smoke test with an original silent video.
// Does not fetch third-party media. Tracker and seeder listen on loopback.
const net=require('node:net'),http=require('node:http'),crypto=require('node:crypto'),fs=require('node:fs');
const sha1=b=>crypto.createHash('sha1').update(b).digest();
const sha256=b=>crypto.createHash('sha256').update(b).digest('hex');
function enc(x){if(Buffer.isBuffer(x))return Buffer.concat([Buffer.from(x.length+':'),x]);if(typeof x==='string')return enc(Buffer.from(x));if(Number.isInteger(x))return Buffer.from('i'+x+'e');return Buffer.concat([Buffer.from('d'),...Object.keys(x).sort().flatMap(k=>[enc(k),enc(x[k])]),Buffer.from('e')])}
function listen(s){return new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',()=>resolve(s.address().port))})}
function msg(id,payload=Buffer.alloc(0)){let h=Buffer.alloc(5);h.writeUInt32BE(payload.length+1);h[4]=id;return Buffer.concat([h,payload])}
module.exports=async function run(){
 const data=fs.readFileSync('/srv/smartplay-silent-fixture.mp4'),pieceLength=16384,pieces=[];
 for(let i=0;i<data.length;i+=pieceLength)pieces.push(sha1(data.subarray(i,i+pieceLength)));
 const info={length:data.length,name:'smartplay-silent-fixture.mp4','piece length':pieceLength,pieces:Buffer.concat(pieces)};
 const hash=sha1(enc(info)),hex=hash.toString('hex'),sockets=new Set();
 let requests=0,trackerHits=0;
 const seed=net.createServer(sock=>{
  sockets.add(sock);sock.on('close',()=>sockets.delete(sock));sock.on('error',()=>{});sock.setTimeout(45000,()=>sock.destroy());
  let buf=Buffer.alloc(0),handshake=false;
  sock.on('data',chunk=>{
   buf=Buffer.concat([buf,chunk]);
   if(!handshake){
    if(buf.length<68)return;
    if(buf[0]!==19||!buf.subarray(28,48).equals(hash))return sock.destroy();
    const h=Buffer.concat([Buffer.from([19]),Buffer.from('BitTorrent protocol'),Buffer.alloc(8),hash,Buffer.from('-SPTEST-123456789012')]);sock.write(h);
    const bits=Buffer.alloc(Math.ceil(pieces.length/8));for(let i=0;i<pieces.length;i++)bits[Math.floor(i/8)]|=128>>(i%8);
    sock.write(msg(5,bits));sock.write(msg(1));buf=buf.subarray(68);handshake=true;
   }
   while(buf.length>=4){
    const len=buf.readUInt32BE(0);if(len>65536)return sock.destroy();if(buf.length<len+4)return;
    if(len===13&&buf[4]===6){
     const i=buf.readUInt32BE(5),begin=buf.readUInt32BE(9),n=buf.readUInt32BE(13),offset=i*pieceLength+begin;
     if(i>=pieces.length||begin+n>pieceLength||n===0||n>16384||offset+n>data.length)return sock.destroy();
     let payload=Buffer.alloc(8);payload.writeUInt32BE(i);payload.writeUInt32BE(begin,4);requests++;sock.write(msg(7,Buffer.concat([payload,data.subarray(offset,offset+n)])));
    }
    buf=buf.subarray(len+4);
   }
  });
 });
 let tracker,peerPort,trackerPort;
 const base='http://127.0.0.1:11470';
 const req=(p,o={},timeout=18000)=>fetch(base+p,{...o,signal:AbortSignal.timeout(timeout)});
 try{
  peerPort=await listen(seed);
  tracker=http.createServer((q,r)=>{trackerHits++;const peer=Buffer.from([127,0,0,1,peerPort>>8,peerPort&255]);r.end(enc({interval:15,complete:1,incomplete:0,peers:peer}))});
  trackerPort=await listen(tracker);
  const announce='http://127.0.0.1:'+trackerPort+'/announce';
  const torrent=enc({announce,info});
  const opened=await req('/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({blob:torrent.toString('hex')})},15000);
  if(!opened.ok)throw Error('create '+opened.status);
  const result=await req('/'+hex+'/0',{},25000);
  if(!result.ok)throw Error('stream '+result.status);
  const downloaded=Buffer.from(await result.arrayBuffer());
  if(!downloaded.equals(data)||requests<1)throw Error('torrent bytes do not match');
  const range=await req('/'+hex+'/0',{headers:{range:'bytes=0-127'}},10000);
  if(range.status!==206||!Buffer.from(await range.arrayBuffer()).equals(data.subarray(0,128)))throw Error('range verification failed');
  const params=new URLSearchParams({mediaURL:base+'/'+hex+'/0',maxAudioChannels:'2',videoCodecs:'h264',audioCodecs:'aac',maxWidth:'320'});
  let hls=false;
  try{const master=await req('/hlsv2/smartplay-selftest/master.m3u8?'+params,{},20000);const text=await master.text();hls=master.ok&&text.includes('#EXTM3U')}catch{}
  return {status:'passed',torrentBytes:downloaded.length,sha256:sha256(downloaded),peerRequests:requests,trackerHits,range:true,hlsPlaylist:hls};
 }catch(e){return {status:'failed',detail:String(e.message).slice(0,120),peerRequests:requests,trackerHits}}
 finally{
  req('/hlsv2/smartplay-selftest/destroy').catch(()=>{});req('/'+hex+'/remove').catch(()=>{});
  for(const sock of sockets)sock.destroy();seed.close();if(tracker)tracker.close();
 }
};
