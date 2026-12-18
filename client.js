import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
const $=id=>document.getElementById(id), params=new URLSearchParams(location.search);
const wsProto=location.protocol==='https:'?'wss':'ws',serverUrl=params.get('server')||`${wsProto}://${location.host}`;
let ws,myId,roomCode,host=false,started=false,scene,camera,renderer,clock,me,yaw=0,pitch=-.18,camDistance=7.2,firstPerson=false,authWait=null;
let phase='waiting',hp=100,zoneRadius=104,dropStart=0,phaseEnd=0,velocityY=0,onGround=true,pointerLocked=false,lastMove=0,waterShader=null;
const keys={},remote=new Map(),remoteMeshes=new Map(),effects=[],lootMeshes=new Map();let zoneRing,zoneWall,plane,toastTimer,inventory={weapon:null,weaponRarity:null,ammo:0,helmet:null,vest:null,armor:0,medkits:0},lastFire=0;
const touchMove={x:0,y:0}, touchState={moveId:null,lookId:null,run:false,jump:false,lastX:0,lastY:0};
const mat=(c,r=.88)=>new THREE.MeshStandardMaterial({color:c,roughness:r});
const M={grass:mat(0x526e48),sand:mat(0xb7a77e),rock:mat(0x777b73),bark:mat(0x59432f),leaf1:mat(0x35583a),leaf2:mat(0x527247),wall:mat(0xc0b69d),roof:mat(0x4a514d),road:mat(0x55574f),glass:mat(0x66818a,.35),cloth:mat(0x617b67),skin:mat(0xc89e7b),dark:mat(0x27312d),parachute:mat(0xd8e1c8)};
function send(o){if(ws?.readyState===1)ws.send(JSON.stringify(o));}
function message(t){$('msg').textContent=t;}
function toast(t){$('toast').textContent=t;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').textContent='',2600);}
function connect(){return new Promise((ok,no)=>{ws=new WebSocket(serverUrl);authWait={ok,no};ws.onopen=()=>send({type:'auth',code:$('inviteCode').value.trim()});ws.onerror=()=>{if(authWait){authWait.no(Error('서버에 연결할 수 없습니다.'));authWait=null;}};ws.onmessage=e=>handle(JSON.parse(e.data));ws.onclose=()=>{if(authWait){authWait.no(Error('초대 코드 인증에 실패했습니다.'));authWait=null;}if(started)toast('서버 연결이 끊어졌습니다.');};});}
$('enterGame').onclick=async()=>{const code=$('inviteCode').value.trim();if(!code){$('gateMsg').textContent='초대 코드를 입력하세요.';return;}$('enterGame').disabled=true;$('gateMsg').textContent='초대 코드를 확인하고 있습니다...';try{if(!ws||ws.readyState!==1)await connect();$('gate').style.display='none';$('lobby').style.display='grid';}catch(e){$('gateMsg').textContent=e.message;$('inviteCode').value='';if(ws&&ws.readyState===1)ws.close();ws=null;}finally{$('enterGame').disabled=false;}};
async function enter(type){try{if(!ws||ws.readyState!==1)throw Error('먼저 초대 코드로 입장해 주세요.');send({type,name:$('name').value.trim()||'Player',code:$('roomCode').value.trim(),capacity:Number($('capacity')?.value||10)});}catch(e){message(e.message);}}
$('create').onclick=()=>enter('create');$('join').onclick=()=>enter('join');$('start').onclick=()=>send({type:'start'});
function handle(m){
 if(m.type==='auth_ok'){myId=m.id;if(authWait){authWait.ok();authWait=null;}return;}if(m.type==='auth_error'){if(authWait){authWait.no(Error(m.message));authWait=null;}return;}if(m.type==='hello'){myId=m.id;return;}if(m.type==='error'){message(m.message);return;}
 if(m.type==='joined'){roomCode=m.code;host=m.host;if($('capacityHud'))$('capacityHud').textContent=m.capacity||$('capacity').value;$('codeText').textContent=roomCode;$('waiting').style.display='block';$('start').style.display=host?'block':'none';message('방에 입장했습니다. 친구에게 방 코드를 공유하세요.');return;}
 if(m.type==='roster'){renderRoster(m.players);$('alive').textContent=m.players.length;return;}
 if(m.type==='started'){startGame(m.state);return;}if(m.type==='state'){if(!started)startGame(m);updateState(m);return;}
 if(m.type==='inventory'){inventory=m.inventory||inventory;renderInventory();return;}if(m.type==='loot_result'){toast(m.message);return;}if(m.type==='box_opened'){const box=lootMeshes.get(m.id);if(box){box.userData.opened=true;if(box.children[1])box.children[1].rotation.x=-1.15;if(box.children[0])box.children[0].material=mat(0x55534b);if(box.children[3])box.children[3].intensity=.12;}return;}if(m.type==='hit'){toast(`${m.attacker} → ${m.target} (${m.damage})`);return;}if(m.type==='bot_positions'){for(const b of m.players||[]){let p=remote.get(b.id);if(!p){p={name:b.name||'AI',target:new THREE.Vector3(b.x,heightAt(b.x,b.z),b.z),yaw:b.yaw,hp:b.hp,alive:b.alive,landed:true,isBot:true};remote.set(b.id,p);addRemote({id:b.id,name:p.name,x:b.x,y:b.y,z:b.z,yaw:b.yaw,hp:b.hp,alive:b.alive,landed:true,isBot:true});}p.target.set(b.x,heightAt(b.x,b.z),b.z);p.yaw=b.yaw;p.alive=b.alive;}return;}
 if(m.type==='move'){const p=remote.get(m.id);if(p){p.target.set(m.x,phase==='survival'?heightAt(m.x,m.z):m.y,m.z);p.yaw=m.yaw;p.landed=m.landed;}return;}
 if(m.type==='phase'){phase=m.phase;phaseEnd=m.state?.endsAt||phaseEnd;updateState(m.state||{});toast('착륙 완료! 안전 구역 안에서 생존하세요.');return;}
 if(m.type==='zone'){zoneRadius=m.zone.r;return;}
 if(m.type==='health'){updateState({players:m.players});return;}
 if(m.type==='eliminated'){toast(`${m.name} 탈락 · ${m.reason}`);return;}
 if(m.type==='left'){toast(`${m.name}님이 나갔습니다.`);return;}
 if(m.type==='finished'){showResults(m);return;}
}
function renderRoster(ps){$('roster').innerHTML=ps.map((p,i)=>`${i+1}. ${escapeHtml(p.name)} ${p.host?'(방장)':''} ${p.isBot?'· AI':''}`).join('<br>')||'참가자를 기다리는 중...';}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function updateState(s){if(s.zone)zoneRadius=s.zone.r;if(s.phase)phase=s.phase;if(s.boxes)buildLootBoxes(s.boxes);for(const p of s.players||[]){if(p.id===myId){hp=p.hp;updateHp();}else{let r=remote.get(p.id);if(!r){r={name:p.name,target:new THREE.Vector3(p.x,phase==='survival'?heightAt(p.x,p.z):p.y,p.z),yaw:p.yaw,hp:p.hp,alive:p.alive,landed:p.landed,isBot:!!p.isBot};remote.set(p.id,r);addRemote(p);}else{r.target.set(p.x,phase==='survival'?heightAt(p.x,p.z):p.y,p.z);r.yaw=p.yaw;r.hp=p.hp;r.alive=p.alive;r.landed=p.landed;r.isBot=!!p.isBot;}}} $('alive').textContent=(s.players||[]).filter(p=>p.alive).length||1;}
function startGame(s){if(started)return;started=true;phase=s.phase||'drop';$('lobby').style.display='none';$('hud').style.display='block';init3D();renderInventory();updateState(s);const self=(s.players||[]).find(p=>p.id===myId);if(self){me.position.set(self.x,self.y,self.z);yaw=self.yaw||0;}phaseEnd=s.dropEndsAt||0;toast(phase==='drop'?'각자 다른 위치에서 낙하를 시작합니다!':'생존을 시작하세요!');}
const rarityLabel={common:'일반',uncommon:'고급',rare:'희귀',epic:'영웅',legendary:'전설'};
const rarityColor={common:'#c4cbd0',uncommon:'#54d47a',rare:'#49a7ff',epic:'#c18aff',legendary:'#ffbd45'};
function renderInventory(){const w=inventory.weapon?({pistol:'권총',shotgun:'산탄총',rifle:'돌격소총',sniper:'저격소총'}[inventory.weapon]||inventory.weapon):'무기 없음';const tier=rarityLabel[inventory.weaponRarity||'common']||'일반';$('weaponHud').textContent=`${w} · ${tier} · 탄약 ${inventory.ammo||0}`;$('weaponHud').style.color=rarityColor[inventory.weaponRarity||'common'];$('armorHud').textContent=`헬멧 ${inventory.helmet?rarityLabel[inventory.helmet.rarity]+' '+inventory.helmet.defense:'없음'}  |  조끼 ${inventory.vest?rarityLabel[inventory.vest.rarity]+' '+inventory.vest.defense:'없음'}`;$('medHud').textContent=`구급 ${inventory.medkits||0}`;}
function buildLootBoxes(boxes){for(const b of boxes){if(lootMeshes.has(b.id))continue;const colors={common:0xb7c0c5,uncommon:0x54d47a,rare:0x49a7ff,epic:0xb36aff,legendary:0xffb52e},glowColor=colors[b.rarity]||colors.common;const g=new THREE.Group(),wood=mat(0x76502d),metal=mat(glowColor,.42),dark=mat(0x302b24);const base=new THREE.Mesh(new THREE.BoxGeometry(1.65,.82,1.25),wood);base.position.y=.48;base.castShadow=true;g.add(base);const lid=new THREE.Mesh(new THREE.BoxGeometry(1.72,.2,1.32),metal);lid.position.y=.99;lid.castShadow=true;g.add(lid);const band=new THREE.Mesh(new THREE.BoxGeometry(1.78,.12,1.36),dark);band.position.y=.55;g.add(band);const glow=new THREE.PointLight(glowColor,b.rarity==='legendary'?1.8:1.05, b.rarity==='legendary'?13:8);glow.position.y=1.5;g.add(glow);const beacon=new THREE.Mesh(new THREE.TorusGeometry(1.18,.045,6,24),new THREE.MeshBasicMaterial({color:glowColor}));beacon.rotation.x=Math.PI/2;beacon.position.y=.12;g.add(beacon);g.position.set(b.x,heightAt(b.x,b.z),b.z);g.userData={id:b.id,opened:b.opened,rarity:b.rarity};scene.add(g);lootMeshes.set(b.id,g);if(b.opened){lid.rotation.x=-1.15;wood.color.setHex(0x55534b);glow.intensity=.12;}}}
function lootNearest(){if(!started||phase!=='survival')return;let best=null,dist=5.5;for(const [id,g] of lootMeshes){if(g.userData.opened)continue;const d=Math.hypot(me.position.x-g.position.x,me.position.z-g.position.z);if(d<dist){dist=d;best=id;}}if(best)send({type:'loot',id:best});else toast('근처에 열 수 있는 보급 상자가 없습니다.');}
function fireWeapon(){if(!started||phase!=='survival'||!inventory.weapon||inventory.ammo<=0)return;const t=performance.now();if(t-lastFire<110)return;lastFire=t;send({type:'fire',dx:Math.sin(yaw)*Math.cos(pitch),dz:Math.cos(yaw)*Math.cos(pitch)});}
function updateHp(){$('hp').textContent=hp;$('hpfill').style.width=hp+'%';$('hpfill').style.background=hp<30?'#df806c':'#8ed18c';}
function seeded(seed){let x=seed|0;return()=>{x=(x*1664525+1013904223)|0;return(x>>>0)/4294967296;};}
const rand=seeded(93017);
function heightAt(x,z){const edge=Math.max(Math.abs(x),Math.abs(z));if(edge>118)return 0;const broad=Math.sin(x*.025)*3+Math.cos(z*.021)*2.5;const hill1=13*Math.exp(-((x-35)**2+(z+20)**2)/1500);const hill2=9*Math.exp(-((x+48)**2+(z-38)**2)/1100);const ridge=4*Math.sin((x+z)*.045)*Math.cos((x-z)*.035);return Math.max(0,broad+hill1+hill2+ridge+2);}
function addBox(w,h,d,material,x,y,z,rot=0){const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);o.position.set(x,y,z);o.rotation.y=rot;o.castShadow=true;o.receiveShadow=true;scene.add(o);return o;}
function toggleCamera(){firstPerson=!firstPerson;$('cameraMode').textContent=firstPerson?'1인칭 시점':'3인칭 시점';$('cameraTouch').textContent=firstPerson?'1인칭':'3인칭';if(me)me.visible=!firstPerson;toast(firstPerson?'1인칭 시점':'3인칭 시점');}
$('cameraMode').onclick=toggleCamera;$('cameraTouch').onclick=toggleCamera;
function init3D(){
 scene=new THREE.Scene();scene.background=new THREE.Color(0x91b9cf);scene.fog=new THREE.FogExp2(0xa9c1bd,.00175);
 camera=new THREE.PerspectiveCamera(66,innerWidth/innerHeight,.1,900);renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});renderer.setSize(innerWidth,innerHeight);renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=true;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.28;renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.setClearColor(0x91b9cf,1);document.body.appendChild(renderer.domElement);
 // Cinematic sky gradient and sun glow.
 const skyGeo=new THREE.SphereGeometry(820,40,24);const skyMat=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,uniforms:{top:{value:new THREE.Color(0x32658e)},horizon:{value:new THREE.Color(0xe5c9a0)},sunColor:{value:new THREE.Color(0xffe4b0)}},vertexShader:'varying vec3 vPos; void main(){vPos=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',fragmentShader:'uniform vec3 top;uniform vec3 horizon;uniform vec3 sunColor;varying vec3 vPos;void main(){float h=clamp(vPos.y*.72+.22,0.0,1.0);vec3 c=mix(horizon,top,smoothstep(0.02,.88,h));float glow=pow(max(dot(normalize(vPos),normalize(vec3(-.42,.36,.82))),0.0),18.0);c=mix(c,sunColor,glow*.48);gl_FragColor=vec4(c,1.0);}'});scene.add(new THREE.Mesh(skyGeo,skyMat));
 scene.add(new THREE.HemisphereLight(0xeaf5ff,0x45533a,1.75));const fill=new THREE.DirectionalLight(0xb9d9ff,.72);fill.position.set(65,35,-75);scene.add(fill);const sun=new THREE.DirectionalLight(0xffdfb0,3.35);sun.position.set(-60,100,55);sun.castShadow=true;sun.shadow.mapSize.set(4096,4096);sun.shadow.bias=-0.00016;sun.shadow.normalBias=0.018;sun.shadow.camera.left=-145;sun.shadow.camera.right=145;sun.shadow.camera.top=145;sun.shadow.camera.bottom=-145;sun.shadow.camera.near=1;sun.shadow.camera.far=280;scene.add(sun);
 const oceanMat=new THREE.MeshPhysicalMaterial({color:0x286477,roughness:.2,metalness:.18,clearcoat:1,clearcoatRoughness:.12});oceanMat.onBeforeCompile=shader=>{shader.uniforms.uTime={value:0};shader.vertexShader='uniform float uTime;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed.y += sin(position.x*0.035+uTime*0.72)*0.22 + cos(position.y*0.041+uTime*0.56)*0.16;');waterShader=shader;};const ocean=new THREE.Mesh(new THREE.PlaneGeometry(900,900,100,100),oceanMat);ocean.rotation.x=-Math.PI/2;ocean.position.y=-1.3;ocean.receiveShadow=true;scene.add(ocean);
 buildTerrain();buildRoads();buildTown();buildNature();buildClouds();buildLandmarks();
 me=makeCharacter(true);me.position.set(0,76,0);scene.add(me);clock=new THREE.Clock();
 zoneRing=new THREE.Mesh(new THREE.RingGeometry(.992,1,128),new THREE.MeshBasicMaterial({color:0x70d9ff,side:THREE.DoubleSide}));zoneRing.rotation.x=-Math.PI/2;zoneRing.position.y=.35;scene.add(zoneRing);
 zoneWall=new THREE.Mesh(new THREE.CylinderGeometry(1,1,42,72,1,true),new THREE.MeshBasicMaterial({color:0x50baff,transparent:true,opacity:.075,side:THREE.DoubleSide,depthWrite:false}));scene.add(zoneWall);
 buildPlane();const coarse=('ontouchstart' in window)||navigator.maxTouchPoints>0;if(!coarse)renderer.domElement.addEventListener('click',()=>{if(!pointerLocked)renderer.domElement.requestPointerLock();});document.addEventListener('pointerlockchange',()=>pointerLocked=document.pointerLockElement===renderer.domElement);document.addEventListener('mousemove',e=>{if(pointerLocked){yaw-=e.movementX*.0022;pitch=THREE.MathUtils.clamp(pitch-e.movementY*.0018,-.75,.35);}});document.addEventListener('wheel',e=>{camDistance=THREE.MathUtils.clamp(camDistance+e.deltaY*.008,4.2,10.5);},{passive:true});document.addEventListener('keydown',e=>{keys[e.code]=true;if(e.code==='Space')e.preventDefault();if(e.code==='KeyV'&&!e.repeat)toggleCamera();if(e.code==='KeyE'&&!e.repeat)lootNearest();if(e.code==='KeyH'&&!e.repeat)send({type:'heal'});});document.addEventListener('keyup',e=>keys[e.code]=false);document.addEventListener('mousedown',e=>{if(e.button===0&&pointerLocked)fireWeapon();});
 if(coarse){const pad=$('movePad'),knob=$('moveKnob'),look=$('lookPad');const resetMove=()=>{touchMove.x=touchMove.y=0;touchState.moveId=null;knob.style.transform='translate(0px,0px)';};pad.addEventListener('pointerdown',e=>{e.preventDefault();touchState.moveId=e.pointerId;pad.setPointerCapture(e.pointerId);updateStick(e);});pad.addEventListener('pointermove',e=>{if(touchState.moveId===e.pointerId)updateStick(e);});pad.addEventListener('pointerup',resetMove);pad.addEventListener('pointercancel',resetMove);function updateStick(e){const r=pad.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2,dx=e.clientX-cx,dy=e.clientY-cy,len=Math.hypot(dx,dy),max=43,k=len>max?max/len:1;touchMove.x=dx*k/max;touchMove.y=dy*k/max;knob.style.transform=`translate(${dx*k}px,${dy*k}px)`;}
 look.addEventListener('pointerdown',e=>{e.preventDefault();touchState.lookId=e.pointerId;touchState.lastX=e.clientX;touchState.lastY=e.clientY;look.setPointerCapture(e.pointerId);});look.addEventListener('pointermove',e=>{if(touchState.lookId!==e.pointerId)return;const dx=e.clientX-touchState.lastX,dy=e.clientY-touchState.lastY;touchState.lastX=e.clientX;touchState.lastY=e.clientY;yaw-=dx*.006;pitch=THREE.MathUtils.clamp(pitch-dy*.004,-.75,.35);});const endLook=e=>{if(touchState.lookId===e.pointerId)touchState.lookId=null;};look.addEventListener('pointerup',endLook);look.addEventListener('pointercancel',endLook);$('runTouch').addEventListener('pointerdown',e=>{e.preventDefault();touchState.run=true;});['pointerup','pointercancel','pointerleave'].forEach(ev=>$('runTouch').addEventListener(ev,()=>touchState.run=false));$('jumpTouch').addEventListener('pointerdown',e=>{e.preventDefault();touchState.jump=true;});$('fireTouch').addEventListener('pointerdown',e=>{e.preventDefault();fireWeapon();});$('lootTouch').addEventListener('pointerdown',e=>{e.preventDefault();lootNearest();});$('healTouch').addEventListener('pointerdown',e=>{e.preventDefault();send({type:'heal'});});['pointerup','pointercancel','pointerleave'].forEach(ev=>$('jumpTouch').addEventListener(ev,()=>touchState.jump=false));}
 addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});animate();
}
function makeGroundTexture(){
 const c=document.createElement('canvas');c.width=c.height=512;const ctx=c.getContext('2d');ctx.fillStyle='#777e54';ctx.fillRect(0,0,512,512);
 for(let i=0;i<18000;i++){const x=rand()*512,y=rand()*512,r=.35+rand()*2.2;ctx.globalAlpha=.05+rand()*.17;ctx.fillStyle=rand()>.48?'#d4c58a':'#263f2d';ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();}
 for(let i=0;i<90;i++){const x=rand()*512,y=rand()*512,r=8+rand()*42,g=ctx.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,'rgba(177,160,105,.18)');g.addColorStop(1,'rgba(177,160,105,0)');ctx.fillStyle=g;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();}
 const tex=new THREE.CanvasTexture(c);tex.wrapS=tex.wrapT=THREE.RepeatWrapping;tex.repeat.set(5,5);tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=8;return tex;
}
function buildTerrain(){
 const N=220,S=240,verts=[],inds=[],uv=[],colors=[];
 for(let iz=0;iz<=N;iz++)for(let ix=0;ix<=N;ix++){
  const x=(ix/N-.5)*S,z=(iz/N-.5)*S,y=heightAt(x,z);
  const detail=Math.sin(x*.34+Math.sin(z*.13))*0.34+Math.cos(z*.29-x*.17)*.24+Math.sin((x+z)*.8)*.08;
  verts.push(x,y+detail,z);uv.push(ix/N*12,iz/N*12);
  let c=new THREE.Color(y<2.5?0xb5a77e:y>13?0x68745d:0x718657);
  const variation=(Math.sin(x*.23+z*.18)+Math.cos(z*.2-x*.12))*.035;
  c.offsetHSL(variation, y<2.5?-.08:.025, detail*.055);
  colors.push(c.r,c.g,c.b);
 }
 for(let iz=0;iz<N;iz++)for(let ix=0;ix<N;ix++){const a=iz*(N+1)+ix,b=a+1,c=a+N+1,d=c+1;inds.push(a,c,b,b,c,d);}
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(inds);g.computeVertexNormals();
 const terrain=new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:0xffffff,roughness:.96,metalness:0,vertexColors:true,map:makeGroundTexture()}));terrain.receiveShadow=true;terrain.castShadow=true;scene.add(terrain);
 const shore=new THREE.Mesh(new THREE.RingGeometry(111,122,180),mat(0xb5a47a));shore.rotation.x=-Math.PI/2;shore.position.y=.12;shore.receiveShadow=true;scene.add(shore);
 // scattered grass clumps: lightweight instanced blades
 const bladeGeo=new THREE.ConeGeometry(.055,.48,3);bladeGeo.translate(0,.22,0);
 const grassMats=[mat(0x71894a),mat(0x899456),mat(0x536f3d)];
 for(let k=0;k<grassMats.length;k++){
  const count=1050,mesh=new THREE.InstancedMesh(bladeGeo,grassMats[k],count),dummy=new THREE.Object3D();
  for(let i=0;i<count;i++){const x=(rand()-.5)*218,z=(rand()-.5)*218,y=heightAt(x,z);dummy.position.set(x,y+.04,z);dummy.rotation.set((rand()-.5)*.18,rand()*Math.PI*2,(rand()-.5)*.18);const sc=.65+rand()*1.1;dummy.scale.set(sc,sc,sc);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);}
  mesh.castShadow=false;mesh.receiveShadow=true;scene.add(mesh);
 }
}
function buildRoads(){const roadMat=mat(0x55564d);const paths=[[[-110,55],[-65,40],[-20,25],[20,5],[65,-18],[110,-40]],[[-35,-110],[-28,-60],[-15,-15],[5,30],[18,75],[30,110]],[[110,65],[65,58],[25,65],[-20,80],[-75,95]]];for(const path of paths){for(let i=0;i<path.length-1;i++){const [x1,z1]=path[i],[x2,z2]=path[i+1],dx=x2-x1,dz=z2-z1,len=Math.hypot(dx,dz),angle=Math.atan2(dx,dz),x=(x1+x2)/2,z=(z1+z2)/2,y=heightAt(x,z)+.08;const m=new THREE.Mesh(new THREE.PlaneGeometry(5.2,len),roadMat);m.rotation.x=-Math.PI/2;m.rotation.z=0;m.rotation.y=angle;m.position.set(x,y,z);scene.add(m);}}}
function buildTown(){
 const places=[[-62,-48],[-48,-42],[-33,-54],[-55,-65],[48,36],[63,45],[77,31],[56,19],[5,70],[18,82],[32,70]];
 const plaster=[0xc4b99e,0xb5b09a,0xd0c4a9,0x9daba2].map(c=>mat(c));
 const roofs=[0x554d43,0x6b5144,0x4a5553].map(c=>mat(c));
 const trim=mat(0x554b3d),window= new THREE.MeshStandardMaterial({color:0x567987,roughness:.22,metalness:.18}),glassGlow=new THREE.MeshStandardMaterial({color:0xa9c8c8,emissive:0x263c3d,roughness:.2});
 for(let n=0;n<places.length;n++){
  const [cx,cz]=places[n],w=8+rand()*5,d=7+rand()*5,h=4.2+rand()*2.3,rot=(rand()-.5)*.28,y=heightAt(cx,cz),wall=plaster[n%plaster.length],roofMat=roofs[n%roofs.length];
  const body=addBox(w,h,d,wall,cx,y+h/2,cz,rot);body.receiveShadow=true;
  // pitched roof with two sloping panels and ridge cap
  const roofA=addBox(w+1.1,.22,d*.56,roofMat,cx,y+h+.65,cz-d*.23,rot);roofA.rotation.z=-.38;
  const roofB=addBox(w+1.1,.22,d*.56,roofMat,cx,y+h+.65,cz+d*.23,rot);roofB.rotation.z=.38;
  addBox(.24,.35,d+1,trim,cx,y+h+.68,cz,rot);
  // corner posts, foundation and visible wall bands
  addBox(w+.35,.28,d+.35,trim,cx,y+.18,cz,rot);
  for(const side of [-1,1])for(const end of [-1,1]){const post=addBox(.18,h,.18,trim,cx+side*w*.48,y+h/2,cz+end*d*.48,rot);post.castShadow=true;}
  // front door, porch, steps
  addBox(1.15,2.35,.16,trim,cx,y+1.22,cz+d/2+.11,rot);
  addBox(.83,1.95,.08,mat(0x785a3f),cx,y+1.12,cz+d/2+.2,rot);
  addBox(1.9,.18,1.1,mat(0x887f6b),cx,y+.12,cz+d/2+.52,rot);
  // paired windows with frames and sills
  for(const side of [-1,1]){
   const wx=cx+side*w*.25,wz=cz+d/2+.13;
   addBox(1.35,1.55,.13,trim,wx,y+2.55,wz,rot);
   addBox(1.08,1.28,.08,window,wx,y+2.55,wz+.09,rot);
   addBox(.09,1.35,.1,trim,wx,y+2.55,wz+.15,rot);addBox(1.12,.09,.1,trim,wx,y+2.55,wz+.15,rot);
   addBox(1.55,.13,.25,trim,wx,y+1.75,wz+.12,rot);
  }
  // chimney and rooftop ventilation
  const chimney=addBox(.7,1.8,.7,mat(0x887c6c),cx-w*.27,y+h+1.25,cz-d*.22,rot);chimney.castShadow=true;
  addBox(.9,.18,.9,trim,cx-w*.27,y+h+2.15,cz-d*.22,rot);
 }
 // small roadside sheds and utility structures
 for(const [x,z] of [[-18,18],[25,-25],[88,5],[-88,-8]]){const y=heightAt(x,z);addBox(5,2.8,4,mat(0x9c9b83),x,y+1.4,z);addBox(5.6,.35,4.6,mat(0x48534e),x,y+3,z);}
}
function buildNature(){
 // Shared geometry + instancing keeps the richer forest usable on tablets.
 const trunkGeo=new THREE.CylinderGeometry(.16,.38,1,9),branchGeo=new THREE.CylinderGeometry(.07,.15,1,7);
 const leafGeo=new THREE.SphereGeometry(1,12,10),trunkMat=mat(0x59432f),branchMat=mat(0x684b32),leafMats=[mat(0x365b3b),mat(0x466d42),mat(0x58794a),mat(0x6b8050)];
 const count=225,trunks=new THREE.InstancedMesh(trunkGeo,trunkMat,count),branches=new THREE.InstancedMesh(branchGeo,branchMat,count*2),crowns=leafMats.map(m=>new THREE.InstancedMesh(leafGeo,m,count*2));
 const dummy=new THREE.Object3D();let bi=0,ci=0;
 for(let i=0;i<count;i++){
  let x=(rand()-.5)*220,z=(rand()-.5)*220;if(Math.hypot(x,z)<22||Math.abs(x)<15&&Math.abs(z)<15){x+=27;z-=24;}
  const y=heightAt(x,z),h=3.4+rand()*3.5,r=.8+rand()*.55;
  dummy.position.set(x,y+h/2,z);dummy.scale.set(r,h,r);dummy.rotation.y=rand()*Math.PI*2;dummy.updateMatrix();trunks.setMatrixAt(i,dummy.matrix);
  for(let b=0;b<2;b++){const a=rand()*Math.PI*2;dummy.position.set(x+Math.cos(a)*.65*r,y+h*.62+b*.35,z+Math.sin(a)*.65*r);dummy.scale.set(.55*r,1.5*r,.55*r);dummy.rotation.set(Math.cos(a)*-.8,a,Math.sin(a)*.8);dummy.updateMatrix();branches.setMatrixAt(bi++,dummy.matrix);}
  for(let c=0;c<2;c++){const a=rand()*Math.PI*2,sz=(1.25+rand()*.8)*r;dummy.position.set(x+(rand()-.5)*1.25,y+h*.78+c*.78,z+(rand()-.5)*1.25);dummy.scale.set(sz,sz*(1.05+rand()*.25),sz);dummy.rotation.set(rand()*.25,a,rand()*.2);dummy.updateMatrix();crowns[i%leafMats.length].setMatrixAt(ci++,dummy.matrix);}
 }
 [trunks,branches,...crowns].forEach(m=>{m.castShadow=true;m.receiveShadow=true;scene.add(m);});
 // boulders, smaller stones and fallen logs
 const rockGeo=new THREE.DodecahedronGeometry(1,1),rocks=new THREE.InstancedMesh(rockGeo,mat(0x77796f),170);
 for(let i=0;i<170;i++){const x=(rand()-.5)*220,z=(rand()-.5)*220,y=heightAt(x,z),sc=.45+rand()*1.75;dummy.position.set(x,y+sc*.35,z);dummy.scale.set(sc*(.8+rand()*.6),sc*.55,sc*(.8+rand()*.7));dummy.rotation.set(rand()*.5,rand()*Math.PI,rand()*.5);dummy.updateMatrix();rocks.setMatrixAt(i,dummy.matrix);}rocks.castShadow=true;rocks.receiveShadow=true;scene.add(rocks);
 const logMat=mat(0x6a5038);for(let i=0;i<12;i++){const x=(rand()-.5)*180,z=(rand()-.5)*180,y=heightAt(x,z),log=new THREE.Mesh(new THREE.CylinderGeometry(.22,.28,2.8,8),logMat);log.rotation.z=Math.PI/2;log.rotation.y=rand()*Math.PI;log.position.set(x,y+.25,z);log.castShadow=true;scene.add(log);}
}
function buildClouds(){
 const cloudMat=new THREE.MeshStandardMaterial({color:0xf3f5ee,roughness:1,transparent:true,opacity:.34,depthWrite:false});
 for(let i=0;i<13;i++){const g=new THREE.Group(),n=3+Math.floor(rand()*4);for(let j=0;j<n;j++){const puff=new THREE.Mesh(new THREE.SphereGeometry(1,12,8),cloudMat);puff.position.set((rand()-.5)*9,(rand()-.5)*1.7,(rand()-.5)*5);const sc=1.8+rand()*2.6;puff.scale.set(sc,sc*.42,sc*.72);g.add(puff);}g.position.set((rand()-.5)*310,34+rand()*28,(rand()-.5)*310);g.rotation.y=rand()*Math.PI;scene.add(g);}
}
function buildLandmarks(){// lighthouse, radio tower and lookout points
 const x=91,z=-78,y=heightAt(x,z);const tower=new THREE.Mesh(new THREE.CylinderGeometry(2.4,3.6,17,12),mat(0xe0ded0));tower.position.set(x,y+8.5,z);tower.castShadow=true;scene.add(tower);addBox(5,1.3,5,mat(0x9b5542),x,y+17.4,z);const beacon=new THREE.PointLight(0xffe7a5,1.2,35);beacon.position.set(x,y+19,z);scene.add(beacon);
 const tx=-92,tz=77,ty=heightAt(tx,tz);for(let j=0;j<4;j++){const pole=new THREE.Mesh(new THREE.CylinderGeometry(.13,.2,12,6),M.dark);pole.position.set(tx+(j%2)*3,ty+6,tz+Math.floor(j/2)*3);scene.add(pole);}addBox(9,.8,7,M.roof,tx,ty+12,tz);}
