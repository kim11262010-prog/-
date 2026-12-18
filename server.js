const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { randomUUID } = require('crypto');
const PORT = process.env.PORT || 8080, ROOT = __dirname, MAX_PLAYERS = 10, LIMIT = 118;
const rooms = new Map(), now = () => Date.now();
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json'};
const server = http.createServer((req,res) => {
  let u = decodeURIComponent((req.url || '/').split('?')[0]); if(u==='/healthz'){res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});return res.end(JSON.stringify({ok:true,service:'last-island'}));} if (u === '/') u = '/index.html';
  const file = path.resolve(ROOT, '.' + u);
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file,(e,b)=>{ if(e){res.writeHead(404);return res.end('Not found');} res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(b); });
});
const wss = new WebSocketServer({server});
const send = (ws,m)=>{if(ws.readyState===1)ws.send(JSON.stringify(m));};
const broadcast = (r,m,except=null)=>{const s=JSON.stringify(m);for(const p of r.players.values())if(p.ws&&p.ws!==except&&p.ws.readyState===1)p.ws.send(s);};
const roster = r=>[...r.players.values()].map(p=>({id:p.id,name:p.name,host:!p.isBot&&[...r.players.values()].find(q=>!q.isBot)?.id===p.id,isBot:!!p.isBot}));
const players = r=>[...r.players.values()].map(p=>({id:p.id,name:p.name,x:p.x,y:p.y,z:p.z,yaw:p.yaw,hp:p.hp,alive:p.alive,landed:p.landed,isBot:!!p.isBot,weapon:p.inventory?.weapon||null,weaponRarity:p.inventory?.weaponRarity||null}));
const snapshot = r=>({type:'state',players:players(r),zone:r.zone,phase:r.phase,endsAt:r.endsAt,dropEndsAt:r.dropEndsAt,boxes:r.boxes||[]});

const HOUSE_SPECS=[[-62,-48,10,9,.08],[-48,-42,9,8,-.05],[-33,-54,11,8,.10],[-55,-65,9,10,-.10],[48,36,10,9,.08],[63,45,9,8,-.08],[77,31,10,8,.04],[56,19,9,9,.12],[5,70,10,8,-.10],[18,82,9,8,.06],[32,70,11,9,-.04]];
function houseWallBoxes(){const boxes=[],t=.48,door=1.65;for(const [cx,cz,w,d,rot] of HOUSE_SPECS){const add=(lx,lz,bw,bd)=>{const c=Math.cos(rot),si=Math.sin(rot);boxes.push({x:cx+lx*c+lz*si,z:cz-lx*si+lz*c,w:bw,d:bd,rot});};const side=(w-door)/2;add(-w/2+t/2,0,t,d+.1);add(w/2-t/2,0,t,d+.1);add(0,-d/2+t/2,w,t);add(-(door/2+side/2),d/2-t/2,side,t);add(door/2+side/2,d/2-t/2,side,t);}return boxes;}
const HOUSE_WALLS=houseWallBoxes();
function resolveBuildingCollision(x,z,radius=.46){let px=x,pz=z;for(let pass=0;pass<3;pass++)for(const b of HOUSE_WALLS){const dx=px-b.x,dz=pz-b.z,c=Math.cos(b.rot),si=Math.sin(b.rot),lx=dx*c-dz*si,lz=dx*si+dz*c,hx=b.w/2,hz=b.d/2,qx=Math.max(-hx,Math.min(hx,lx)),qz=Math.max(-hz,Math.min(hz,lz)),ex=lx-qx,ez=lz-qz,dist=Math.hypot(ex,ez);if(dist<radius){let nx,nz,depth;if(dist>1e-5){nx=ex/dist;nz=ez/dist;depth=radius-dist;}else{const ax=hx-Math.abs(lx),az=hz-Math.abs(lz);if(ax<az){nx=lx>=0?1:-1;nz=0;depth=radius+ax;}else{nx=0;nz=lz>=0?1:-1;depth=radius+az;}}const nlx=lx+nx*depth,nlz=lz+nz*depth;px=b.x+nlx*c+nlz*si;pz=b.z-nlx*si+nlz*c;}}
 return {x:px,z:pz};}
