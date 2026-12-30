// Online play over a slow connection: the real Room and the real player-side code
// (assets/online-net.mjs) joined by a made-up network with delay and jitter.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createNet} from '../assets/online-net.mjs';
import {Room,REWIND,LEAD,MAX_WATCHERS} from '../backend/online/worker.mjs';
import {initial,MAX_SPEED} from '../backend/online/physics.mjs';

class FakeWS{constructor(){this.l={};this.sent=[];}accept(){}send(m){this.sent.push(m);this.out?.(m);}close(){this.closed=true;}
  addEventListener(t,f){(this.l[t]??=[]).push(f);}emit(t,e){for(const f of this.l[t]||[])f(e);}}
// One match on a fake clock. oneWay/jitter in ms; the players' own clocks differ wildly.
async function world(fn,{oneWay=60,jitter=0,seed=7}={}){
  const real={R:globalThis.Response,P:globalThis.WebSocketPair,SI:globalThis.setInterval,CI:globalThis.clearInterval,D:Date.now};
  let now=1e6,loop=null,rnd=seed;const queue=[],socks=[],rand=()=>(rnd=rnd*16807%2147483647)/2147483647;
  globalThis.WebSocketPair=class{constructor(){const s=new FakeWS();socks.push(s);this[0]=new FakeWS();this[1]=s;}};
  globalThis.Response=class extends real.R{constructor(b,i){if(i&&i.status===101)super(null,{status:200});else super(b,i);}};
  globalThis.setInterval=f=>{loop=f;return 1;};globalThis.clearInterval=()=>{loop=null;};Date.now=()=>Math.floor(now);
  try{
    const room=new Room({storage:{setAlarm:async()=>{}}},{}),people=[];
    const later=(line,f)=>{const at=Math.max(now+oneWay+rand()*jitter,line.free||0);line.free=at;queue.push({at,f});};
    const join=async(query,skew)=>{
      const res=await room.fetch(new Request('https://room.example/room/ABCDEFGHJK'+query,{headers:{Upgrade:'websocket'}}));if(res.status!==200)return res.status;
      const ws=socks.at(-1),down={},up={},p={net:createNet(),ws,time:()=>now+skew,say:m=>later(up,()=>ws.emit('message',{data:JSON.stringify(m)}))};
      const hear=raw=>later(down,()=>{const m=JSON.parse(raw);p.last=m;
        if(m.type==='joined')p.net.joined(m.player,m.watching);if(m.type==='pong')p.net.pong(m,p.time());if(m.type==='state')p.net.state(m,p.time());});
      ws.out=hear;ws.sent.forEach(hear);people.push(p);return p;
    };
    let nextLoop=now,ms=0;
    const run=(length,each)=>{const end=now+length;while(now<end){now+=1;ms++;
      queue.sort((a,b)=>a.at-b.at);while(queue.length&&queue[0].at<=now)queue.shift().f();
      if(loop&&now>=nextLoop){loop();nextLoop=now+17.2;} // about 58 a second, as measured live
      if(ms%250===0)for(const p of people)p.say(p.net.ping(p.time()));
      if(ms%16===0){each?.(now);for(const p of people){const m=p.net.outgoing(p.time());if(m)p.say(m);}}}};
    await fn({room,join,run,get now(){return now;}});
  }finally{globalThis.Response=real.R;globalThis.WebSocketPair=real.P;globalThis.setInterval=real.SI;globalThis.clearInterval=real.CI;Date.now=real.D;}
}
const pair=async w=>[await w.join('?create=1',5000),await w.join('',-987654)];
const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

test('your paddle moves on the next frame, not after a round trip',()=>world(async w=>{
  const [a]=await pair(w);w.run(1500);
  a.net.move(.9,1.2,a.time());const from=a.net.view(a.time()).paddles[0];w.run(33);
  assert.ok(gap(a.net.view(a.time()).paddles[0],from)>.05,'paddle still waiting for the server');
  assert.ok(gap(w.room.state.paddles[0],{x:.5,y:1.6})<1e-9,'the server has not even heard yet');
  w.run(600);assert.ok(gap(a.net.view(a.time()).paddles[0],{x:.9,y:1.2})<1e-3);assert.ok(gap(w.room.state.paddles[0],{x:.9,y:1.2})<1e-9);
},{oneWay:100}));

test('the end of a swipe is always sent, however fast it stops',()=>world(async w=>{
  const [a]=await pair(w);w.run(1000);
  for(let i=1;i<=10;i++)a.net.move(.5+i*.03,1.6,a.time()); // all inside one 30 ms window
  w.run(500);assert.ok(Math.abs(w.room.state.paddles[0].x-.8)<1e-9);
}));

