const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { randomUUID, timingSafeEqual } = require('crypto');
const PORT = process.env.PORT || 8080, ROOT = __dirname, MAX_PLAYERS = 10, LIMIT = 118;
// 기본 초대 코드: 배포 환경 변수가 없어도 ISLAND-7291로 접속 가능
// 운영자가 Render 등의 환경 변수 INVITE_CODE를 지정하면 해당 값이 우선 적용됩니다.
const INVITE_CODE = String(process.env.INVITE_CODE || 'ISLAND-7291').trim();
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
const broadcast = (r,m,except=null)=>{const s=JSON.stringify(m);for(const p of r.players.values())if(p.ws!==except&&p.ws.readyState===1)p.ws.send(s);};
const roster = r=>[...r.players.values()].map(p=>({id:p.id,name:p.name,host:[...r.players.keys()][0]===p.id}));
const players = r=>[...r.players.values()].map(p=>({id:p.id,name:p.name,x:p.x,y:p.y,z:p.z,yaw:p.yaw,hp:p.hp,alive:p.alive,landed:p.landed}));
const snapshot = r=>({type:'state',players:players(r),zone:r.zone,phase:r.phase,endsAt:r.endsAt,dropEndsAt:r.dropEndsAt});
function code(){let s;do{s=Math.random().toString(36).slice(2,7).toUpperCase();}while(rooms.has(s));return s;}
function createRoom(){const id=code(),r={id,players:new Map(),phase:'waiting',zone:{x:0,z:0,r:104},dropEndsAt:0,endsAt:0,lastTick:now()};rooms.set(id,r);return r;}
function finish(r){if(r.phase==='finished')return;r.phase='finished';const alive=[...r.players.values()].filter(p=>p.alive);const ranking=[...r.players.values()].sort((a,b)=>Number(b.alive)-Number(a.alive)||b.hp-a.hp||a.joinedAt-b.joinedAt).map((p,i)=>({id:p.id,name:p.name,rank:i+1,alive:p.alive,hp:p.hp}));broadcast(r,{type:'finished',winner:alive.sort((a,b)=>b.hp-a.hp)[0]?.name||null,ranking});}
function checkFinish(r){if(r.phase==='survival'&&[...r.players.values()].filter(p=>p.alive).length<=1)finish(r);}
function leave(ws){if(!ws.roomId)return;const r=rooms.get(ws.roomId);ws.roomId=null;if(!r)return;const p=r.players.get(ws.playerId);if(p){r.players.delete(p.id);broadcast(r,{type:'left',id:p.id,name:p.name});}if(!r.players.size){rooms.delete(r.id);return;}broadcast(r,{type:'roster',players:roster(r)});checkFinish(r);}
function start(r){if(r.phase!=='waiting'||!r.players.size)return;r.phase='drop';const t=now();r.dropEndsAt=t+18000;r.endsAt=t+228000;r.lastTick=t;r.zone={x:0,z:0,r:104};let i=0,n=r.players.size;for(const p of r.players.values()){p.x=-82;p.y=76;p.z=(i++-(n-1)/2)*4.5;p.yaw=Math.PI/2;p.hp=100;p.alive=true;p.landed=false;}broadcast(r,{type:'started',state:snapshot(r)});}
wss.on('connection',ws=>{ws.playerId=randomUUID();ws.roomId=null;ws.authed=false;ws.on('message',buf=>{let m;try{m=JSON.parse(buf.toString());}catch{return;}
  if(!ws.authed){if(m.type!=='auth')return;const supplied=String(m.code||'').trim();const a=Buffer.from(supplied),b=Buffer.from(INVITE_CODE);const valid=!!INVITE_CODE&&a.length===b.length&&timingSafeEqual(a,b);if(!valid){send(ws,{type:'auth_error',message:INVITE_CODE?'초대 코드가 올바르지 않습니다.':'서버 초대 코드가 설정되지 않았습니다.'});ws.close(1008,'Invite code required');return;}ws.authed=true;send(ws,{type:'auth_ok',id:ws.playerId});return;}
  if(m.type==='create'||m.type==='join'){if(ws.roomId)leave(ws);let r=m.type==='create'?createRoom():rooms.get(String(m.code||'').toUpperCase().replace(/[^A-Z0-9]/g,''));if(!r)return send(ws,{type:'error',message:'방 코드를 찾을 수 없습니다.'});if(r.phase!=='waiting')return send(ws,{type:'error',message:'이미 시작된 방입니다.'});if(r.players.size>=MAX_PLAYERS)return send(ws,{type:'error',message:'방 인원이 가득 찼습니다.'});const name=String(m.name||'Player').replace(/[<>]/g,'').trim().slice(0,14)||'Player';const p={id:ws.playerId,ws,name,x:0,y:0,z:0,yaw:0,hp:100,alive:true,landed:false,joinedAt:now(),lastUpdate:0};r.players.set(p.id,p);ws.roomId=r.id;send(ws,{type:'joined',id:p.id,code:r.id,host:r.players.size===1,players:roster(r)});broadcast(r,{type:'roster',players:roster(r)});return;}
  const r=rooms.get(ws.roomId);if(!r)return;const p=r.players.get(ws.playerId);if(!p)return;
  if(m.type==='start'){if([...r.players.keys()][0]===p.id)start(r);return;}
  if(m.type==='move'&&p.alive&&(r.phase==='drop'||r.phase==='survival')){const x=+m.x,y=+m.y,z=+m.z,yaw=+m.yaw;if(![x,y,z,yaw].every(Number.isFinite)||now()-p.lastUpdate<35)return;p.lastUpdate=now();p.x=Math.max(-LIMIT,Math.min(LIMIT,x));p.z=Math.max(-LIMIT,Math.min(LIMIT,z));p.y=r.phase==='drop'?Math.max(0,Math.min(90,y)):0;p.yaw=yaw;if(r.phase==='survival')p.landed=true;broadcast(r,{type:'move',id:p.id,x:p.x,y:p.y,z:p.z,yaw:p.yaw,landed:p.landed},ws);}
 });ws.on('close',()=>leave(ws));});
setInterval(()=>{for(const r of rooms.values()){if(r.phase==='drop'&&now()>=r.dropEndsAt){r.phase='survival';for(const p of r.players.values()){p.y=0;p.landed=true;}broadcast(r,{type:'phase',phase:'survival',state:snapshot(r)});}if(r.phase!=='survival')continue;const elapsed=now()-r.dropEndsAt,rad=Math.max(18,104-Math.max(0,elapsed)/2600);r.zone={x:0,z:0,r:rad};if(now()-r.lastTick>=1000){r.lastTick=now();for(const p of r.players.values()){if(!p.alive)continue;if(Math.hypot(p.x,p.z)>rad){p.hp=Math.max(0,p.hp-7);if(!p.hp){p.alive=false;broadcast(r,{type:'eliminated',id:p.id,name:p.name,reason:'안전 구역 이탈'});}}}broadcast(r,{type:'health',players:players(r)});checkFinish(r);}broadcast(r,{type:'zone',zone:r.zone});if(now()>r.endsAt)finish(r);}},250);
server.listen(PORT,()=>{console.log(`LAST ISLAND server listening on ${PORT}`);if(!INVITE_CODE)console.error('WARNING: Set the INVITE_CODE environment variable. All game access will be denied until it is set.');});
