const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { randomUUID, timingSafeEqual } = require('crypto');
const PORT = process.env.PORT || 8080, ROOT = __dirname, MAX_PLAYERS = 10, LIMIT = 118;
const rooms = new Map(), now = () => Date.now();
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json'};
const server = http.createServer((req,res) => {
  let u = decodeURIComponent((req.url || '/').split('?')[0]); if (u === '/') u = '/index.html';
  const file = path.resolve(ROOT, '.' + u);
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file,(e,b)=>{ if(e){res.writeHead(404);return res.end('Not found');} res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(b); });
});
const wss = new WebSocketServer({server});
const send = (ws,m)=>{if(ws.readyState===1)ws.send(JSON.stringify(m));};
const broadcast = (r,m,except=null)=>{const s=JSON.stringify(m);for(const p of r.players.values())if(p.ws&&p.ws!==except&&p.ws.readyState===1)p.ws.send(s);};
const roster = r=>[...r.players.values()].map(p=>({id:p.id,name:p.name,host:!p.isBot&&[...r.players.values()].find(q=>!q.isBot)?.id===p.id,isBot:!!p.isBot}));
const players = r=>[...r.players.values()].map(p=>({id:p.id,name:p.name,x:p.x,y:p.y,z:p.z,yaw:p.yaw,hp:p.hp,alive:p.alive,landed:p.landed,isBot:!!p.isBot}));
const snapshot = r=>({type:'state',players:players(r),zone:r.zone,phase:r.phase,endsAt:r.endsAt,dropEndsAt:r.dropEndsAt});
function code(){let s;do{s=Math.random().toString(36).slice(2,7).toUpperCase();}while(rooms.has(s));return s;}
function createRoom(capacity=10){const id=code(),r={id,capacity:Math.max(2,Math.min(MAX_PLAYERS,Number(capacity)||10)),players:new Map(),phase:'waiting',zone:{x:0,z:0,r:104},dropEndsAt:0,endsAt:0,lastTick:now(),botTick:0};rooms.set(id,r);return r;}
function finish(r){if(r.phase==='finished')return;r.phase='finished';const alive=[...r.players.values()].filter(p=>p.alive);const ranking=[...r.players.values()].sort((a,b)=>Number(b.alive)-Number(a.alive)||b.hp-a.hp||(a.joinedAt||0)-(b.joinedAt||0)).map((p,i)=>({id:p.id,name:p.name,rank:i+1,alive:p.alive,hp:p.hp,isBot:!!p.isBot}));broadcast(r,{type:'finished',winner:alive.sort((a,b)=>b.hp-a.hp)[0]?.name||null,ranking});}
function checkFinish(r){if(r.phase==='survival'&&[...r.players.values()].filter(p=>p.alive).length<=1)finish(r);}
function leave(ws){if(!ws.roomId)return;const r=rooms.get(ws.roomId);ws.roomId=null;if(!r)return;const p=r.players.get(ws.playerId);if(p){r.players.delete(p.id);broadcast(r,{type:'left',id:p.id,name:p.name});}if(!r.players.size){rooms.delete(r.id);return;}broadcast(r,{type:'roster',players:roster(r)});checkFinish(r);}
function start(r){
 if(r.phase!=='waiting'||!r.players.size)return;
 const humans=[...r.players.values()].filter(p=>!p.isBot);
 if(humans.length===1){
  const names=['Ranger','Viper','Falcon','Wolf','Echo','Nova','Ghost','Raven','Blaze'];
  let n=0;while(r.players.size<r.capacity){const id=`BOT-${r.id}-${n+1}`;r.players.set(id,{id,ws:null,name:`${names[n%names.length]}-${n+1}`,isBot:true,x:0,y:0,z:0,yaw:0,hp:100,alive:true,landed:false,joinedAt:now()+n,botThink:0,botTargetX:0,botTargetZ:0,aggression:.25+Math.random()*.45});n++;}
 }
 r.phase='drop';const t=now();r.dropEndsAt=t+18000;r.endsAt=t+228000;r.lastTick=t;r.botTick=t;r.zone={x:0,z:0,r:104};let i=0,n=r.players.size;
 for(const p of r.players.values()){p.x=-82;p.y=76;p.z=(i++-(n-1)/2)*4.5;p.yaw=Math.PI/2;p.hp=100;p.alive=true;p.landed=false;}
 broadcast(r,{type:'started',state:snapshot(r)});
}
wss.on('connection',ws=>{ws.playerId=randomUUID();ws.roomId=null;ws.authed=false;ws.on('message',buf=>{let m;try{m=JSON.parse(buf.toString());}catch{return;}
  if(!ws.authed){if(m.type!=='auth')return;ws.authed=true;send(ws,{type:'auth_ok',id:ws.playerId});return;}
  if(m.type==='create'||m.type==='join'){if(ws.roomId)leave(ws);let r=m.type==='create'?createRoom(m.capacity):rooms.get(String(m.code||'').toUpperCase().replace(/[^A-Z0-9]/g,''));if(!r)return send(ws,{type:'error',message:'방 코드를 찾을 수 없습니다.'});if(r.phase!=='waiting')return send(ws,{type:'error',message:'이미 시작된 방입니다.'});if(r.players.size>=r.capacity)return send(ws,{type:'error',message:`방 인원이 가득 찼습니다. (최대 ${r.capacity}명)`});const name=String(m.name||'Player').replace(/[<>]/g,'').trim().slice(0,14)||'Player';const p={id:ws.playerId,ws,name,x:0,y:0,z:0,yaw:0,hp:100,alive:true,landed:false,joinedAt:now(),lastUpdate:0};r.players.set(p.id,p);ws.roomId=r.id;send(ws,{type:'joined',id:p.id,code:r.id,host:r.players.size===1,capacity:r.capacity,players:roster(r)});broadcast(r,{type:'roster',players:roster(r)});return;}
  const r=rooms.get(ws.roomId);if(!r)return;const p=r.players.get(ws.playerId);if(!p)return;
  if(m.type==='start'){if([...r.players.keys()][0]===p.id)start(r);return;}
  if(m.type==='move'&&p.alive&&(r.phase==='drop'||r.phase==='survival')){const x=+m.x,y=+m.y,z=+m.z,yaw=+m.yaw;if(![x,y,z,yaw].every(Number.isFinite)||now()-p.lastUpdate<35)return;p.lastUpdate=now();p.x=Math.max(-LIMIT,Math.min(LIMIT,x));p.z=Math.max(-LIMIT,Math.min(LIMIT,z));p.y=r.phase==='drop'?Math.max(0,Math.min(90,y)):0;p.yaw=yaw;if(r.phase==='survival')p.landed=true;broadcast(r,{type:'move',id:p.id,x:p.x,y:p.y,z:p.z,yaw:p.yaw,landed:p.landed},ws);}
 });ws.on('close',()=>leave(ws));});