test('both players agree on the server clock although their own clocks differ',()=>world(async w=>{
  const [a,b]=await pair(w);w.run(3000);
  a.net.move(.4,1.5,a.time());b.net.move(.6,.4,b.time());
  const m=a.net.outgoing(a.time()),n=b.net.outgoing(b.time());
  assert.ok(Math.abs(m.at-n.at)<=2,`${m.at} vs ${n.at}`);
  assert.ok(Math.abs(m.at-(w.room.ticks+4))<=2,`stamped ${m.at}, server on ${w.room.ticks}`);
},{oneWay:60,jitter:25}));

test('the other player glides: no freezes and no jumps between updates',()=>world(async w=>{
  const [a,b]=await pair(w);w.run(1500);
  let prev=null,still=0,big=0,frames=0;const t0=w.now;
  w.run(3000,now=>{const s=(now-t0)/1000;b.net.move(.5+.35*Math.sin(s*3),.4,b.time());
    const x=a.net.view(a.time()).paddles[1].x;
    if(prev!==null&&s>.6){frames++;const d=Math.abs(x-prev),speed=Math.abs(Math.cos((s-.17)*3));if(d<1e-6&&speed>.4)still++;big=Math.max(big,d);}prev=x;});
  assert.ok(still/frames<.03,`${still} frozen of ${frames}`);assert.ok(big<.06,`jump ${big}`);
},{oneWay:60,jitter:20}));

for(const [oneWay,jitter] of [[20,5],[60,20],[110,30]])
test(`you hit the puck you see (${oneWay*2} ms round trip, ${jitter} ms jitter)`,()=>world(async w=>{
  const [a,b]=await pair(w),r=w.room;w.run(1200);
  // each plays the puck on their own screen; count hits a player sees and hits the server gives
  const seen=[0,0],given=[0,0],prev=[0,0],hand=[{x:.5,y:1.6},{x:.5,y:.2}];let jump=0,frames=0,last=null,before=0,serves=0,served=0;
  w.run(300000,()=>{
    [a,b].forEach((p,i)=>{const v=p.net.view(p.time()),k=v.puck,home=i?.2:1.6,mine=i?k.y<.8:k.y>1,coming=i?k.vy<0:k.vy>0;
      // strike through the puck when it gets close, otherwise wait at home in line with it
      const y=mine&&coming&&Math.abs(k.y-home)<.45?k.y+(i?.03:-.03):home;
      const h=hand[i];h.x+=(k.x+.02*Math.sin(w.now/300+i)-h.x)*.3;h.y+=(y-h.y)*.3;p.net.move(h.x,h.y,p.time());
      const back=(i?k.y<.08:k.y>1.72)||w.now-served<300; // off the end wall, or the test's own re-serve
      if(Math.abs(k.vy)>.2){if(mine&&!back&&(i?prev[i]<0&&k.vy>0:prev[i]>0&&k.vy<0))seen[i]++;prev[i]=k.vy;}
      if(!i){const g=v.score[0]+v.score[1];if(last&&last.g===g&&w.now-served>600){frames++;if(gap(k,last)>.12)jump++;}last={x:k.x,y:k.y,g};}});
    const {vy,y}=r.state.puck;
    if(Math.abs(vy)>.2){if(w.now-served<300){}else if(before>0&&vy<0&&y>1&&y<1.72)given[0]++;if(before<0&&vy>0&&y<.8&&y>.08)given[1]++;before=vy;}
    // a puck sliding sideways, or a finished match: serve again
    else if(!r.state.countdown){serves++;served=w.now;r.state.puck={x:.5,y:.9,vx:.3*(serves%3-1),vy:serves%2?.7:-.7};r.past=[];r.floor=r.ticks;}
    if(r.state.winner){served=w.now;r.endAt=0;r.state=initial();r.past=[];r.floor=r.ticks;}
  });
  if(process.env.SHOW)console.log(oneWay,jitter,{seen,given,jump,frames});
  assert.ok(given[0]>25&&given[1]>25,'too few hits to judge: '+given);
  for(const i of [0,1])assert.ok(Math.abs(seen[i]-given[i])<=Math.max(3,given[i]*.12),`player ${i} saw ${seen[i]} hits, server gave ${given[i]}`);
  assert.ok(jump/frames<.01,`${jump} puck jumps in ${frames} frames`);
},{oneWay,jitter}));

test('a late move counts from when it was made',()=>world(async w=>{
  const [a]=await pair(w);w.run(1000);const r=w.room,at=r.ticks-6;
  a.ws.emit('message',{data:JSON.stringify({type:'move',x:.9,y:1.6,at})});
  const moved=r.state.paddles[0].x-.5;assert.ok(Math.abs(moved-Math.min(.4,6*MAX_SPEED/60))<1e-9,'moved '+moved);
}));

