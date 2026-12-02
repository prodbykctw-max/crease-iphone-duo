// CREASE VR: player options, table-height maths, pinch detection and the
// in-headset options menu layout. Pure functions only (no three.js, no DOM),
// so tests/quest-options.test.mjs can check them in Node.

export const TABLE_MIN=.55, TABLE_MAX=1.15, TABLE_STEP=.025, TABLE_DEFAULT=.8;
// A real air hockey table is about 80 cm high for a standing adult whose eyes
// are about 1.55 m up: roughly 0.52 of eye height. Seated (eyes ~1.15 m) that
// gives ~60 cm, about lap height. Clamped so the table never sinks into the
// floor or rises past the chest.
export const EYE_TO_TABLE=.52;
// The paddle's top sits ~11 cm above the surface and a hand resting on it sits
// a little higher, so "match my hand" puts the surface 10 cm below the palm.
export const HAND_ABOVE_TABLE=.10;

export const DIFFICULTIES=[{key:'easy',label:'NORMAL'},{key:'normal',label:'HARD'},{key:'hard',label:'CTW'}];
export const DEFAULTS=Object.freeze({hand:'right',height:'auto',difficulty:'easy',sound:true,haptics:true,arena:0});
const KEY='crease-vr-options-v1';
export const ARENA_COUNT=10;

export function clampHeight(h){
  if(!Number.isFinite(h))return TABLE_DEFAULT;
  return Math.round(Math.max(TABLE_MIN,Math.min(TABLE_MAX,h))*1000)/1000;
}
export function autoTableHeight(eyeY){
  if(!Number.isFinite(eyeY)||eyeY<.6||eyeY>2.4)return TABLE_DEFAULT;
  return clampHeight(eyeY*EYE_TO_TABLE);
}
export function heightFromHand(handY){return clampHeight(handY-HAND_ABOVE_TABLE);}
export function stepHeight(current,direction){return clampHeight(current+Math.sign(direction)*TABLE_STEP);}

export function sanitize(raw){
  const o={...DEFAULTS};if(!raw||typeof raw!=='object')return o;
  if(raw.hand==='left'||raw.hand==='right')o.hand=raw.hand;
  if(raw.height==='auto')o.height='auto';else if(Number.isFinite(raw.height))o.height=clampHeight(raw.height);
  if(DIFFICULTIES.some(d=>d.key===raw.difficulty))o.difficulty=raw.difficulty;
  if(typeof raw.sound==='boolean')o.sound=raw.sound;
  if(typeof raw.haptics==='boolean')o.haptics=raw.haptics;
  if(Number.isInteger(raw.arena)&&raw.arena>=0&&raw.arena<ARENA_COUNT)o.arena=raw.arena;
  return o;
}
// Storage can be missing, blocked or full (private mode, Quest guest user):
// the game must still run, it just forgets the options.
export function loadOptions(storage){try{return sanitize(JSON.parse(storage?.getItem(KEY)||'null'));}catch{return {...DEFAULTS};}}
export function saveOptions(storage,options){try{storage?.setItem(KEY,JSON.stringify(sanitize(options)));return true;}catch{return false;}}

// Poke: a fingertip that was in front of a panel and crosses its surface
// presses whatever is under it. One press per crossing.
export const POKE_FRONT=.02, POKE_HIT=.004;
export function updatePoke(poke,depth){
  if(!Number.isFinite(depth)){poke.armed=false;return false;}
  if(depth>POKE_FRONT){poke.armed=true;return false;}
  if(poke.armed&&depth<POKE_HIT){poke.armed=false;return true;}
  return false;
}