function makeLimb(material,length=.62){const pivot=new THREE.Group(),mesh=new THREE.Mesh(new THREE.CapsuleGeometry(.13,length*.72,3,7),material);mesh.position.y=-length*.48;mesh.castShadow=true;pivot.add(mesh);return pivot;}
function makeCharacter(local=false){
 const g=new THREE.Group(),visual=new THREE.Group(),shirt=local?M.cloth:mat(0x8c765c),skin=mat(0xc99c78),pants=mat(0x303b36),boots=mat(0x252b29),vest=mat(local?0x46564a:0x665342),metal=mat(0x7e887e,.45),strap=mat(0x242d29);
 const add=(geo,material,x,y,z,rx=0,ry=0,rz=0)=>{const o=new THREE.Mesh(geo,material);o.position.set(x,y,z);o.rotation.set(rx,ry,rz);o.castShadow=true;o.receiveShadow=true;visual.add(o);return o;};
 // Torso, tactical vest, collar and waist
 const torso=new THREE.Group();torso.position.set(0,1.25,0);visual.add(torso);
 const body=new THREE.Mesh(new THREE.CapsuleGeometry(.39,.72,6,12),shirt);body.position.y=.03;body.castShadow=true;torso.add(body);
 const vestMesh=new THREE.Mesh(new THREE.BoxGeometry(.72,.72,.19),vest);vestMesh.position.set(0,.05,.29);vestMesh.castShadow=true;torso.add(vestMesh);
 const collar=new THREE.Mesh(new THREE.BoxGeometry(.22,.18,.12),shirt);collar.position.set(0,.5,.05);torso.add(collar);
 const waist=new THREE.Mesh(new THREE.BoxGeometry(.78,.12,.34),strap);waist.position.set(0,-.34,0);torso.add(waist);
 for(let x of [-.22,.22]){const pouch=new THREE.Mesh(new THREE.BoxGeometry(.17,.22,.12),strap);pouch.position.set(x,.05,.405);torso.add(pouch);const buckle=new THREE.Mesh(new THREE.BoxGeometry(.15,.18,.1),metal);buckle.position.set(x,.05,.47);torso.add(buckle);}
 // Head and helmet follow the torso subtly
 const headRig=new THREE.Group();headRig.position.set(0,1.78,0);visual.add(headRig);
 const neck=new THREE.Mesh(new THREE.CylinderGeometry(.13,.16,.2,10),skin);neck.position.y=.05;headRig.add(neck);
 const head=new THREE.Mesh(new THREE.SphereGeometry(.245,18,14),skin);head.position.y=.3;head.castShadow=true;headRig.add(head);
 const helmet=new THREE.Mesh(new THREE.SphereGeometry(.265,18,10,0,Math.PI*2,0,Math.PI/2),mat(0x4d6657));helmet.position.y=.41;helmet.castShadow=true;headRig.add(helmet);
 const brim=new THREE.Mesh(new THREE.BoxGeometry(.57,.055,.38),mat(0x394b40));brim.position.set(0,.34,.03);headRig.add(brim);
 // Backpack and straps
 const pack=new THREE.Mesh(new THREE.BoxGeometry(.48,.58,.25),strap);pack.position.set(0,1.32,-.39);pack.castShadow=true;visual.add(pack);
 const packTop=new THREE.Mesh(new THREE.BoxGeometry(.42,.22,.28),vest);packTop.position.set(0,1.08,-.42);visual.add(packTop);
 for(let x of [-.23,.23]){const strapMesh=new THREE.Mesh(new THREE.BoxGeometry(.07,.58,.09),strap);strapMesh.position.set(x,1.35,-.22);visual.add(strapMesh);}
 const sidePack=new THREE.Mesh(new THREE.BoxGeometry(.18,.28,.18),vest);sidePack.position.set(-.38,1.18,-.02);visual.add(sidePack);
 // Articulated arms with separate forearms for elbow bend
 const arms=[],legs=[],forearms=[],feet=[];
 for(let side of [-1,1]){
  const arm=new THREE.Group();arm.position.set(side*.48,1.58,0);visual.add(arm);
  const upper=new THREE.Mesh(new THREE.CapsuleGeometry(.13,.36,4,9),shirt);upper.position.y=-.22;upper.castShadow=true;arm.add(upper);
  const elbow=new THREE.Mesh(new THREE.SphereGeometry(.12,10,8),vest);elbow.position.y=-.43;arm.add(elbow);
  const foreRig=new THREE.Group();foreRig.position.set(0,-.43,.02);arm.add(foreRig);
  const fore=new THREE.Mesh(new THREE.CapsuleGeometry(.115,.32,4,9),shirt);fore.position.set(0,-.2,.015);fore.rotation.x=-.12;fore.castShadow=true;foreRig.add(fore);
  const hand=new THREE.Mesh(new THREE.SphereGeometry(.105,10,8),skin);hand.position.set(0,-.41,.06);foreRig.add(hand);
  arms.push(arm);forearms.push(foreRig);
  const leg=new THREE.Group();leg.position.set(side*.2,.88,0);visual.add(leg);
  const thigh=new THREE.Mesh(new THREE.CapsuleGeometry(.16,.39,4,9),pants);thigh.position.y=-.22;thigh.castShadow=true;leg.add(thigh);
  const knee=new THREE.Mesh(new THREE.SphereGeometry(.145,10,8),pants);knee.position.y=-.43;leg.add(knee);
  const shinRig=new THREE.Group();shinRig.position.set(0,-.43,.015);leg.add(shinRig);
  const shin=new THREE.Mesh(new THREE.CapsuleGeometry(.135,.34,4,9),pants);shin.position.set(0,-.2,0);shin.castShadow=true;shinRig.add(shin);
  const boot=new THREE.Mesh(new THREE.BoxGeometry(.27,.18,.4),boots);boot.position.set(0,-.43,.09);boot.castShadow=true;shinRig.add(boot);
  legs.push(leg);feet.push(shinRig);
 }
 g.add(visual);g.userData={legs,arms,forearms,feet,visual,torso,headRig,parachute:null,walk:0,gait:0,animBlend:0};return g;
}
function animateCharacter(g,dt,speed,grounded,verticalSpeed=0){
 const u=g.userData;if(!u?.visual)return;
 const moving=speed>.12,run=speed>8.1,target=moving?1:0;
 u.animBlend=THREE.MathUtils.damp(u.animBlend,target, moving?11:9,dt);
 const rate=run?13.2:8.8;u.gait+=dt*(moving?rate:2.2);
 const phase=u.gait,blend=u.animBlend;
 const stride=(run?.78:.55)*blend;
 const jumpBlend=grounded?0:THREE.MathUtils.clamp(Math.abs(verticalSpeed)/7,0,1);
 const airborne=!grounded;
 const legA=Math.sin(phase)*stride,legB=Math.sin(phase+Math.PI)*stride;
 u.legs[0].rotation.x=THREE.MathUtils.damp(u.legs[0].rotation.x,airborne?-.28:legA,15,dt);
 u.legs[1].rotation.x=THREE.MathUtils.damp(u.legs[1].rotation.x,airborne?-.28:legB,15,dt);
 u.feet[0].rotation.x=THREE.MathUtils.damp(u.feet[0].rotation.x,airborne?.48:Math.max(0,-legA)*.72,13,dt);
 u.feet[1].rotation.x=THREE.MathUtils.damp(u.feet[1].rotation.x,airborne?.48:Math.max(0,-legB)*.72,13,dt);
 const armSwing=run?.72:.48;
 u.arms[0].rotation.x=THREE.MathUtils.damp(u.arms[0].rotation.x,airborne?-.9:-legA*armSwing-.04,13,dt);
 u.arms[1].rotation.x=THREE.MathUtils.damp(u.arms[1].rotation.x,airborne?-.9:-legB*armSwing-.04,13,dt);
 u.forearms[0].rotation.x=THREE.MathUtils.damp(u.forearms[0].rotation.x,airborne?-1.05:-.18-Math.max(0,legA)*.35,12,dt);
 u.forearms[1].rotation.x=THREE.MathUtils.damp(u.forearms[1].rotation.x,airborne?-1.05:-.18-Math.max(0,legB)*.35,12,dt);
 const bob=grounded?Math.abs(Math.sin(phase*2))*(run?.075:.035)*blend:0;
 u.visual.position.y=THREE.MathUtils.damp(u.visual.position.y,airborne?-.035:bob,12,dt);
 u.torso.rotation.x=THREE.MathUtils.damp(u.torso.rotation.x,airborne?-.12:(run?-.09:-.025)*blend,9,dt);
 u.torso.rotation.z=THREE.MathUtils.damp(u.torso.rotation.z,Math.sin(phase)*.035*blend,10,dt);
 u.headRig.rotation.x=THREE.MathUtils.damp(u.headRig.rotation.x,airborne?.08:0,8,dt);
}
function addParachute(g){if(g.userData.parachute)return;const group=new THREE.Group();const dome=new THREE.Mesh(new THREE.SphereGeometry(2.8,20,12,0,Math.PI*2,0,Math.PI/2),M.parachute);dome.position.y=4.5;group.add(dome);const lineMat=new THREE.LineBasicMaterial({color:0x29352f});for(let i=0;i<8;i++){const a=i*Math.PI/4,pts=[new THREE.Vector3(2.3*Math.cos(a),4.6,2.3*Math.sin(a)),new THREE.Vector3(0,1.9,0)];group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),lineMat));}g.add(group);g.userData.parachute=group;}
function addRemote(p){const g=makeCharacter(false);g.position.set(p.x,p.y,p.z);scene.add(g);remoteMeshes.set(p.id,g);if(!p.landed)addParachute(g);}
function buildPlane(){plane=new THREE.Group();const body=new THREE.Mesh(new THREE.CapsuleGeometry(1.1,11,4,8),mat(0x59645e));body.rotation.z=Math.PI/2;plane.add(body);const wing=addBox(2,.22,22,M.dark,0,0,0);plane.add(wing);plane.position.set(-115,84,-8);scene.add(plane);}
function animate(){requestAnimationFrame(animate);if(!started)return;const dt=Math.min(clock.getDelta(),.045);if(waterShader)waterShader.uniforms.uTime.value+=dt;const forward=new THREE.Vector3(Math.sin(yaw),0,Math.cos(yaw)),right=new THREE.Vector3(forward.z,0,-forward.x);let move=new THREE.Vector3();if(keys.KeyW)move.add(forward);if(keys.KeyS)move.sub(forward);if(keys.KeyD)move.add(right);if(keys.KeyA)move.sub(right);if(touchMove.y<-.08)move.add(forward.clone().multiplyScalar(-touchMove.y));if(touchMove.y>.08)move.sub(forward.clone().multiplyScalar(touchMove.y));if(touchMove.x>.08)move.add(right.clone().multiplyScalar(touchMove.x));if(touchMove.x<-.08)move.sub(right.clone().multiplyScalar(-touchMove.x));const speed=((keys.ShiftLeft||touchState.run)?10.5:6.4)*(phase==='drop'?.72:1);if(move.lengthSq())move.normalize().multiplyScalar(speed*dt);me.position.add(move);me.position.x=THREE.MathUtils.clamp(me.position.x,-116,116);me.position.z=THREE.MathUtils.clamp(me.position.z,-116,116);
 if(phase==='drop'){if(me.position.y>0){velocityY=Math.max(-7,velocityY-3.2*dt);me.position.y=Math.max(0,me.position.y+velocityY*dt);addParachute(me);if(me.position.y===0){phase='survival';me.userData.parachute?.removeFromParent();me.userData.parachute=null;toast('착륙 완료! 안전 구역으로 이동하세요.');}}}else{const floor=heightAt(me.position.x,me.position.z);if((keys.Space||touchState.jump)&&onGround){velocityY=7;onGround=false;}velocityY-=19*dt;me.position.y+=velocityY*dt;if(me.position.y<=floor){me.position.y=floor;velocityY=0;onGround=true;}}
 me.rotation.y=yaw;const actualSpeed=move.length()/Math.max(dt,.001);animateCharacter(me,dt,actualSpeed,onGround,velocityY);
 if(firstPerson){camera.position.set(me.position.x,me.position.y+1.62,me.position.z);const viewDir=new THREE.Vector3(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));camera.lookAt(camera.position.clone().add(viewDir.multiplyScalar(18)));}else{const camOffset=new THREE.Vector3(0,2.5,camDistance);camOffset.z=-camDistance;camOffset.applyAxisAngle(new THREE.Vector3(0,1,0),yaw);camera.position.copy(me.position).add(camOffset);camera.lookAt(me.position.x,me.position.y+1.35,me.position.z);}
 const t=performance.now();if(t-lastMove>55){lastMove=t;send({type:'move',x:me.position.x,y:me.position.y,z:me.position.z,yaw});}
 for(const [id,p] of remote){const g=remoteMeshes.get(id);if(!g)continue;const prevX=g.position.x,prevZ=g.position.z;g.position.lerp(p.target,1-Math.exp(-12*dt));g.rotation.y=p.yaw;g.visible=p.alive;if(p.landed&&g.userData.parachute){g.userData.parachute.removeFromParent();g.userData.parachute=null;}if(!p.landed&&!g.userData.parachute)addParachute(g);const remoteSpeed=Math.hypot(g.position.x-prevX,g.position.z-prevZ)/Math.max(dt,.001)*1.8;animateCharacter(g,dt,remoteSpeed,p.landed,0);}
 if(phase==='drop'){const remain=Math.max(0,Math.ceil((phaseEnd-Date.now())/1000));$('timer').textContent=`착륙까지 ${remain}초`;$('phaseBanner').textContent='낙하산 착륙';if(plane){plane.position.x=-115+(1-remain/18)*230;plane.position.z=-8;}}else{$('timer').textContent='안전 구역 안에서 생존하세요';$('phaseBanner').textContent='생존 단계';}
 let nearest=99;for(const g of lootMeshes.values())if(!g.userData.opened)nearest=Math.min(nearest,Math.hypot(me.position.x-g.position.x,me.position.z-g.position.z));$('lootHint').textContent=nearest<5.5?'보급 상자 근처 · E 키로 열기':'';if(zoneRing){zoneRing.scale.set(zoneRadius,zoneRadius,1);zoneWall.scale.set(zoneRadius,1,zoneRadius);zoneWall.position.set(0,21,0);$('zone').textContent=Math.round(zoneRadius);}
 renderer.render(scene,camera);
}
function showResults(m){$('end').style.display='grid';$('endTitle').textContent=m.winner?`${m.winner} 생존 성공!`:'경기 종료';$('endText').textContent=m.winner?`${m.winner} 플레이어가 마지막까지 살아남았습니다.`:'마지막 생존자가 결정되지 않았습니다.';$('ranking').innerHTML=(m.ranking||[]).map(p=>`<div class="rankrow"><span>${p.rank}위 · ${escapeHtml(p.name)}</span><span>${p.alive?'생존':'탈락'} · ${p.hp} HP</span></div>`).join('');}
