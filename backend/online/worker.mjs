import {initial,step,target,steer} from './physics.mjs';

const ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE=/^[A-Z2-9]{10}$/;
// An unconfirmed code (its host's socket not yet reported open) stays listed
// this long. A confirmed host stays listed for as long as their room stays
// open (EMPTY_MS after the Room reported ready), so anyone shown as searching
// can be matched. If the host closed their tab, the joiner gets a 404 from the
// room and asks again.
const HOLD_MS=30000;
// An unconfirmed code is still offered this soon after it was issued.
const FRESH_MS=8000;
// A code offered to a joiner stays listed; if the Room hasn't reported the
// pair (/paired) this soon after the offer, it is offered to someone else.
const OFFER_MS=5000;
// Most waiting rooms the lobby remembers at once. Past this, the oldest
// unconfirmed code is dropped first; a confirmed waiting host never is.
const MAX_WAITING=32;
// ⚠️ Waiting hosts per IP (ready or not). Without it one script could open room
// after room (each /match + socket marks a host ready, and ready hosts are never
// evicted), so real players were paired into idle sockets. Two leaves room for
// two people on one home network. (Security audit 2026-11-15, lobby poisoning.)
const MAX_PER_IP=2;
// A room nobody else has joined is closed this long after its first player.
const EMPTY_MS=60000;
// A finished match stays open this many 60 Hz ticks (~5 s) so both players
// see the result, then closes.
const END_TICKS=300;
// Lag compensation: a move is stamped with the tick the player made it on. One
// that arrives late is put back on that tick and the ticks since are replayed,
// at most this many (150 ms). Never past a goal: goals are final.
export const REWIND=9;
// A move stamped ahead of the server waits for its tick, at most this many.
export const LEAD=12;
// People who may watch one room (a room code opened once both players are in).
export const MAX_WATCHERS=20;
const copy=s=>({...s,score:[...s.score],paddles:s.paddles.map(p=>({...p})),puck:{...s.puck}});

function newCode(){
  return Array.from(crypto.getRandomValues(new Uint8Array(10)),n=>ALPHABET[n%32]).join('');
}
function allowed(env,origin){
  return (env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean).includes(origin);
}
function cors(origin){
  return {'Access-Control-Allow-Origin':origin,'Vary':'Origin','Cache-Control':'no-store'};
}

export default {async fetch(request,env){
  const url=new URL(request.url),origin=request.headers.get('Origin');

  if(request.method==='OPTIONS'){
    if(!allowed(env,origin))return new Response('Forbidden',{status:403});
    return new Response(null,{status:204,headers:{...cors(origin),
      'Access-Control-Allow-Methods':'GET,OPTIONS','Access-Control-Allow-Headers':'content-type','Access-Control-Max-Age':'86400'}});
  }

  if(!allowed(env,origin))return new Response('Forbidden',{status:403});

  // Per-IP rate limit on matchmaking and room sockets (binding optional).
  if(env.MATCH_LIMIT&&(url.pathname==='/match'||url.pathname.startsWith('/room/'))){
    const {success}=await env.MATCH_LIMIT.limit({key:request.headers.get('CF-Connecting-IP')||'unknown'});
    if(!success)return new Response('Too many requests',{status:429,headers:cors(origin)});
  }

  // Quick match: pair whoever is waiting with whoever asks next. One lobby for
  // the whole game, so any two visitors meet without exchanging anything.
  if(url.pathname==='/match'){
    const res=await env.LOBBY.get(env.LOBBY.idFromName('global')).fetch(request);
    const body=await res.text();
    return new Response(body,{status:res.status,headers:{...cors(origin),'content-type':'application/json'}});
  }

  const room=url.pathname.startsWith('/room/')?url.pathname.slice(6):'';
  if(!CODE.test(room))return new Response('Invalid room',{status:400,headers:cors(origin)});
  if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')
    return new Response('WebSocket required',{status:426,headers:cors(origin)});
  return env.ROOMS.get(env.ROOMS.idFromName('/room/'+room)).fetch(request);
}};

