// CREASE online, the player's side of the connection. Pure (no DOM, no sockets), so
// tests/online-net.test.mjs runs it against the real server code with a made-up delay.
//
// The server owns the match. This decides what to draw between its updates:
//  - clock sync: ping and pong work out which server tick it is right now
//  - prediction: your paddle, and the puck near you, are run ahead with the server's own
//    physics, to the moment your move will reach it, so your paddle moves when you do
//  - interpolation: the other player is drawn a moment ago, between two real updates
// The puck slides from one time to the other as it crosses the table, so it meets your
// paddle where you see your paddle and theirs where you see theirs.
import {steer,step,target} from '../backend/online/physics.mjs';

const PER_MS=.06;          // server ticks per millisecond
const DELAY=3;             // ticks the other player is drawn behind the newest update
const MAX_LEAD_MS=120;     // furthest your own side is drawn ahead of the server
const MAX_RUN=24;          // ticks to keep going when updates stop arriving
const SEND_MS=30;
const MAX_PATH=4;          // hand positions sent along with one move (the server takes 4)
const EASE_MS=60;          // how fast a wrong guess is smoothed away

const copy=s=>({...s,score:[...s.score],paddles:s.paddles.map(p=>({...p})),puck:{...s.puck}});
const goals=s=>s.score[0]+s.score[1];
const mix=(a,b,k)=>({...b,x:a.x+(b.x-a.x)*k,y:a.y+(b.y-a.y)*k});

