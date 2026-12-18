const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { randomUUID, timingSafeEqual } = require('crypto');
const PORT = process.env.PORT || 8080, ROOT = __dirname, MAX_PLAYERS = 10, LIMIT = 118;
const INVITE_CODE = String(process.env.INVITE_CODE || '').trim();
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
const snapshot = r=>({type:'state',players:players(r),zone:r.zone,phase:r.phase,endsAt:r.endsAt,dropEndsAt:r.dropEndsAt,boxes:r.boxes||[]});
const BOX_SPOTS=[[-105,-100],[-92,-82],[-76,-48],[-58,-18],[-25,-88],[18,-104],[45,-92],[72,-70],[96,-12],[78,72],[28,94],[-38,82],[-88,48],[4,22],[48,5],[-8,-42],[104,42],[-105,-8],[-54,56],[62,42],[12,-58],[88,96],[-96,-102],[0,102],[-112,8],[110,-88],[-30,5],[36,58],[-68,-98],[68,-35]];
const RARITIES={common:{label:'일반',mult:1,color:0xb7c0c5,weight:42},uncommon:{label:'고급',mult:1.2,color:0x54d47a,weight:28},rare:{label:'희귀',mult:1.45,color:0x49a7ff,weight:17},epic:{label:'영웅',mult:1.75,color:0xb36aff,weight:9},legendary:{label:'전설',mult:2.15,color:0xffb52e,weight:4}};
const WEAPONS={pistol:{name:'권총',damage:22,range:48,rate:420,ammo:12},shotgun:{name:'산탄총',damage:48,range:23,rate:850,ammo:6},rifle:{name:'돌격소총',damage:19,range:78,rate:135,ammo:30},sniper:{name:'저격소총',damage:72,range:110,rate:1150,ammo:5}};
function rollRarity(){let n=Math.random()*100;for(const [k,v] of Object.entries(RARITIES)){n-=v.weight;if(n<=0)return k;}return 'common';}
function newInventory(){return {weapon:null,weaponRarity:null,ammo:0,helmet:null,vest:null,armor:0,medkits:0};}
function armorTotal(inv){return (inv.helmet?.defense||0)+(inv.vest?.defense||0);}
function absorbArmor(inv,raw){let blocked=Math.min(armorTotal(inv||{}),raw*.65),wear=Math.round(blocked*.55);for(const slot of ['vest','helmet']){if(!inv?.[slot]||wear<=0)continue;const loss=Math.min(inv[slot].defense,wear);inv[slot].defense-=loss;wear-=loss;if(inv[slot].defense<=0)inv[slot]=null;}if(inv)inv.armor=armorTotal(inv);return blocked;}
function weaponStats(inv){const base=WEAPONS[inv?.weapon];if(!base)return null;const mult=RARITIES[inv.weaponRarity||'common'].mult;return {...base,damage:Math.round(base.damage*mult)};}
function inventoryMsg(p){return {type:'inventory',inventory:p.inventory||newInventory()};}
function giveLoot(p,boxRarity=null){const inv=p.inventory||(p.inventory=newInventory()),rarity=boxRarity||rollRarity(),tier=RARITIES[rarity],items=['pistol','shotgun','rifle','sniper','helmet','vest','medkit','ammo'];const weights=[9,10,15,7,15,18,12,14];let n=Math.random()*weights.reduce((a,b)=>a+b,0),item=items[0];for(let i=0;i<items.length;i++){n-=weights[i];if(n<=0){item=items[i];break;}}
 if(WEAPONS[item]){const old=RARITIES[inv.weaponRarity||'common'].mult;if(!inv.weapon||tier.mult>old||Math.random()<.18){inv.weapon=item;inv.weaponRarity=rarity;}inv.ammo+=Math.round(WEAPONS[item].ammo*(.75+tier.mult*.25));return `${tier.label} ${WEAPONS[item].name} 획득 (공격력 x${tier.mult})`;}
 if(item==='helmet'||item==='vest'){const defense=Math.round((item==='helmet'?16:24)*tier.mult),old=inv[item]?.defense||0;if(defense>old)inv[item]={rarity,defense};inv.armor=armorTotal(inv);return `${tier.label} ${item==='helmet'?'헬멧':'방탄 조끼'} · 방어력 ${defense}`;}
 if(item==='medkit'){inv.medkits=Math.min(4,inv.medkits+1);return `${tier.label} 구급상자 획득`;}
 inv.ammo+=Math.round(18*tier.mult);return `${tier.label} 탄약 +${Math.round(18*tier.mult)}`;
}
function code(){let s;do{s=Math.random().toString(36).slice(2,7).toUpperCase();}while(rooms.has(s));return s;}
function createRoom(capacity=10){const id=code(),r={id,capacity:Math.max(2,Math.min(MAX_PLAYERS,Number(capacity)||10)),players:new Map(),phase:'waiting',zone:{x:0,z:0,r:104},dropEndsAt:0,endsAt:0,lastTick:now(),botTick:0,boxes:[]};rooms.set(id,r);return r;}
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
 r.phase='drop';const t=now();r.dropEndsAt=t+18000;r.endsAt=t+228000;r.lastTick=t;r.botTick=t;r.zone={x:0,z:0,r:104};
 // Give every human and AI a distinct, randomized aerial drop point across the island.
 const used=[];const spawnPoints=[...r.players.values()];
 for(let i=0;i<spawnPoints.length;i++){
  const p=spawnPoints[i];let x=0,z=0,ok=false;
  for(let attempt=0;attempt<180;attempt++){
   const a=Math.random()*Math.PI*2,rad=54+Math.random()*43;
   x=Math.cos(a)*rad;z=Math.sin(a)*rad;
   if(Math.abs(x)>112||Math.abs(z)>112)continue;
   if(used.every(q=>Math.hypot(q.x-x,q.z-z)>=19)){ok=true;break;}
  }
  if(!ok){const a=(i/Math.max(1,spawnPoints.length))*Math.PI*2;x=Math.cos(a)*78;z=Math.sin(a)*78;}
  used.push({x,z});p.x=x;p.y=82+Math.random()*16;p.z=z;p.yaw=Math.atan2(-x,-z);p.hp=100;p.alive=true;p.landed=false;p.inventory=newInventory();p.lastShot=0;
 }
 r.boxes=BOX_SPOTS.map((v,i)=>({id:`${r.id}-CRATE-${i}`,x:v[0],z:v[1],opened:false,rarity:rollRarity()}));broadcast(r,{type:'started',state:snapshot(r)});
}
wss.on('connection',ws=>{ws.playerId=randomUUID();ws.roomId=null;ws.authed=false;ws.on('message',buf=>{let m;try{m=JSON.parse(buf.toString());}catch{return;}
  if(!ws.authed){if(m.type!=='auth')return;const supplied=String(m.code||'').trim();const a=Buffer.from(supplied),b=Buffer.from(INVITE_CODE);const valid=!!INVITE_CODE&&a.length===b.length&&timingSafeEqual(a,b);if(!valid){send(ws,{type:'auth_error',message:INVITE_CODE?'초대 코드가 올바르지 않습니다.':'서버 초대 코드가 설정되지 않았습니다.'});ws.close(1008,'Invite code required');return;}ws.authed=true;send(ws,{type:'auth_ok',id:ws.playerId});return;}
  if(m.type==='create'||m.type==='join'){if(ws.roomId)leave(ws);let r=m.type==='create'?createRoom(m.capacity):rooms.get(String(m.code||'').toUpperCase().replace(/[^A-Z0-9]/g,''));if(!r)return send(ws,{type:'error',message:'방 코드를 찾을 수 없습니다.'});if(r.phase!=='waiting')return send(ws,{type:'error',message:'이미 시작된 방입니다.'});if(r.players.size>=r.capacity)return send(ws,{type:'error',message:`방 인원이 가득 찼습니다. (최대 ${r.capacity}명)`});const name=String(m.name||'Player').replace(/[<>]/g,'').trim().slice(0,14)||'Player';const p={id:ws.playerId,ws,name,x:0,y:0,z:0,yaw:0,hp:100,alive:true,landed:false,joinedAt:now(),lastUpdate:0};r.players.set(p.id,p);ws.roomId=r.id;send(ws,{type:'joined',id:p.id,code:r.id,host:r.players.size===1,capacity:r.capacity,players:roster(r)});broadcast(r,{type:'roster',players:roster(r)});return;}
  const r=rooms.get(ws.roomId);if(!r)return;const p=r.players.get(ws.playerId);if(!p)return;
  if(m.type==='start'){if([...r.players.keys()][0]===p.id)start(r);return;}
  if(m.type==='loot'&&p.alive&&r.phase==='survival'){const box=r.boxes.find(b=>b.id===m.id);if(!box||box.opened||Math.hypot(p.x-box.x,p.z-box.z)>5.5)return;box.opened=true;const result=giveLoot(p,box.rarity);send(ws,{type:'loot_result',message:result});send(ws,inventoryMsg(p));broadcast(r,{type:'box_opened',id:box.id});return;}
  if(m.type==='heal'&&p.alive&&r.phase==='survival'){if(p.inventory?.medkits>0&&p.hp<100){p.inventory.medkits--;p.hp=Math.min(100,p.hp+45);send(ws,inventoryMsg(p));broadcast(r,{type:'health',players:players(r)});}return;}
  if(m.type==='fire'&&p.alive&&r.phase==='survival'){const inv=p.inventory||newInventory(),weapon=WEAPONS[inv.weapon];if(!weapon||inv.ammo<=0||now()-p.lastShot<weapon.rate)return;p.lastShot=now();inv.ammo--;const dir=Math.atan2(+m.dx||0,+m.dz||1);let target=null,best=Infinity;for(const q of r.players.values()){if(q.id===p.id||!q.alive)continue;const dx=q.x-p.x,dz=q.z-p.z,d=Math.hypot(dx,dz);if(d>weapon.range||d<1)continue;const aim=Math.atan2(dx,dz),delta=Math.atan2(Math.sin(aim-dir),Math.cos(aim-dir));if(Math.abs(delta)<(inv.weapon==='shotgun'?.22:.105)&&d<best){best=d;target=q;}}if(target){const raw=weapon.damage*(inv.weapon==='shotgun'?.78:1),blocked=Math.min(target.inventory?.armor||0,raw*.65),damage=Math.max(1,Math.round(raw-blocked));if(target.inventory)target.inventory.armor=Math.max(0,target.inventory.armor-Math.round(blocked*.55));target.hp=Math.max(0,target.hp-damage);broadcast(r,{type:'hit',attacker:p.name,target:target.name,damage,remaining:target.hp});if(!target.hp){target.alive=false;broadcast(r,{type:'eliminated',id:target.id,name:target.name,reason:`${p.name}에게 탈락`});}if(target.ws)send(target.ws,inventoryMsg(target));broadcast(r,{type:'health',players:players(r)});checkFinish(r);}send(ws,inventoryMsg(p));return;}
  if(m.type==='move'&&p.alive&&(r.phase==='drop'||r.phase==='survival')){const x=+m.x,y=+m.y,z=+m.z,yaw=+m.yaw;if(![x,y,z,yaw].every(Number.isFinite)||now()-p.lastUpdate<35)return;p.lastUpdate=now();p.x=Math.max(-LIMIT,Math.min(LIMIT,x));p.z=Math.max(-LIMIT,Math.min(LIMIT,z));p.y=r.phase==='drop'?Math.max(0,Math.min(90,y)):0;p.yaw=yaw;if(r.phase==='survival')p.landed=true;broadcast(r,{type:'move',id:p.id,x:p.x,y:p.y,z:p.z,yaw:p.yaw,landed:p.landed},ws);}
 });ws.on('close',()=>leave(ws));});