// Quick-match lobby. A code is only offered to a second player once its host's
// socket is actually open in the Room (the Room calls /ready), until that room
// closes EMPTY_MS later, and never to a request from the host's own IP. /ready, /paired and /gone are
// only reachable from the Room: the public Worker forwards nothing but /match.
//
// Offering a code does not remove it. It stays listed until the Room reports
// that the second player connected (/paired) or that the room closed (/gone).
// An offer nobody acts on within OFFER_MS lapses and the code goes to the next
// arrival, and the IP that let it lapse is not offered that code again. So one
// visitor calling /match over and over can't take every waiting host out of
// circulation and strand them until EMPTY_MS.
export class Lobby {
  constructor(ctx){this.ctx=ctx;this.waiting=[];}
  async fetch(request){
    const url=new URL(request.url),now=Date.now(),code=url.searchParams.get('code');
    this.waiting=this.waiting.filter(w=>w.ready?now-(w.readyAt||w.ts)<EMPTY_MS:now-w.ts<=HOLD_MS);
    if(url.pathname==='/ready'){
      const w=this.waiting.find(w=>w.code===code);
      if(w&&!w.ready){w.ready=true;w.readyAt=now;}
      return new Response(null,{status:204});
    }
    // Both players are in (/paired), or the room closed because the host left or
    // the match ended (/gone): stop offering its code.
    if(url.pathname==='/paired'||url.pathname==='/gone'){
      this.waiting=this.waiting.filter(w=>w.code!==code);
      return new Response(null,{status:204});
    }
    const ip=request.headers.get('CF-Connecting-IP')||'';
    for(const w of this.waiting)if(w.offer&&now-w.offer.at>OFFER_MS){if(w.offer.ip)w.declined.add(w.offer.ip);w.offer=null;}
    // Offerable to this request: not the host's own IP, not an IP that already let
    // an offer of it lapse, and not currently offered to somebody else (a repeat
    // ask from the same IP, e.g. a quick retry, gets the same code back without
    // extending the offer).
    const free=w=>!(ip&&w.ip===ip)&&!(ip&&w.declined.has(ip))&&(!w.offer||w.offer.ip===ip);
    // Prefer a host whose socket is confirmed open. Failing that, offer a code
    // handed out in the last FRESH_MS (its host is most likely still
    // connecting) so two players who tap at the same moment still meet; a
    // stale unconfirmed code is never offered, so a flood of abandoned codes
    // can't strand real players.
    let i=this.waiting.findIndex(w=>w.ready&&free(w));
    if(i<0)i=this.waiting.findIndex(w=>!w.ready&&now-w.ts<=FRESH_MS&&free(w));
    let body;
    if(i>=0){const w=this.waiting[i];w.offer??={ip,at:now};body={code:w.code,create:false};}
    else{
      // At most one unopened code per IP: asking again before that room is open
      // returns the same code instead of listing another.
      const mine=ip&&this.waiting.find(w=>w.ip===ip&&!w.ready);
      if(mine)body={code:mine.code,create:true};
      else if(ip&&this.waiting.filter(w=>w.ip===ip).length>=MAX_PER_IP)
        return new Response(JSON.stringify({error:'busy'}),{status:429,headers:{'content-type':'application/json'}});
      else{
        const fresh={code:newCode(),ts:now,readyAt:0,ip,ready:false,offer:null,declined:new Set()};
        this.waiting.push(fresh);
        // Over the limit: drop the oldest unconfirmed code (never a confirmed
        // waiting host, never the code just issued).
        while(this.waiting.length>MAX_WAITING){
          const k=this.waiting.findIndex(w=>!w.ready&&w!==fresh);
          if(k<0)break;
          this.waiting.splice(k,1);
        }
        body={code:fresh.code,create:true};
      }
    }
    return new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
  }
}