// Menu canvas is MENU_W x MENU_H pixels, drawn on a 0.72 x 0.584 m panel.
export const MENU_W=1024, MENU_H=830;
// The menu is three screens, one job each, so nothing is crowded and every
// screen has one obvious way back:
//   home      PLAY / RESUME, DAILY, ONLINE, CPU level, and two doors: ARENA and SETTINGS
//   arenas    the ten arenas as pictures (locked ones dimmed)
//   settings  table height, paddle hand, sound, vibration, EXIT VR
// view.arenas: [{index,id,name,unlocked}] from the engine; locked arenas are drawn
// dimmed and are never selectable (the scene refuses them too).
export const MENU_PAGES=['home','arenas','settings'];
export function menuButtons(view){
  const page=MENU_PAGES.includes(view.page)?view.page:'home';
  const b=[],add=(id,label,x,y,w,h,extra)=>b.push({id,label,x,y,w,h,...extra});
  const arenas=view.arenas||[];
  if(page!=='home')add('page:home','BACK',56,124,220,84,{back:true});
  if(page==='arenas'){
    arenas.slice(0,ARENA_COUNT).forEach((a,i)=>{
      const col=i%2,r=Math.floor(i/2);
      add('arena:'+a.index,a.name,56+col*(448+16),232+r*(92+12),448,92,{thumb:a.id,active:view.arena===a.index,locked:!a.unlocked,arena:true});
    });
    return b;
  }
  if(page==='settings'){
    add('lower','−',330,244,90,84);add('raise','+',436,244,90,84);add('auto','AUTO',542,244,150,84,{active:view.height==='auto'});
    add('match',view.calibrating?'HOLD STILL…':'MATCH MY HAND',708,244,260,84,{active:!!view.calibrating});
    add('hand:left','LEFT',330,364,200,84,{active:view.hand==='left'});add('hand:right','RIGHT',546,364,200,84,{active:view.hand==='right'});
    add('sound',view.sound?'ON':'OFF',330,484,200,84,{active:view.sound});
    add('haptics',view.haptics?'ON':'OFF',330,604,200,84,{active:view.haptics});
    if(view.inVR)add('exit','EXIT VR',668,716,300,76);
    return b;
  }
  const live=view.started&&!view.over,d=view.daily;
  const primary=view.over?'REMATCH':view.started?'RESUME':'PLAY';
  if(live){
    add('primary',primary,56,124,416,120,{accent:true,big:true});add('restart','RESTART',488,124,208,120,{big:true});
    if(d)add('daily',d.done?'DAILY DONE':'DAILY #'+d.no,712,124,256,120,{locked:!!d.done,big:true});
  }else{
    add('primary',primary,56,124,d?456:912,120,{accent:true,big:true});
    if(d)add('daily',d.done?'DAILY DONE':'DAILY #'+d.no,528,124,440,120,{locked:!!d.done,big:true});
  }
  add('online','ONLINE',56,264,912,96,{});
  DIFFICULTIES.forEach((df,i)=>add('diff:'+df.key,df.label,330+i*216,384,200,84,{active:view.difficulty===df.key}));
  const cur=arenas.find(a=>a.index===view.arena);
  if(arenas.length)add('page:arenas',cur?cur.name:'ARENA',56,500,448,190,{tile:'arena',thumb:cur&&cur.id,sub:'ARENA'});
  const cm=Number.isFinite(view.tableCm)?Math.round(view.tableCm)+' CM · ':'';
  add('page:settings','SETTINGS',arenas.length?520:56,500,arenas.length?448:912,190,{tile:'settings',sub:cm+(view.hand==='left'?'LEFT':'RIGHT')+' HAND'});
  if(view.inVR)add('exit','EXIT VR',668,716,300,76);
  return b;
}
// Hit slop: a press that lands just outside a button (within SLOP canvas px,
// about 1.4 cm on the panel) still counts, picking the nearest button.
export const SLOP=20;
export function hitButton(buttons,x,y,slop=SLOP){
  let best=null,bestD=Infinity;
  for(const b of buttons){const dx=Math.max(b.x-x,0,x-(b.x+b.w)),dy=Math.max(b.y-y,0,y-(b.y+b.h)),d=Math.hypot(dx,dy);if(d===0)return b;if(d<=slop&&d<bestD){best=b;bestD=d;}}
  return best;
}

// Our own pinch detector for tracked hands (thumb tip to index tip), with
// hysteresis: closes under 2 cm, opens over 4 cm, so one pinch is one click.
export const PINCH_CLOSE=.02, PINCH_OPEN=.04;
export function updatePinch(pinch,distance){
  if(!Number.isFinite(distance))return null;
  if(!pinch.down&&distance<PINCH_CLOSE){pinch.down=true;return 'start';}
  if(pinch.down&&distance>PINCH_OPEN){pinch.down=false;return 'end';}
  return null;
}
// One physical pinch or trigger squeeze is one click, however many detectors
// (ours, the browser's select event) report it.
export const SELECT_GAP_MS=350;
export function acceptSelect(last,key,now,gap=SELECT_GAP_MS){
  const t=last.get(key);if(t!==undefined&&now-t<gap&&now>=t)return false;
  last.set(key,now);return true;
}

// Applies a menu button to the options; returns the action the scene must run.
export function applyButton(options,id){
  if(id.startsWith('diff:')){options.difficulty=id.slice(5);return 'difficulty';}
  if(id.startsWith('hand:')){options.hand=id.slice(5);return 'hand';}
  if(id.startsWith('page:'))return 'page';   // the scene shows that screen
  if(id.startsWith('arena:'))return 'arena'; // the scene checks the arena is unlocked, then sets options.arena
  if(id==='sound'){options.sound=!options.sound;return 'sound';}
  if(id==='haptics'){options.haptics=!options.haptics;return 'haptics';}
  if(id==='auto'){options.height='auto';return 'height';}
  return id; // primary, restart, daily, online, lower, raise, match, exit: handled by the scene
}

// One step back, for the controller A/B/X/Y button and the Esc key. Returns the
// id of the button that does it, so the scene presses exactly what a fingertip
// would: every screen has a way out, and the button never does nothing on a
// screen that has somewhere to go. v: {online:{on,phase,page}|null, page, started, over}.
export function backAction(v){
  const o=v.online;
  if(o&&o.on){
    if(o.phase==='idle')return 'ol:back';                       // keypad -> online home -> options
    if(o.phase==='searching'||o.phase==='connecting'||o.phase==='waiting')return 'ol:cancel';
    if(o.phase==='found'||o.phase==='playing')return 'ol:resume'; // hide the panel, keep the match
    return 'ol:menu';                                           // over / left / lost -> options
  }
  if(v.page&&v.page!=='home')return 'page:home';                  // arenas / settings -> options home
  if(v.started&&!v.over)return 'primary';                        // RESUME
  return null;                                                  // the options menu before a first match is the home screen
}