setInterval(()=>{for(const r of rooms.values()){if(r.phase==='drop'&&now()>=r.dropEndsAt){r.phase='survival';for(const p of r.players.values()){p.y=0;p.landed=true;}broadcast(r,{type:'phase',phase:'survival',state:snapshot(r)});}if(r.phase!=='survival')continue;
  // Server-authoritative lightweight AI: bots steer toward safety, wander, and occasionally jump direction.
  if(now()-r.botTick>=250){const dt=Math.min(.5,(now()-r.botTick)/1000);r.botTick=now();
   const humans=[...r.players.values()].filter(p=>!p.isBot&&p.alive);
   for(const b of r.players.values()){if(!b.isBot||!b.alive)continue;
    if(now()>=b.botThink){b.botThink=now()+1200+Math.random()*1800;
     const dist=Math.hypot(b.x-r.zone.x,b.z-r.zone.z);
     if(dist>r.zone.r-12){const a=Math.atan2(r.zone.x-b.x,r.zone.z-b.z);b.botTargetX=b.x+Math.sin(a)*30;b.botTargetZ=b.z+Math.cos(a)*30;}
     else if(humans.length&&Math.random()<b.aggression*.45){const target=humans[Math.floor(Math.random()*humans.length)];b.botTargetX=target.x+(Math.random()-.5)*24;b.botTargetZ=target.z+(Math.random()-.5)*24;}
     else{const a=Math.random()*Math.PI*2,d=12+Math.random()*34;b.botTargetX=b.x+Math.sin(a)*d;b.botTargetZ=b.z+Math.cos(a)*d;}
    }
    let dx=b.botTargetX-b.x,dz=b.botTargetZ-b.z,d=Math.hypot(dx,dz);
    if(d>1.5){const step=Math.min(d,3.2*dt);b.x=Math.max(-LIMIT,Math.min(LIMIT,b.x+dx/d*step));b.z=Math.max(-LIMIT,Math.min(LIMIT,b.z+dz/d*step));b.yaw=Math.atan2(dx,dz);}
    b.y=0;b.landed=true;
   }
   broadcast(r,{type:'bot_positions',players:[...r.players.values()].filter(p=>p.isBot).map(p=>({id:p.id,name:p.name,x:p.x,y:p.y,z:p.z,yaw:p.yaw,hp:p.hp,alive:p.alive,landed:p.landed}))});
  }
  const elapsed=now()-r.dropEndsAt,rad=Math.max(18,104-Math.max(0,elapsed)/2600);r.zone={x:0,z:0,r:rad};if(now()-r.lastTick>=1000){r.lastTick=now();for(const p of r.players.values()){if(!p.alive)continue;if(Math.hypot(p.x,p.z)>rad){p.hp=Math.max(0,p.hp-7);if(!p.hp){p.alive=false;broadcast(r,{type:'eliminated',id:p.id,name:p.name,reason:'안전 구역 이탈'});}}}broadcast(r,{type:'health',players:players(r)});checkFinish(r);}broadcast(r,{type:'zone',zone:r.zone});if(now()>r.endsAt)finish(r);}},250);
server.listen(PORT,()=>{console.log(`LAST ISLAND server listening on ${PORT}`);});