function insideHouse(x,z){for(const [cx,cz,w,d,rot] of HOUSE_SPECS){const dx=x-cx,dz=z-cz,c=Math.cos(rot),si=Math.sin(rot),lx=dx*c-dz*si,lz=dx*si+dz*c;if(Math.abs(lx)<w/2-1.1&&Math.abs(lz)<d/2-1.1)return true;}return false;}
function wallBlocksShot(x1,z1,x2,z2){const steps=Math.max(8,Math.ceil(Math.hypot(x2-x1,z2-z1)/1.1));for(let i=1;i<steps;i++){const t=i/steps,x=x1+(x2-x1)*t,z=z1+(z2-z1)*t;for(const b of HOUSE_WALLS){const dx=x-b.x,dz=z-b.z,c=Math.cos(b.rot),si=Math.sin(b.rot),lx=dx*c-dz*si,lz=dx*si+dz*c;if(Math.abs(lx)<b.w/2&&Math.abs(lz)<b.d/2)return true;}}return false;}

const BOX_SPOTS=[[-90,-20],[-88,35],[-78,-55],[-70,68],[-55,-76],[-52,-8],[-45,48],[-35,88],[-25,-90],[-18,-48],[-8,15],[-6,70],[8,-82],[15,45],[24,94],[28,-28],[35,18],[42,-68],[50,56],[58,-12],[60,76],[72,-48],[80,20],[88,-15],[84,45],[-86,-45],[-82,8],[-50,82],[4,95],[95,0]];
const RARITIES={common:{label:'일반',mult:1,color:0xb7c0c5,weight:42},uncommon:{label:'고급',mult:1.2,color:0x54d47a,weight:28},rare:{label:'희귀',mult:1.45,color:0x49a7ff,weight:17},epic:{label:'영웅',mult:1.75,color:0xb36aff,weight:9},legendary:{label:'전설',mult:2.15,color:0xffb52e,weight:4}};
const WEAPONS={pistol:{name:'권총',damage:22,range:48,rate:420,ammo:12},shotgun:{name:'산탄총',damage:48,range:23,rate:850,ammo:6},rifle:{name:'돌격소총',damage:19,range:78,rate:135,ammo:30},sniper:{name:'저격소총',damage:72,range:110,rate:1150,ammo:5}};
function rollRarity(){let n=Math.random()*100;for(const [k,v] of Object.entries(RARITIES)){n-=v.weight;if(n<=0)return k;}return 'common';}
function newInventory(){return {weapon:null,weaponRarity:null,clip:0,ammo:0,helmet:null,vest:null,armor:0,medkits:0};}
function armorTotal(inv){return (inv.helmet?.defense||0)+(inv.vest?.defense||0);}
function absorbArmor(inv,raw){let blocked=Math.min(armorTotal(inv||{}),raw*.65),wear=Math.round(blocked*.55);for(const slot of ['vest','helmet']){if(!inv?.[slot]||wear<=0)continue;const loss=Math.min(inv[slot].defense,wear);inv[slot].defense-=loss;wear-=loss;if(inv[slot].defense<=0)inv[slot]=null;}if(inv)inv.armor=armorTotal(inv);return blocked;}
function weaponStats(inv){const base=WEAPONS[inv?.weapon];if(!base)return null;const mult=RARITIES[inv.weaponRarity||'common'].mult;return {...base,damage:Math.round(base.damage*mult)};}
function inventoryMsg(p){return {type:'inventory',inventory:p.inventory||newInventory()};}
function giveLoot(p,boxRarity=null,guaranteedWeapon=false){const inv=p.inventory||(p.inventory=newInventory()),rarity=boxRarity||rollRarity(),tier=RARITIES[rarity],items=['pistol','shotgun','rifle','sniper','helmet','vest','medkit','ammo'];const weights=[9,10,15,7,15,18,12,14];let item;if(guaranteedWeapon){const choices=['pistol','shotgun','rifle','sniper'];item=choices[Math.floor(Math.random()*choices.length)];}else{let n=Math.random()*weights.reduce((a,b)=>a+b,0);item=items[0];for(let i=0;i<items.length;i++){n-=weights[i];if(n<=0){item=items[i];break;}}}
 if(WEAPONS[item]){const old=RARITIES[inv.weaponRarity||'common'].mult;const equip=!inv.weapon||tier.mult>old||Math.random()<.18;if(equip){inv.weapon=item;inv.weaponRarity=rarity;inv.clip=WEAPONS[item].ammo;}inv.ammo+=Math.round(WEAPONS[item].ammo*(1.25+tier.mult*.5));return `${tier.label} ${WEAPONS[item].name} 획득 (공격력 x${tier.mult})`;}
 if(item==='helmet'||item==='vest'){const defense=Math.round((item==='helmet'?16:24)*tier.mult),old=inv[item]?.defense||0;if(defense>old)inv[item]={rarity,defense};inv.armor=armorTotal(inv);return `${tier.label} ${item==='helmet'?'헬멧':'방탄 조끼'} · 방어력 ${defense}`;}
 if(item==='medkit'){inv.medkits=Math.min(4,inv.medkits+1);return `${tier.label} 구급상자 획득`;}
 inv.ammo+=Math.round(18*tier.mult);return `${tier.label} 탄약 +${Math.round(18*tier.mult)}`;
}
function createRoom(capacity=10){const id=randomUUID(),r={id,capacity:Math.max(2,Math.min(MAX_PLAYERS,Number(capacity)||10)),players:new Map(),phase:'waiting',zone:{x:0,z:0,r:104},dropEndsAt:0,endsAt:0,lastTick:now(),botTick:0,boxes:[]};rooms.set(id,r);return r;}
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
 r.phase='drop';const t=now();r.dropEndsAt=t+16000;r.endsAt=t+226000;r.lastTick=t;r.botTick=t;r.zone={x:0,z:0,r:104};
 // Give every human and AI a distinct, randomized aerial drop point across the island.
 const used=[];const spawnPoints=[...r.players.values()];
 for(let i=0;i<spawnPoints.length;i++){
  const p=spawnPoints[i];let x=0,z=0,ok=false;
  for(let attempt=0;attempt<180;attempt++){
   const a=Math.random()*Math.PI*2,rad=54+Math.random()*43;
   x=Math.cos(a)*rad;z=Math.sin(a)*rad;
   if(Math.abs(x)>112||Math.abs(z)>112||insideHouse(x,z))continue;
   const safe=resolveBuildingCollision(x,z,.6);if(Math.hypot(safe.x-x,safe.z-z)>.01)continue;
   if(used.every(q=>Math.hypot(q.x-x,q.z-z)>=19)){ok=true;break;}
  }
  if(!ok){const a=(i/Math.max(1,spawnPoints.length))*Math.PI*2;x=Math.cos(a)*102;z=Math.sin(a)*102;const safe=resolveBuildingCollision(x,z,.6);x=safe.x;z=safe.z;}
  used.push({x,z});p.x=x;p.y=82+Math.random()*16;p.z=z;p.yaw=Math.atan2(-x,-z);p.hp=100;p.alive=true;p.landed=false;p.inventory=newInventory();p.openedBoxes=0;p.lastShot=0;
 }
 r.boxes=BOX_SPOTS.map((v,i)=>({id:`${r.id}-CRATE-${i}`,x:v[0],z:v[1],opened:false,rarity:rollRarity()}));broadcast(r,{type:'started',state:snapshot(r)});
}
wss.on('connection',ws=>{ws.playerId=randomUUID();ws.roomId=null;send(ws,{type:'hello',id:ws.playerId});ws.on('message',buf=>{let m;try{m=JSON.parse(buf.toString());}catch{return;}
  if(m.type==='list_rooms'){const open=[...rooms.values()].filter(r=>r.phase==='waiting'&&r.players.size<r.capacity).slice(0,30).map(r=>({id:r.id,capacity:r.capacity,count:r.players.size,names:[...r.players.values()].map(p=>p.name).slice(0,4)}));send(ws,{type:'room_list',rooms:open});return;}if(m.type==='create'||m.type==='join'){if(ws.roomId)leave(ws);let r=m.type==='create'?createRoom(m.capacity):rooms.get(String(m.roomId||''));if(!r)return send(ws,{type:'error',message:'참가 가능한 방이 아닙니다. 방 목록을 새로고침한 뒤 다시 선택해 주세요.'});if(r.phase!=='waiting')return send(ws,{type:'error',message:'이미 시작된 방입니다.'});if(r.players.size>=r.capacity)return send(ws,{type:'error',message:`방 인원이 가득 찼습니다. (최대 ${r.capacity}명)`});const name=String(m.name||'Player').replace(/[<>]/g,'').trim().slice(0,14)||'Player';const p={id:ws.playerId,ws,name,x:0,y:0,z:0,yaw:0,hp:100,alive:true,landed:false,joinedAt:now(),lastUpdate:0};r.players.set(p.id,p);ws.roomId=r.id;send(ws,{type:'joined',id:p.id,host:r.players.size===1,capacity:r.capacity,players:roster(r)});broadcast(r,{type:'roster',players:roster(r)});return;}
  const r=rooms.get(ws.roomId);if(!r)return;const p=r.players.get(ws.playerId);if(!p)return;
  if(m.type==='start'){if(r.phase!=='waiting'){send(ws,{type:'error',message:'이 방의 게임은 이미 시작되었습니다.'});return;}if([...r.players.keys()][0]!==p.id){send(ws,{type:'error',message:'방장만 게임을 시작할 수 있습니다.'});return;}send(ws,{type:'starting'});start(r);return;}
  if(m.type==='loot'&&p.alive&&r.phase==='survival'){const box=r.boxes.find(b=>b.id===m.id);if(!box||box.opened||Math.hypot(p.x-box.x,p.z-box.z)>5.5)return;box.opened=true;const result=giveLoot(p,box.rarity,(p.openedBoxes||0)===0);p.openedBoxes=(p.openedBoxes||0)+1;send(ws,{type:'loot_result',message:result});send(ws,inventoryMsg(p));broadcast(r,{type:'equipment',id:p.id,weapon:p.inventory.weapon,weaponRarity:p.inventory.weaponRarity});broadcast(r,{type:'box_opened',id:box.id});return;}
  if(m.type==='heal'&&p.alive&&r.phase==='survival'){if(p.inventory?.medkits>0&&p.hp<100){p.inventory.medkits--;p.hp=Math.min(100,p.hp+45);send(ws,inventoryMsg(p));broadcast(r,{type:'health',players:players(r)});}return;}
  if(m.type==='reload'&&p.alive&&r.phase==='survival'){const inv=p.inventory||newInventory(),weapon=WEAPONS[inv.weapon];if(!weapon||inv.ammo<=0||inv.clip>=weapon.ammo)return;const load=Math.min(weapon.ammo-inv.clip,inv.ammo);inv.clip+=load;inv.ammo-=load;send(ws,inventoryMsg(p));return;}
  if(m.type==='fire'&&p.alive&&r.phase==='survival'){const inv=p.inventory||newInventory(),weapon=weaponStats(inv);if(!weapon||inv.clip<=0||now()-p.lastShot<weapon.rate)return;p.lastShot=now();inv.clip--;broadcast(r,{type:'shot',id:p.id,x:p.x,y:p.y+1.45,z:p.z,dx:+m.dx||0,dz:+m.dz||1,weapon:inv.weapon});const dir=Math.atan2(+m.dx||0,+m.dz||1);let target=null,best=Infinity;for(const q of r.players.values()){if(q.id===p.id||!q.alive)continue;const dx=q.x-p.x,dz=q.z-p.z,d=Math.hypot(dx,dz);if(d>weapon.range||d<1||wallBlocksShot(p.x,p.z,q.x,q.z))continue;const aim=Math.atan2(dx,dz),delta=Math.atan2(Math.sin(aim-dir),Math.cos(aim-dir));if(Math.abs(delta)<(inv.weapon==='shotgun'?.22:.105)&&d<best){best=d;target=q;}}if(target){const raw=weapon.damage*(inv.weapon==='shotgun'?.78:1),blocked=absorbArmor(target.inventory||newInventory(),raw),damage=Math.max(1,Math.round(raw-blocked));target.hp=Math.max(0,target.hp-damage);broadcast(r,{type:'hit',attacker:p.name,target:target.name,damage,remaining:target.hp});if(!target.hp){target.alive=false;broadcast(r,{type:'eliminated',id:target.id,name:target.name,reason:`${p.name}에게 탈락`});}if(target.ws)send(target.ws,inventoryMsg(target));broadcast(r,{type:'health',players:players(r)});checkFinish(r);}send(ws,inventoryMsg(p));return;}
  if(m.type==='move'&&p.alive&&(r.phase==='drop'||r.phase==='survival')){const x=+m.x,y=+m.y,z=+m.z,yaw=+m.yaw;if(![x,y,z,yaw].every(Number.isFinite)||now()-p.lastUpdate<35)return;p.lastUpdate=now();const safe=resolveBuildingCollision(Math.max(-LIMIT,Math.min(LIMIT,x)),Math.max(-LIMIT,Math.min(LIMIT,z)));p.x=safe.x;p.z=safe.z;p.y=r.phase==='drop'?Math.max(0,Math.min(90,y)):0;p.yaw=yaw;if(r.phase==='survival')p.landed=true;broadcast(r,{type:'move',id:p.id,x:p.x,y:p.y,z:p.z,yaw:p.yaw,landed:p.landed},ws);}
 });ws.on('close',()=>leave(ws));});