export function createNet(){
  let player=0,watching=false,snaps=[],log=[],pings=[],rtt=0,offset=null,aim=null,easedAt=0;
  let unsent=[],lastSend=-1e9,lastY=.9,err=null,errAt=0,raw=null;

  // which tick the server is on at local time `now`
  const clock=now=>{
    if(aim===null)return 0;
    if(offset===null||Math.abs(aim-offset)>12)offset=aim;
    else offset+=(aim-offset)*(1-Math.exp(-Math.max(0,now-easedAt)/400));
    easedAt=now;return now*PER_MS+offset;
  };
  const lead=()=>Math.min(rtt/2+8,MAX_LEAD_MS)*PER_MS;

  function between(t){ // the real updates either side of tick t
    let i=snaps.length-1;while(i>0&&snaps[i-1].tick>=t)i--;
    const b=snaps[i],a=snaps[i-1];
    if(!a||t>=b.tick)return {a:b.state,b:b.state,k:1};
    // a goal puts the puck back on the spot: never draw it sliding there
    if(goals(a.state)!==goals(b.state))return {a:a.state,b:a.state,k:1};
    return {a:a.state,b:b.state,k:Math.max(0,(t-a.tick)/(b.tick-a.tick))};
  }

  function look(now){
    const last=snaps[snaps.length-1],tick=clock(now);
    const seen=Math.min(last.tick,tick-rtt/2*PER_MS-DELAY);
    const past=between(seen);
    const out=copy(last.state);
    if(watching){
      for(let i=0;i<2;i++)out.paddles[i]=mix(past.a.paddles[i],past.b.paddles[i],past.k);
      out.puck=mix(past.a.puck,past.b.puck,past.k);
      return out;
    }
    // run your side forward from the newest update
    const front=Math.max(last.tick,Math.min(tick+lead(),last.tick+MAX_RUN));
    const s=copy(last.state),mine=[null,null],trail=[{puck:{...s.puck},me:{...s.paddles[player]}}];
    for(const i of log)if(i.at<last.tick)mine[player]={...i.to};
    let held=false;
    for(let n=last.tick;n<Math.ceil(front);n++){
      for(const i of log)if(i.at===n)mine[player]={...i.to};
      steer(s,mine);
      if(!held){
        const before={puck:{...s.puck},score:[...s.score],winner:s.winner,countdown:s.countdown};
        step(s);
        // only the server calls a goal: hold the puck at the line until it does
        if(s.score[0]+s.score[1]!==before.score[0]+before.score[1]){Object.assign(s,before);held=true;}
      }
      trail.push({puck:{...s.puck},me:{...s.paddles[player]}});
    }
    const ahead=t=>{const f=Math.min(Math.max(t-last.tick,0),trail.length-1),i=Math.floor(f);
      const a=trail[i],b=trail[Math.min(i+1,trail.length-1)];
      return {puck:mix(a.puck,b.puck,f-i),me:mix(a.me,b.me,f-i)};};
    const puckAt=t=>{if(t>=last.tick)return ahead(t).puck;const g=between(t);return mix(g.a.puck,g.b.puck,g.k);};
    out.paddles[player]=ahead(front).me;
    out.paddles[1-player]=mix(past.a.paddles[1-player],past.b.paddles[1-player],past.k);
    let y=lastY;
    for(let i=0;i<4;i++){
      const near=player?1-y/1.8:y/1.8,k=Math.min(1,Math.max(0,(near-.12)/.4)); // 1 on your half, 0 at their paddle
      const p=puckAt(seen+(front-seen)*k*k*(3-2*k));out.puck=p;y=p.y;
    }
    return out;
  }

  return {
    get ready(){return snaps.length>0;},get rtt(){return rtt;},get watching(){return watching;},
    joined(p,w=false){player=p;watching=!!w;},
    ping:now=>({type:'ping',t:now}),
    pong(m,now){
      const trip=now-m.t;if(!(trip>=0&&trip<5000))return;
      pings.push({trip,off:Number.isFinite(m.tick)?m.tick-(now-trip/2)*PER_MS:null});if(pings.length>8)pings.shift();
      // the quickest recent trip had the least waiting in it, so it tells the time best
      const best=pings.reduce((a,b)=>b.trip<a.trip?b:a);rtt=rtt?rtt+(best.trip-rtt)*.5:best.trip;
      const timed=pings.filter(p=>p.off!==null);
      if(timed.length)aim=timed.reduce((a,b)=>b.trip<a.trip?b:a).off;
    },
    state(m,now){
      if(!Number.isInteger(m.tick)){raw=m.state;return;} // a server without ticks: draw what it says
      const last=snaps[snaps.length-1];if(last&&m.tick<=last.tick)return;
      if(aim===null)aim=m.tick+rtt/2*PER_MS-now*PER_MS;
      const old=last?this.view(now):null,scored=last&&goals(last.state)!==goals(m.state);
      snaps.push({tick:m.tick,state:m.state});while(snaps.length>20)snaps.shift();
      log=log.filter((i,n)=>i.at>=m.tick||n===log.length-1||log[n+1].at>=m.tick);
      if(!old)return;
      // what was on screen against the new answer: carry the gap and shrink it
      const fresh=look(now),gap=(a,b,max)=>{const x=a.x-b.x,y=a.y-b.y;return Math.hypot(x,y)>max?{x:0,y:0}:{x,y};};
      err={puck:scored?{x:0,y:0}:gap(old.puck,fresh.puck,.4),me:gap(old.paddles[player],fresh.paddles[player],.4)};errAt=now;
    },
    // your hand moved: x across [0,1], y along [0,1.8], as the server counts them
    move(x,y,now){
      const to=target(player,x,y);if(!to||watching||!snaps.length&&!raw)return;
      // four decimals travel, so four decimals are played here too: both sides run the same numbers
      to.x=Math.round(to.x*1e4)/1e4;to.y=Math.round(to.y*1e4)/1e4;
      // counts from the next tick: one already on screen is never changed
      const at=Math.ceil(clock(now)+lead()),end=log[log.length-1];
      if(end&&end.at>=at&&unsent.includes(end)){end.to=to;return;}
      const i={at:end?Math.max(at,end.at+1):at,to};log.push(i);unsent.push(i);if(unsent.length>MAX_PATH+1)unsent.shift();
    },
    // the message to send now, if one is due. Called every frame, so the last bit of a
    // swipe always goes out even when the finger stops.
    outgoing(now){
      if(!unsent.length||now-lastSend<SEND_MS)return null;
      const i=unsent.pop(),m={type:'move',x:i.to.x,y:i.to.y};
      // where the hand was between two messages goes along, so the server plays the same swing
      if(snaps.length){m.at=i.at;if(unsent.length)m.path=unsent.map(u=>[u.to.x,u.to.y,u.at]);}
      lastSend=now;unsent=[];return m;
    },
    // the table to draw now, in the same shape the server sends
    view(now){
      if(!snaps.length)return raw;
      const v=look(now);lastY=v.puck.y;
      if(err&&!watching){const k=Math.exp(-Math.max(0,now-errAt)/EASE_MS);
        if(k<.01)err=null;
        else{v.puck.x+=err.puck.x*k;v.puck.y+=err.puck.y*k;const me=v.paddles[player];me.x+=err.me.x*k;me.y+=err.me.y*k;}}
      return v;
    }
  };
}
globalThis.CreaseNet={createNet};