export class Room {
  constructor(ctx,env){this.ctx=ctx;this.env=env;this.players=[];this.watchers=[];this.timer=null;this.reset();}
  // targets: where each hand wants its paddle. inputs: recent moves by tick.
  // past: the table before each recent tick. floor: no rewinding before this tick.
  reset(){this.state=initial();this.targets=[null,null];this.ticks=0;this.endAt=0;this.t0=0;this.inputs=[];this.past=[];this.floor=0;this.lastAt=[0,0];}
  // Tells the lobby about this room without holding up the caller.
  tellLobby(path){
    if(!this.code||!this.env||!this.env.LOBBY)return;
    try{
      const lobby=this.env.LOBBY.get(this.env.LOBBY.idFromName('global'));
      const sent=Promise.resolve(lobby.fetch('https://lobby/'+path+'?code='+encodeURIComponent(this.code))).catch(()=>{});
      this.ctx.waitUntil?.(sent);
    }catch{}
  }
  // Ends the match: stops the loop, resets the table, closes every socket.
  end(){
    this.tellLobby('gone');
    clearInterval(this.timer);this.timer=null;const peers=[...this.players,...this.watchers];this.players=[];this.watchers=[];this.reset();for(const ws of peers)try{ws.close(1000,'Match ended');}catch{}}
  // EMPTY_MS after the first player arrived: nobody joined, so close the room.
  async alarm(){if(this.players.length===1)this.end();}
  send(msg){const text=JSON.stringify(msg);for(const ws of [...this.players,...this.watchers])try{ws.send(text);}catch{}}
  // One tick: apply the moves stamped with it, then move paddles and puck.
  tick(){
    const n=this.ticks,goals=this.state.score[0]+this.state.score[1];
    this.past.push({tick:n,state:copy(this.state),targets:[...this.targets]});
    if(this.past.length>REWIND)this.past.shift();
    for(const i of this.inputs)if(i.at===n)this.targets[i.player]={...i.to};
    steer(this.state,this.targets);step(this.state);this.ticks++;
    if(this.state.score[0]+this.state.score[1]!==goals)this.floor=this.ticks;
  }
  // One message's worth of moves, oldest first, then a single replay if any were late.
  play(player,moves){
    let from=this.ticks;for(const [to,at] of moves)from=Math.min(from,this.input(player,to,at));
    const now=this.ticks;if(from>=now||!this.timer)return;
    const k=this.past.findIndex(p=>p.tick===from);if(k<0)return;
    const was=this.past[k];this.past.length=k;
    this.state=copy(was.state);this.targets=[...was.targets];this.ticks=from;
    while(this.ticks<now)this.tick();
  }
  // Files one move under its tick and returns that tick.
  input(player,to,at){
    const now=this.ticks,oldest=Math.max(this.floor,this.lastAt[player],this.past.length?this.past[0].tick:now);
    // Pages from before moves were stamped send no tick: theirs count from now.
    at=Number.isInteger(at)?Math.min(Math.max(at,Math.min(oldest,now)),now+LEAD):now;
    at=Math.max(at,this.lastAt[player]);this.lastAt[player]=at;
    this.inputs=this.inputs.filter(i=>i.at>=now-REWIND&&!(i.at===at&&i.player===player));
    this.inputs.push({player,to,at});return at;
  }
  // The timer runs a little slow under load, so extra ticks keep the match on the clock.
  run(){
    const due=Math.floor((Date.now()-this.t0)*.06)-this.ticks;
    if(due>30)this.t0=Date.now()-(this.ticks+1)/.06;
    let show=false;
    for(let n=due>30?1:Math.max(1,Math.min(6,due));n>0;n--){
      this.tick();if(this.ticks%2===0)show=true;
      if(this.state.winner&&!this.endAt)this.endAt=this.ticks+END_TICKS;
      if(this.ticks>60*600||(this.endAt&&this.ticks>=this.endAt)){this.end();return;}
    }
    if(show){const msg={type:'state',state:this.state,tick:this.ticks};if(this.watchers.length)msg.watching=this.watchers.length;this.send(msg);}
  }
  // Clock sync: hand the player's own time back with the match clock beside it.
  pong(ws,t){
    if(!Number.isFinite(t))return;
    const msg={type:'pong',t};if(this.timer)msg.tick=Math.max(this.ticks,Math.min(this.ticks+1,(Date.now()-this.t0)*.06));
    try{ws.send(JSON.stringify(msg));}catch{}
  }
  async fetch(request){
    const url=new URL(request.url),create=url.searchParams.get('create')==='1';
    if(this.players.length===0&&!create)return new Response('Room not found',{status:404});
    const watch=this.players.length>=2&&!create&&url.searchParams.get('watch')==='1';
    if(watch?this.watchers.length>=MAX_WATCHERS:this.players.length>=2||this.players.length&&create)return new Response('Room full',{status:409});
    const pair=new WebSocketPair(),[client,server]=Object.values(pair);server.accept();
    let lastPing=0;
    if(watch){
      this.watchers.push(server);
      server.send(JSON.stringify({type:'joined',player:0,watching:true}));
      server.addEventListener('message',e=>{
        if(typeof e.data!=='string'||e.data.length>256)return;
        const now=Date.now();if(now-lastPing<100)return;lastPing=now;
        try{const m=JSON.parse(e.data);if(m.type==='ping')this.pong(server,m.t);}catch{}
      });
      const gone=()=>{this.watchers=this.watchers.filter(w=>w!==server);};
      server.addEventListener('close',gone,{once:true});server.addEventListener('error',gone,{once:true});
      return new Response(null,{status:101,webSocket:client});
    }
    const player=this.players.length;this.players.push(server);
    // Moves arrive bunched together on a shaky connection, so a short burst is let
    // through; over time it is still one per 14 ms.
    let spare=8,last=Date.now();
    if(player===0){
      this.code=url.pathname.slice(6);
      await this.ctx.storage.setAlarm(Date.now()+EMPTY_MS);
      // the host is connected: the lobby may now offer this code
      if(create&&this.env&&this.env.LOBBY){
        const lobby=this.env.LOBBY.get(this.env.LOBBY.idFromName('global'));
        try{await lobby.fetch('https://lobby/ready?code='+encodeURIComponent(url.pathname.slice(6)));}catch{}
      }
    }
    server.send(JSON.stringify({type:'joined',player}));
    // Tell the player already waiting that someone arrived, so the host's UI can
    // stop saying "waiting" before the first state frame lands.
    if(this.players.length===2){
      for(const ws of this.players)try{ws.send(JSON.stringify({type:'ready'}));}catch{}
      // the second player is in: the lobby stops offering this code
      this.tellLobby('paired');
    }
    server.addEventListener('message',e=>{
      if(typeof e.data!=='string'||e.data.length>256)return;
      const now=Date.now();spare=Math.min(8,spare+(now-last)/14);last=now;if(spare<1)return;spare--;
      try{const m=JSON.parse(e.data);
        if(m.type==='move'){
          // path: up to 4 earlier hand positions since the last message, as [x,y,tick]
          const path=Array.isArray(m.path)?m.path.slice(0,4).filter(Array.isArray):[];
          const moves=[...path,[m.x,m.y,m.at]].map(([x,y,at])=>[target(player,x,y),at]).filter(([t])=>t);
          if(moves.length)this.play(player,moves);
        }
        else if(m.type==='ping'&&now-lastPing>=100){lastPing=now;this.pong(server,m.t);}
      }catch{}
    });
    const close=()=>{if(!this.players.includes(server))return;this.end();};
    server.addEventListener('close',close,{once:true});server.addEventListener('error',close,{once:true});
    if(this.players.length===2&&!this.timer){this.reset();this.t0=Date.now();this.timer=setInterval(()=>this.run(),1000/60);}
    return new Response(null,{status:101,webSocket:client});
  }
}