setInterval(()=>{for(const r of rooms.values()){if(r.phase==='drop'&&now()>=r.dropEndsAt){r.phase='survival';for(const p of r.players.values()){p.y=0;p.landed=true;}broadcast(r,{type:'phase',phase:'survival',state:snapshot(r)});}if(r.phase==='drop'&&now()-r.botTick>=250){const fallDt=Math.min(.5,(now()-r.botTick)/1000);r.botTick=now();for(const b of r.players.values())if(b.isBot&&b.alive){b.y=Math.max(0,b.y-7*fallDt);b.landed=b.y<=0;}broadcast(r,{type:'bot_positions',players:[...r.players.values()].filter(p=>p.isBot).map(p=>({id:p.id,name:p.name,x:p.x,y:p.y,z:p.z,yaw:p.yaw,hp:p.hp,alive:p.alive,landed:p.landed,weapon:p.inventory?.weapon||null,weaponRarity:p.inventory?.weaponRarity||null}))});}if(r.phase!=='survival')continue;
  // Server-authoritative lightweight AI: bots steer toward safety, wander, and occasionally jump direction.
  if(now()-r.botTick>=250){const dt=Math.min(.5,(now()-r.botTick)/1000);r.botTick=now();
   const humans=[...r.players.values()].filter(p=>!p.isBot&&p.alive);
   for(const b of r.players.values()){if(!b.isBot||!b.alive)continue;
    b.inventory=b.inventory||newInventory();if(b.inventory.weapon&&b.inventory.clip<=0&&b.inventory.ammo>0){const cap=WEAPONS[b.inventory.weapon].ammo,load=Math.min(cap,b.inventory.ammo);b.inventory.clip=load;b.inventory.ammo-=load;}
    if(!b.inventory.weapon||b.inventory.clip<1||!b.inventory.helmet||!b.inventory.vest){const crate=r.boxes.find(c=>!c.opened&&Math.hypot(c.x-b.x,c.z-b.z)<5);if(crate){crate.opened=true;giveLoot(b,crate.rarity,!b.inventory.weapon);broadcast(r,{type:'equipment',id:b.id,weapon:b.inventory.weapon,weaponRarity:b.inventory.weaponRarity});broadcast(r,{type:'box_opened',id:crate.id});}}
    if(b.inventory.weapon&&b.inventory.clip>0){const botWeapon=weaponStats(b.inventory);const target=[...r.players.values()].filter(q=>q.id!==b.id&&q.alive&&Math.hypot(q.x-b.x,q.z-b.z)<botWeapon.range&&!wallBlocksShot(b.x,b.z,q.x,q.z)).sort((a,c)=>Math.hypot(a.x-b.x,a.z-b.z)-Math.hypot(c.x-b.x,c.z-b.z))[0];if(target){const dx=target.x-b.x,dz=target.z-b.z,d=Math.hypot(dx,dz),aim=Math.atan2(dx,dz),delta=Math.atan2(Math.sin(aim-b.yaw),Math.cos(aim-b.yaw));b.yaw+=Math.max(-2.8*dt,Math.min(2.8*dt,delta));if(d>0&&Math.abs(delta)<.2&&now()-(b.lastShot||0)>botWeapon.rate){b.lastShot=now();b.inventory.clip--;broadcast(r,{type:'shot',id:b.id,x:b.x,y:b.y+1.45,z:b.z,dx:Math.sin(b.yaw),dz:Math.cos(b.yaw),weapon:b.inventory.weapon});const raw=botWeapon.damage*.55,blocked=absorbArmor(target.inventory||newInventory(),raw);target.hp=Math.max(0,target.hp-Math.max(1,Math.round(raw-blocked)));if(target.ws)send(target.ws,inventoryMsg(target));if(!target.hp){target.alive=false;broadcast(r,{type:'eliminated',id:target.id,name:target.name,reason:`${b.name}에게 탈락`});}broadcast(r,{type:'health',players:players(r)});checkFinish(r);}}}
    if(now()>=b.botThink){b.botThink=now()+1200+Math.random()*1800;
     const dist=Math.hypot(b.x-r.zone.x,b.z-r.zone.z);
     const needsLoot=!b.inventory.weapon||b.inventory.ammo<5||!b.inventory.helmet||!b.inventory.vest;const crate=needsLoot?r.boxes.filter(c=>!c.opened).sort((a,c)=>Math.hypot(a.x-b.x,a.z-b.z)-Math.hypot(c.x-b.x,c.z-b.z))[0]:null;
     if(dist>r.zone.r-12){const a=Math.atan2(r.zone.x-b.x,r.zone.z-b.z);b.botTargetX=b.x+Math.sin(a)*30;b.botTargetZ=b.z+Math.cos(a)*30;}
     else if(crate){b.botTargetX=crate.x;b.botTargetZ=crate.z;}
     else if(Math.random()<b.aggression*.55){const opponents=[...r.players.values()].filter(q=>q.id!==b.id&&q.alive);const target=opponents.sort((a,c)=>Math.hypot(a.x-b.x,a.z-b.z)-Math.hypot(c.x-b.x,c.z-b.z))[0];if(target){b.botTargetX=target.x+(Math.random()-.5)*12;b.botTargetZ=target.z+(Math.random()-.5)*12;}else{const a=Math.random()*Math.PI*2;b.botTargetX=b.x+Math.sin(a)*20;b.botTargetZ=b.z+Math.cos(a)*20;}}
     else{const a=Math.random()*Math.PI*2,d=12+Math.random()*34;b.botTargetX=b.x+Math.sin(a)*d;b.botTargetZ=b.z+Math.cos(a)*d;}
    }
    let dx=b.botTargetX-b.x,dz=b.botTargetZ-b.z,d=Math.hypot(dx,dz);
    if(d>1.5){const step=Math.min(d,3.2*dt);const next=resolveBuildingCollision(Math.max(-LIMIT,Math.min(LIMIT,b.x+dx/d*step)),Math.max(-LIMIT,Math.min(LIMIT,b.z+dz/d*step)));b.x=next.x;b.z=next.z;b.yaw=Math.atan2(dx,dz);}
    b.y=0;b.landed=true;
   }
   broadcast(r,{type:'bot_positions',players:[...r.players.values()].filter(p=>p.isBot).map(p=>({id:p.id,name:p.name,x:p.x,y:p.y,z:p.z,yaw:p.yaw,hp:p.hp,alive:p.alive,landed:p.landed,weapon:p.inventory?.weapon||null,weaponRarity:p.inventory?.weaponRarity||null}))});
  }
  const elapsed=now()-r.dropEndsAt,rad=Math.max(18,104-Math.max(0,elapsed)/2600);r.zone={x:0,z:0,r:rad};if(now()-r.lastTick>=1000){r.lastTick=now();for(const p of r.players.values()){if(!p.alive)continue;if(Math.hypot(p.x,p.z)>rad){p.hp=Math.max(0,p.hp-7);if(!p.hp){p.alive=false;broadcast(r,{type:'eliminated',id:p.id,name:p.name,reason:'안전 구역 이탈'});}}}broadcast(r,{type:'health',players:players(r)});checkFinish(r);}broadcast(r,{type:'zone',zone:r.zone});if(now()>r.endsAt)finish(r);}},250);
server.listen(PORT,()=>{console.log(`LAST ISLAND server listening on ${PORT} (open access)`);});