test('a late move turns a miss into the save it was, and a goal is never taken back',()=>world(async w=>{
  const [a]=await pair(w);w.run(1000);const r=w.room;
  const shot=()=>{r.state.countdown=0;r.state.paddles[0]={x:.7,y:1.7};r.state.puck={x:.5,y:1.55,vx:0,vy:1.9};r.targets=[null,null];r.past=[];r.inputs=[];r.floor=r.ticks;};
  shot();const t=r.ticks;for(let i=0;i<6;i++)r.tick();assert.ok(r.state.puck.vy>0);
  a.ws.emit('message',{data:JSON.stringify({type:'move',x:.5,y:1.73,at:t})});assert.ok(r.state.puck.vy<0,'the save did not count');
  shot();const score=r.state.score[1];while(r.state.score[1]===score)r.tick();r.tick();
  a.ws.emit('message',{data:JSON.stringify({type:'move',x:.5,y:1.73,at:r.ticks-REWIND})});assert.equal(r.state.score[1],score+1);
}));

test('stamps cannot be abused: bounded both ways, never backwards, never faster than the speed limit',()=>world(async w=>{
  const [a]=await pair(w);w.run(1000);const r=w.room,say=(x,at)=>{r.play(0,[[{x,y:1.6},at]]);};
  say(.93,-1e9);assert.ok(r.state.paddles[0].x-.5<=REWIND*MAX_SPEED/60+1e-9);
  const lastAt=r.lastAt[0];say(.07,lastAt-5);assert.ok(r.lastAt[0]>=lastAt);
  say(.07,1e9);assert.ok(r.lastAt[0]<=r.ticks+LEAD);
  for(const bad of ['5',null,1.5,{}])a.ws.emit('message',{data:JSON.stringify({type:'move',x:.5,y:1.6,at:bad})});
  assert.ok(Number.isInteger(r.lastAt[0]));
  for(let i=0;i<5000;i++)a.ws.emit('message',{data:'{"type":"move","x":0.5,"y":1.6,"at":1}'});
  assert.ok(r.inputs.length<60,'inputs kept: '+r.inputs.length);
}));

test('a page from before moves were stamped still plays, and this page still plays on that server',()=>world(async w=>{
  const [a]=await pair(w);w.run(1000);a.ws.emit('message',{data:'{"type":"move","x":0.8,"y":1.3}'});w.run(400);
  assert.ok(gap(w.room.state.paddles[0],{x:.8,y:1.3})<1e-9);
  const old=createNet();old.joined(0);old.state({type:'state',state:initial()},5);assert.deepEqual(old.view(9),initial());
  old.move(.6,1.5,9);assert.deepEqual(old.outgoing(99),{type:'move',x:.6,y:1.5});
}));

test('the match keeps real time when the timer runs slow',()=>world(async w=>{
  await pair(w);const t=w.room.ticks,n=w.now;w.run(10000);assert.ok(Math.abs((w.room.ticks-t)/((w.now-n)*.06)-1)<.01);
}));

test('a third person with the code watches: sees the match, cannot touch it, and leaving ends nothing',()=>world(async w=>{
  const [a]=await pair(w);w.run(500);
  assert.equal(await w.join('',0),409,'without asking to watch, the room is full');
  const c=await w.join('?watch=1',42);w.run(1500);
  assert.equal(c.net.watching,true);assert.ok(c.net.view(c.time()));
  assert.ok(a.ws.sent.some(m=>JSON.parse(m).watching===1),'the players are told someone is watching');
  c.net.move(.9,1.2,c.time());assert.equal(c.net.outgoing(c.time()),null);
  c.ws.emit('message',{data:'{"type":"move","x":0.9,"y":1.2}'});w.run(300);assert.ok(gap(w.room.state.paddles[0],{x:.5,y:1.6})<1e-9);
  c.ws.emit('close',{});assert.equal(w.room.watchers.length,0);assert.equal(w.room.players.length,2);
  for(let i=0;i<MAX_WATCHERS;i++)assert.notEqual(await w.join('?watch=1',0),409);
  assert.equal(await w.join('?watch=1',0),409,'watchers are capped');
  const d=w.room.watchers[0];w.room.end();assert.equal(d.closed,true);
}));

test('asking to watch an empty room does not open one',async()=>{
  const r=new Room({storage:{setAlarm:async()=>{}}},{});
  assert.equal((await r.fetch(new Request('https://room.example/room/ABCDEFGHJK?watch=1'))).status,404);
});