setInterval(()=>{for(const r of rooms.values()){if(r.phase==='drop'&&now()>=r.dropEndsAt){r.phase='survival';for(const p of r.players.values()){p.y=0;p.landed=true;}broadcast(r,{type:'phase',phase:'survival',state:snapshot(r)});}if(r.phase!=='survival')continue;
  // Server-authoritative lightweight AI: bots steer toward safety, wander, and occasionally jump direction.
  if(now()-r.botTick>=250){const dt=Math.min(.5,(now()-r.botTick)/1000);r.botTick=now();
   const humans=[...r.players.values()].filter(p=>!p.isBot&&p.alive);
   for(const b of r.players.values()){if(!b.isBot||!b.alive)continue;
    b.inventory=b.inventory||newInventory();
    if(!b.inventory.weapon||b.inventory.ammo<1||!b.inventory.helmet||!b.inventory.vest){const crate=r.boxes.find(c=>!c.opened&&Math.hypot(c.x-b.x,c.z-b.z)<5);if(crate){crate.opened=true;giveLoot(b,crate.rarity);broadcast(r,{type:'box_opened',id:crate.id});}}
    if(b.inventory.weapon&&b.inventory.ammo>0&&now()-(b.lastShot||0)>(weaponStats(b.inventory)?.rate||500)){const botWeapon=weaponStats(b.inventory);const target=[...r.players.values()].filter(h=>h.id!==b.id&&h.alive&&Math.hypot(h.x-b.x,h.z-b.z)<botWeapon.range).sort((a,c)=>Math.hypot(a.x-b.x,a.z-b.z)-Math.hypot(c.x-b.x,c.z-b.z))[0];if(target){const dx=target.x-b.x,dz=target.z-b.z,d=Math.hypot(dx,dz);if(d>0&&Math.abs(Math.atan2(Math.sin(Math.atan2(dx,dz)-b.yaw),Math.cos(Math.atan2(dx,dz)-b.yaw)))<.16){b.lastShot=now();b.inventory.ammo--;const raw=botWeapon.damage*.55,blocked=absorbArmor(target.inventory||newInventory(),raw);target.hp=Math.max(0,target.hp-Math.max(1,Math.round(raw-blocked)));if(target.ws)send(target.ws,inventoryMsg(target));if(!target.hp){target.alive=false;broadcast(r,{type:'eliminated',id:target.id,name:target.name,reason:`${b.name}에게 탈락`});}broadcast(r,{type:'health',players:players(r)});checkFinish(r);}}}
    if(now()>=b.botThink){b.botThink=now()+1200+Math.random()*1800;
     const dist=Math.hypot(b.x-r.zone.x,b.z-r.zone.z);
     const needsLoot=!b.inventory.weapon||b.inventory.ammo<5||!b.inventory.helmet||!b.inventory.vest;const crate=needsLoot?r.boxes.filter(c=>!c.opened).sort((a,c)=>Math.hypot(a.x-b.x,a.z-b.z)-Math.hypot(c.x-b.x,c.z-b.z))[0]:null;
     if(dist>r.zone.r-12){const a=Math.atan2(r.zone.x-b.x,r.zone.z-b.z);b.botTargetX=b.x+Math.sin(a)*30;b.botTargetZ=b.z+Math.cos(a)*30;}
     else if(crate){b.botTargetX=crate.x;b.botTargetZ=crate.z;}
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
server.listen(PORT,()=>{console.log(`LAST ISLAND server listening on ${PORT}`);if(!INVITE_CODE)console.error('WARNING: Set the INVITE_CODE environment variable. All game access will be denied until it is set.');});
