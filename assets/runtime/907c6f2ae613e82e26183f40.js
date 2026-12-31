'use strict';
// Only same-origin, content-addressed media. Keep compressed bytes, never an
// unbounded bank of decoded PCM. decodeAudioData takes ownership of its input.
const mediaWindow=(()=>{
 const pending=new Map(), recent=new Map(), backgrounds=new Map();
 let timer=0;
 function bytes(url,priority='high'){
  if(!url)return Promise.reject(Error('Missing media'));
  if(recent.has(url))return Promise.resolve(recent.get(url));
  if(pending.has(url))return pending.get(url).promise;
  const abort=new AbortController(), job={abort};
  const deadline=setTimeout(()=>abort.abort(),8000);
  job.promise=(async()=>{
   for(let attempt=0;;attempt++){
    try{
     const response=await fetch(url,{signal:abort.signal,priority,cache:'force-cache',mode:'same-origin'});
     if(!response.ok)throw Error('HTTP '+response.status);
     const data=await response.arrayBuffer();
     if(!data.byteLength||abort.signal.aborted)throw Error('Unavailable audio');
     recent.set(url,data);
     if(recent.size>10)recent.delete(recent.keys().next().value);
     return data;
    }catch(e){
     if(abort.signal.aborted||attempt||priority==='low')throw e;
     await new Promise(resolve=>setTimeout(resolve,160));
    }
   }
  })().finally(()=>{
   clearTimeout(deadline);
   if(pending.get(url)===job)pending.delete(url);
  });
  pending.set(url,job);
  return job.promise;
 }
 async function decode(context,url,live){
  const data=await bytes(url);
  if(!live())return null;
  return context.decodeAudioData(data.slice(0));
 }
 function trim(keep=new Set()){
  clearTimeout(timer);
  for(const [url,job] of pending)if(!keep.has(url)){
   pending.delete(url);
   job.abort.abort();
  }
 }
 function background(key){
  if(!images[key]||backgrounds.has(key))return;
  const img=new Image();
  img.fetchPriority='low';img.decoding='async';
  img.onerror=()=>backgrounds.delete(key);
  img.src=images[key];backgrounds.set(key,img);
  if(backgrounds.size>2)backgrounds.delete(backgrounds.keys().next().value);
 }
 function plan(restoring=false){
  if(!page||mode==='fast'||document.hidden){trim();return}
  const constrained=navigator.connection?.saveData||/2g/.test(navigator.connection?.effectiveType||'');
  const keep=new Set(),soon=new Set();
  function want(url,future){
   if(!url)return;
   keep.add(url);
   if(future)soon.add(url);
  }
  function collect(id,future){
   if(!prefs.sound)return;
   if(prefs.voice)want(voiceClips[id],future);
   if(prefs.fx){
    const cue=effectClips.pages[id];
    if(cue&&(future||!restoring&&!cue.beforeText))want(effectClips.clips[cue.key],future);
    if(id.startsWith('B07.')&&effectClips.impact)want(effectClips.clips[effectClips.impact],false);
   }
  }
  collect(page.id,false);
  const here=page,art=content.used[page.art]||page.art;
  let cursor=pos,look=page,nextArt,nextActor;
  // Never guess a choice, cross a chapter, or traverse a branch not taken.
  if(!constrained)for(let i=0;i<3&&!look.menu;i++){
   cursor=book.next(cursor);
   if(!cursor){
    const cue=effectClips.chapterEnd;
    if(cue?.durationMs&&cue.after===here.id)collect(cue.id,true);
    break;
   }
   look=book.get(cursor.id);
   if(i<2)collect(look.id,true);
   const key=content.used[look.art]||look.art;
   if(!nextArt&&key!==art&&images[key])nextArt=key;
   if(!nextActor&&look.actor&&look.actor!==page.actor)nextActor=look.actor;
  }
  trim(keep);
  if(prefs.sound&&prefs.voice&&voiceClips[here.id])bytes(voiceClips[here.id]).catch(()=>{});
  if(!constrained)timer=setTimeout(()=>{
   if(scene!=='read'||page!==here||panel.open||document.hidden||mode==='fast')return;
   for(const url of soon)bytes(url,'low').catch(()=>{});
   if(nextActor)preparePortrait(nextActor);
   if(nextArt)background(nextArt);
  },180);
 }
 return {plan,trim,decode};
})();
const volumeNames=[['初雪之约','A Winter Promise'],['晴海之夏','A Summer at Sea'],['解绳之后','After the Rope Is Untied'],['风暴之夜','A Night of Storms'],['深海之歌','A Song of the Deep']];
const preferenceValues={
 lang:[0,1],bilingual:[false,true],sound:[false,true],bgm:[false,true],fx:[false,true],voice:[false,true],
 large:[false,true],pace:[1,1.5,.65],overlay:[false,true],transparency:[0,5,10,15,20,25,30,35,40,45,50]
};

/* Route by stable event ids. No language or DOM state participates in navigation. */
function createBook(parts) {
  const events=new Map(), blocks=new Map(), menus={}, scenes=new Map(), chapters=[],legacy={};
  const checks=[];
  for (const [chapter,part] of parts.entries()) {
    Object.assign(legacy,part.legacy);
    const {schema,entry,initial,speakers,notes={}}=part;
    chapters.push({chapter,schema,entry,initial,notes,lastScene:part.scenes.at(-1).id});
    for (const s of part.scenes) scenes.set(s.id,s);
    const groups=[...(notes.groupedDisplay||[])];
    if(entry==='P01') groups.push(['P06.08','P06.09','P06.10','P06.11']);
    for (const [name,menu] of Object.entries(part.menus)) menus[name]={...menu,name};
    for (const b of Object.values(part.blocks)) {
      const pages=[], pending=[];
      blocks.set(b.id,{...b,pages,chapter});
      for(const e of b.events) {
        if(['shot','cue'].includes(e.type)){pending.push(e);continue}
        if(events.has(e.id)||!e.words?.[0]||!e.words[1])throw Error('Bad event '+e.id);
        const group=groups.find(ids=>ids.includes(e.id));
        if(group&&group[0]!==e.id){
          const first=events.get(group[0]);
          first.lines.push(e);events.set(e.id,first);continue
        }
        const page={...e,lines:[e],block:b.id,scene:b.scene,order:pages.length,chapter,
          speaker:speakers[e.who],directions:pending.splice(0),menu:menus[e.menu]};
        if(page.menu)checks.push(page);
        pages.push(page); events.set(e.id,page);
      }
    }
  }
  // A question can follow one or more conditional introductions within the same scene.
  const beforeMenu=new Map();
  for(const q of checks){
    const earlier=new Set([q.block]);
    for(let changed=true;changed;){
      changed=false;
      for(const b of blocks.values()){
        if(b.scene!==q.scene||earlier.has(b.id))continue;
        if([b.out.to,...Object.values(b.out.cases||{})].some(to=>earlier.has(to))){
          earlier.add(b.id);changed=true;
        }
      }
    }
    earlier.delete(q.block);beforeMenu.set(q.id,earlier);
  }
  const get=id=>events.get(id);
  const first=block=>blocks.get(block).pages[0];
  function point(page,flags){
    return {chapter:page.chapter,version:chapters[page.chapter].schema,block:page.block,id:page.id,flags};
  }
  function start(chapter=0,carry={}){
    const c=chapters[chapter];
    return point(first(c.entry),{...carry,...c.initial});
  }
  function depart(b,flags){
    const out=b.out;
    if(out.to)return first(out.to);
    if(out.switch){
      const key=flags[out.switch];
      return Object.hasOwn(out.cases,key)?first(out.cases[key]):checks.find(p=>p.menu.state===out.switch);
    }
    if(out.end)return null;
    throw Error('Missing exit for '+b.id)
  }
  function next(pos,choice){
    const p=get(pos.id), m=p.menu;
    let f=pos.flags,t;
    if(m){
      const o=m.options.find(x=>x.key===choice);
      if(!o)return pos;
      f={...f,[m.state]:o.key};
      t=first(o.to);
    } else {
      const b=blocks.get(p.block);
      t=b.pages[p.order+1]||depart(b,f);
    }
    return t?point(t,f):null;
  }
  // A missing or invalid earlier selection returns to the question, with later flags discarded.
  function restoreFlags(chapter){
    const flags=Object.assign({},...chapters.slice(0,chapter+1).map(c=>c.initial));
    return flags;
  }
  function migrate(pos){
    if(!pos)return null;
    const p=get(legacy[pos.id]||pos.id);
    if(!p)return null;
    const flags=restoreFlags(p.chapter);
    for(const k of Object.keys(flags))flags[k]=pos.flags?.[k]??null;
    return point(p,flags)
  }
  function recover(pos){
    if(legacy[pos?.id])pos=migrate(pos);
    const p=get(pos?.id);
    if(!p||pos.version!==chapters[p.chapter].schema)return start();
    const f=pos.flags||{};
    for(const [i,q] of checks.entries()){
      // Older saves can start mid-novel. Their missing prior chapters are never invented.
      if(q.chapter<firstIn(bankOf(p.chapter)))continue;
      if(q.chapter>p.chapter||beforeMenu.get(q.id).has(p.block))break;
      if(q.scene===p.scene&&q.block===p.block&&p.order<=q.order)break;
      if(q.chapter===p.chapter&&q.scene>p.scene)break;
      const m=q.menu,v=f[m.state];
      const ok=m.options.some(o=>o.key===v);
      if(!ok){
        const fixed=restoreFlags(q.chapter);
        for(const c of checks.slice(0,i))fixed[c.menu.state]=f[c.menu.state];
        return point(q,fixed);
      }
    }
    return point(p,f)
  }
  return {get,blocks,chapters,menus,scenes,start,next,migrate,recover,events,checks}
}
if(typeof module!=='undefined')module.exports=createBook;


const path={
 zoom:'<circle cx="10.5" cy="10.5" r="7.5"/><path d="M10.5 7v7M7 10.5h7M16 16l5 5"/>',
 headset:'<path d="M3 15v-3a9 9 0 0 1 18 0v3M3 14h4v7H5a2 2 0 0 1-2-2zm18 0h-4v7h2a2 2 0 0 0 2-2z"/>',
 pause:'<path d="M8 5v14M16 5v14" stroke-width="4"/>',
 play:'<path d="m7 4 13 8-13 8Z" fill="currentColor" stroke="none"/>',
 back:'<path d="m10 6-6 5 6 5M5 11h9a6 6 0 0 1 6 6v2"/>',
 down:'<path d="m4 9 8 7 8-7"/>',
 right:'<path d="m9 5 7 7-7 7"/>',
 left:'<path d="m15 5-7 7 7 7"/>',
 music:'<path d="M9 17V5l12-3v13M9 9l12-3"/><ellipse cx="6" cy="18" rx="3" ry="2.5"/><ellipse cx="18" cy="16" rx="3" ry="2.5"/>',
 mute:'<path d="M8 16V5l11-3v7M8 9l11-3M15 14l7 7m-7 0 7-7"/><ellipse cx="5" cy="17" rx="3" ry="2.5"/>',
 menu:'<path d="M3 5h18M3 12h18M3 19h18"/>',
 lang:'<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4.5" ry="9.5"/><path d="M3 9h18M3 15h18"/>',
 full:'<path d="M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6"/>',
 shrink:'<path d="M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6"/>',
 settings:'<path d="M10 2h4l.6 2.5 2 .9 2.6-.6 2 3.4-2 2V14l2 2-2 3.5-2.6-.8-2 .9L14 22h-4l-.6-2.4-2-.9-2.6.8-2-3.5 2-2v-3.8l-2-2 2-3.4 2.6.6 2-.9z"/><circle cx="12" cy="12" r="3.5"/>',
 gallery:'<rect x="2" y="4" width="20" height="16" rx="2"/><circle cx="8" cy="9" r="2"/><path d="m3 19 6-5 3 3 5-6 5 6"/>',
 history:'<path d="M3 5v5h5M3 10a9 9 0 1 1 1 7m8-11v6l4 2"/>',
 auto:'<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z" fill="currentColor"/>',
 fast:'<path d="M3 5v14l9-7zm10 0v14l9-7z"/>',
 log:'<path d="M12 6Q7 3 2 4v15q5-1 10 2 5-3 10-2V4Q17 3 12 6v15M5 8l4 1m-4 3 4 1"/>',
 eye:'<path d="M1 12Q12-3 23 12 12 27 1 12Z"/><circle cx="12" cy="12" r="3.4"/>',
 save:'<path d="M4 3h13l4 4v14H3V3zm3 0v7h9V3M7 21v-7h10v7"/>',
 folder:'<path d="M3 20V4h7l3 3h8v4M3 20l2-9h18l-2 9z"/>',
 close:'<path d="m5 5 14 14M5 19 19 5"/>',
 lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
 compass:'<circle cx="12" cy="12" r="9"/><path d="m16 8-2 6-6 2 2-6zM3 12H1m22 0h-2M12 1v2m0 18v2M10 10l4 4"/>',
 anchor:'<circle cx="12" cy="4" r="2.3"/><path d="M12 7v15M7 10h10M2 14c3 10 17 10 20 0M1 18l1-4 4 2m12 0 4-2 1 4"/>',
 ship:'<path d="M2 16h20l-4 5H6zm10-3V2L4 13zm3-9 5 9h-5z" fill="currentColor" stroke-width=".8"/>',
 star:'<path d="M12 0q0 11 11 12-11 1-11 12Q11 13 1 12 11 11 12 0" fill="currentColor" stroke="none"/>',
 home:'<path d="m2 11 10-9 10 9M5 9v12h5v-7h4v7h5V9"/>'
};
const icon=(key,size=21)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" fill="none" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${path[key]}</svg>`;

// Page samples use the FX context. A page owns its decode and its one source.
// The hammer is prepared during B07 and only the contact frame may play it.
function createPageEffects(bank,getContext,enabled,fallback){
 let current,finale=false,hammer;
 function cancel(){
  const source=current?.source;
  current?.settle?.();current=null;
  if(source){source.onended=null;source.stop();source.disconnect()}
 }
 async function decode(key){
  try{
   const url=bank.clips[key];
   const loading=mediaWindow.decode(getContext(),url,()=>enabled()&&
    (key===bank.impact?finale:current?.key===key));
   // A missed deadline cannot move an effect into the next shot.
   let timeout;
   try{return await Promise.race([loading,new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),1800)})])}
   finally{clearTimeout(timeout)}
  }catch{return null}
 }
 function prepare(){
  if(finale&&enabled()&&getContext()&&!hammer)hammer=decode(bank.impact);
 }
 function enter(id,skip){
  cancel();finale=id.startsWith('B07.');
  if(!finale)hammer=null;
  prepare();
  const cue=bank.pages[id];
  if(skip||!cue||!enabled()||!getContext())return;
  const ticket=current={id,key:cue.key,delay:cue.voiceDelayMs,ready:decode(cue.key)};
  ticket.onset=new Promise(resolve=>{ticket.settle=resolve});
 }
 function start(ticket,buffer){
  const ctx=getContext();
  if(current!==ticket||!enabled()||ctx?.state!=='running')return 0;
  if(buffer){
   const source=ctx.createBufferSource();
   try{
    source.buffer=buffer;source.connect(ctx.destination);
    source.onended=()=>{source.disconnect();if(current===ticket)current=null};
    source.start();ticket.source=source;
    return ticket.delay;
   }catch{source.onended=null;source.disconnect()}
  }
  // Only decoding/starting a real hammer sample can authorize the fallback.
  if(ticket.impact)fallback();
  return 0;
 }
 function show(id){
  const ticket=current;
  if(!ticket||ticket.id!==id||ticket.shown)return;
  ticket.shown=true;
  const started=ticket.ready.then(buffer=>start(ticket,buffer));started.then(ticket.settle,ticket.settle);
  // Other voice lines can start immediately, independent of sample decoding.
  if(ticket.delay)return started;
 }
 function strike(){
  cancel();prepare();
  if(!hammer||!enabled())return;
  const ticket=current={impact:true,delay:0};
  ticket.onset=hammer.then(buffer=>start(ticket,buffer));
 }
 return {enter,show,prepare,cancel,strike,get onset(){return current?.onset}};
}

// A single media element owns the music timeline. The two halves of a
// change share its fade budget. No second song can be audible underneath it.
function createSound(element,media,score,prefs){
 let ctx,asleep=false,blocked=true,finished=false,playedResults=false;
 let cue=null,cueKey='',serial=0,frame=0,duckTimer=0,duck=false;
 const active=new Set();
 const foreground=()=>!document.hidden&&!asleep;
 const samples=createPageEffects(effectClips,()=>ctx,()=>prefs.sound&&prefs.fx&&foreground(),()=>play('hammer'));
 const canPlay=()=>prefs.sound&&prefs.bgm&&foreground()&&cue?.track&&!finished;
 function cancel(){
  serial++;cancelAnimationFrame(frame);frame=0;
 }
 function fade(to,ms,done){
  cancelAnimationFrame(frame);frame=0;
  const from=element.volume,start=performance.now(),id=serial;
  const tick=now=>{
   if(id!==serial)return;
   const k=ms?Math.min(1,Math.max(0,(now-start)/ms)):1;
   element.volume=k===1?to:from+(to-from)*k;
   if(k===1){frame=0;done?.()}
   else frame=requestAnimationFrame(tick);
  };
  tick(start);
 }
 function pause(){
  cancel();if(!element.paused)element.pause();
 }
 function level(){return duck?cue.volume*.46:cue.volume}
 function begin(ms){
  if(!canPlay()||blocked)return;
  const id=serial,key=cue.track;
  if(element.dataset.track!==key){
   element.pause();
   element.loop=score.tracks[key].loop;
   element.dataset.track=key;
   element.src=media[key];
  }
  if(!element.paused){fade(level(),ms);return}
  element.volume=ms ? .002 : level();
  element.play().then(()=>{
   if(serial===id&&canPlay())fade(level(),ms);
  },err=>{
   if(id===serial&&err.name==='NotAllowedError')blocked=true;
  });
 }
 function select(key,{fast=false,restoring=false}={}){
  const next=key?score.cues[key]:null;
  if(key&& !next)throw Error('Unknown music cue '+key);
  if(cueKey===key)return;
  const prior=cue;cue=next;cueKey=key;
  const wasDucked=duck;
  clearTimeout(duckTimer);duck=false;
  if(key==='B03.J.08'&&!fast&&!restoring){
   duck=true;
   duckTimer=setTimeout(()=>{
    if(cueKey!==key)return;
    duck=false;
    if(canPlay()&&!element.paused&&element.dataset.track===cue.track)fade(level(),180);
   },600);
  }
  if(next&&prior&&next.track===prior.track&&next.volume===prior.volume&&!wasDucked&&!duck)return;
  cancel();finished=false;
  if(!prefs.sound||!prefs.bgm||!foreground()){pause();return}
  const ms=fast?0:next?.fade_ms||0;
  if(!next?.track){
   if(!restoring&&ms&&!element.paused)fade(0,ms,()=>element.pause());
   else pause();
   return;
  }
  if(element.dataset.track===next.track){
   begin(duck?90:wasDucked?180:ms);return;
  }
  if(!element.paused&&ms&&!restoring){
   const out=ms/2;
   fade(0,out,()=>{element.pause();begin(ms-out)});
  }else{
   element.pause();begin(ms);
  }
 }
 element.addEventListener('ended',()=>{
  if(element.ended&&!element.loop&&element.dataset.track===cue?.track)finished=true;
 });
 function sync(gesture=false){
  if(gesture)blocked=false;
  if(!prefs.sound||!prefs.bgm||!foreground())pause();
  else if(canPlay()&&element.paused&&!blocked&&!frame)begin(cue.fade_ms);
  const effects=prefs.sound&&prefs.fx;
  if(!effects||!foreground())samples.cancel();
  if(!effects){
   for(const source of active)source.stop();
   active.clear();
  }
  if(gesture&&foreground()&&effects&&!ctx){
   const AudioEngine=window.AudioContext||window.webkitAudioContext;
   if(AudioEngine)try{ctx=new AudioEngine()}catch{return}
  }
  samples.prepare();
  if(ctx&&ctx.state!=='closed'){
   if(!effects||!foreground())ctx.suspend().catch(()=>{});
   else if(ctx.state!=='running')ctx.resume().catch(()=>{});
  }
 }
 function oscillator(){
  const src=ctx.createOscillator();
  active.add(src);src.onended=()=>active.delete(src);
  return src;
 }
 function play(effect){
  if(!prefs.sound||!prefs.fx||!ctx||document.hidden||asleep)return;
  const t=ctx.currentTime;
  function pulse(hz,to,duration,level,start,type='sine',attack=.007){
   const src=oscillator(),gain=ctx.createGain(),a=t+start;
   src.type=type;src.frequency.setValueAtTime(hz,a);src.frequency.exponentialRampToValueAtTime(to,a+duration);
   gain.gain.setValueAtTime(0,a);gain.gain.linearRampToValueAtTime(level,a+attack);
   gain.gain.exponentialRampToValueAtTime(.00001,a+duration);
   src.connect(gain).connect(ctx.destination);src.start(a);src.stop(a+duration);
  }
  if(effect==='horn'){
   const hornGain=.25;
   for(const [factor,level] of [[1,.16],[2,.062],[3,.036],[5,.014]]){
    const vol=level*hornGain;
    const src=oscillator(),g=ctx.createGain();
    src.frequency.setValueAtTime(107*factor,t);src.frequency.linearRampToValueAtTime(115*factor,t+.21);
    src.frequency.linearRampToValueAtTime(112*factor,t+1.45);
    g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(vol,t+.2);g.gain.linearRampToValueAtTime(vol*.73,t+.95);
    g.gain.exponentialRampToValueAtTime(.0001*hornGain,t+1.72);
    src.connect(g).connect(ctx.destination);src.start();src.stop(t+1.75);
   }
  }else if(effect==='hammer'){
   pulse(215,41,.56,.38,0,'triangle');pulse(2700,1950,.29,.13,0,'square');pulse(3510,3280,.82,.09,.01);
  }else if(effect==='steps'){
   for(const delay of [0,.44,.9])pulse(140,53,.28,.2,delay,'triangle');
  }else if(effect==='coins'){
   for(const delay of [0,.08,.21])pulse(3700,3590,.25,.053,delay);
  }else if(effect==='knock')pulse(200,62,.36,.19,0,'triangle');
 }
 return {get enabled(){return prefs.sound},get bgm(){return prefs.bgm},get fx(){return prefs.fx},sync,play,samples,
  get cue(){return cueKey},
  title(){select('TITLE')},
  newStory(){playedResults=false},
  page(id,fast,restoring){
   const key=score.index[id];
   if(!key)throw Error('Missing music cue '+id);
   select(key,{fast,restoring});
   if(id==='P04.13'&&!cue.track)pause();
  },
  silence(){select(null)},
  results(){
   if(playedResults)return;
   playedResults=true;select(score.resultsKey||'PART1_RESULTS');
  },
  background(v){asleep=v;sync()},
  toggle(target,gesture){
   prefs[target]=!prefs[target];
   sync(gesture);
  }
 }
}

// One mono source at a time. The identity of the line, not a repaint or a
// settings change, owns the async decode and the playback position.
function createVoice(clips,prefs,panel){
 let context,current,asleep=false;
 const enabled=()=>!content.voicePending&&prefs.sound&&prefs.voice;
 const foreground=()=>!asleep&&!document.hidden;
 function pause(){
  if(current?.lead){clearTimeout(current.lead.timer);current.lead=null}
  const source=current?.source;
  if(!source)return;
  current.offset+=Math.max(0,context.currentTime-current.started);
  current.source=null;source.onended=null;
  source.stop();source.disconnect();
 }
 function cancel(){
  pause();current=null;
 }
 function enter(id,skipping){
  cancel();
  if(!skipping&&Object.hasOwn(clips,id))current={id,shown:false,offset:0};
 }
 function finish(line){
  if(current===line)current=null;
 }
 function play(line){
  if(current!==line||!line.shown||line.source||!enabled()||!foreground()||panel.open||context?.state!=='running')return;
  if(!line.buffer){
   if(line.loading)return;
   line.loading=true;
   try{
    mediaWindow.decode(context,clips[line.id],()=>current===line).then(buffer=>{
     if(current!==line||!buffer)return;
     line.buffer=buffer;play(line);
    }).catch(error=>{
     if(current!==line)return;
     line.loading=false;
     if(error.name==='AbortError'&&!enabled())return;
     finish(line);
    });
   }catch{finish(line)}
   return;
  }
  if(line.lead)return;
  if(line.offset>=line.buffer.duration){finish(line);return}
  const source=context.createBufferSource();
  source.buffer=line.buffer;source.connect(context.destination);
  source.onended=()=>{
   source.disconnect();
   if(line.source===source)finish(line);
  };
  line.source=source;line.started=context.currentTime;
  try{source.start(0,line.offset)}
  catch{source.disconnect();finish(line)}
 }
 function sync(gesture=false){
  if(!enabled()||!foreground()){
   pause();
   if(context?.state==='running')context.suspend().catch(()=>{});
   return;
  }
  if(!context&&gesture){
   const AudioEngine=window.AudioContext||window.webkitAudioContext;
   if(!AudioEngine)return;
   try{context=new AudioEngine()}catch{return}
   context.onstatechange=()=>{
    if(context.state==='running'&&current)play(current);
   };
  }
  if(context&&context.state!=='running'&&context.state!=='closed')context.resume().catch(()=>{});
  if(panel.open){pause();return}
  if(current)play(current);
 }
 return {
  enter,cancel,sync,pause,
  show(id,started){
   const line=current;
   if(line?.id!==id||line.shown)return;
   line.shown=true;
   // Only two cues have a lead-in. Count it from sample start, never from
   // navigation. Muting, opening a panel or leaving this line invalidates it.
   if(started&&enabled()&&foreground()&&!panel.open){
    const lead=line.lead={};
    const release=()=>{
     if(current!==line||line.lead!==lead)return;
     line.lead=null;play(line);
    };
    started.then(ms=>{
     if(current!==line||line.lead!==lead)return;
     if(ms>0)lead.timer=setTimeout(release,ms);
     else release();
    },release);
   }
   sync();
  },
  busy(){return !!current&&enabled()&&context?.state==='running'},
  background(hidden){asleep=hidden;sync()}
 };
}

// The complete novel owns one new namespace. All earlier keys are read-only.
const NS='whale.winter.v1.',scratch=new Map(),oldData=new Map();
let temporary=false;
const validHome=h=>['A','B','C'].includes(h);
const bankOf=chapter=>Math.max(1,Math.ceil(chapter/2));
const firstIn=n=>n===1?0:n*2-1;
const oldNS=n=>'whale.part'+n+'.v1.';
const oldNames=['auto','1','2','3'];
function local(key){
 try{return JSON.parse(localStorage.getItem(key))}catch{return null}
}
function legacy(key){return oldData.get(key)??local(key)}
function write(key,value){
 const bytes=JSON.stringify(value);
 try{localStorage.setItem(NS+key,bytes);scratch.delete(key)}
 catch{
  scratch.set(key,bytes);
  if(!temporary){temporary=true;message(T('存储空间不足，进度暂存在本窗口内','Storage unavailable. Saves last for this session only.'))}
 }
}
// Deduplicate the history's flag sets. Even the last autosave is small, and
// ID-based decoding preserves the original grouped pages and non-numeric cuts.
function compact(s){
 const table=[],track=[],seen=new Map();
 for(const x of s.history){
  const value=JSON.stringify(x.flags);
  if(!seen.has(value)){seen.set(value,table.length);table.push(x.flags)}
  track.push([x.id,seen.get(value)]);
 }
 const {history,...rest}=s;
 return {...rest,table,track};
}
function expand(s){
 if(!s||!Array.isArray(s.track)||!Array.isArray(s.table))return s;
 const history=s.track.map(([id,n])=>({id,flags:s.table[n]}));
 return {...s,history};
}
function oldRecord(n,key){
 const s=legacy(oldNS(n)+key);
 if(s?.format!==1)return null;
 const p=book.migrate(s.pos);
 if(!p||bankOf(p.chapter)!==n||n>1&&!validHome(p.flags.home))return null;
 return s;
}
function previousSaves(){
 const rows=[];
 for(let n=1;n<=5;n++)for(const k of oldNames){
  const s=oldRecord(n,k);
  if(s)rows.push({n,k,s});
 }
 return rows.sort((a,b)=>(Number(b.s.savedAt)||0)-(Number(a.s.savedAt)||0));
}
function currentValue(key){
 if(scratch.has(key))return JSON.parse(scratch.get(key));
 return local(NS+key);
}
function read(key){
 const value=currentValue(key);
 if(key==='gallery'){
  const all=new Set(Array.isArray(value)?value:[]);
  for(let n=1;n<=5;n++){
   const pics=legacy(oldNS(n)+'gallery');
   if(Array.isArray(pics))for(const pic of pics)if(content.cg.includes(pic))all.add(pic);
  }
  return [...all];
 }
 if(value!=null)return expand(value);
 if(key==='auto')return previousSaves().find(x=>x.k==='auto')?.s;
 const chapter=keys.indexOf(key);
 return chapter<0?null:oldRecord(bankOf(chapter),key);
}
function startingPreferences(){
 const prior=legacy('whale.series.v1.prefs')||legacy(oldNS(1)+'prefs')||{};
 const values={...(currentValue('prefs')||prior)};
 const oldShade=String(values.transparency).trim();
 if(/^(?:0|5|[1-4][05]|50)%?$/.test(oldShade))values.transparency=parseInt(oldShade,10);
 return Object.fromEntries(Object.entries(preferenceValues).filter(([key,list])=>list.includes(values[key])).map(([k])=>[k,values[k]]));
}
async function restoreLibrary(){
 for(const key of read('gallery'))unlocked.add(key);
 if(scene!=='title')return;
 if(!currentValue('prefs')){
  Object.assign(prefs,startingPreferences());pref();sound.sync();
 }
 drawTitle();
 if(view==='load')slots(false);
 if(view==='gallery')gallery();
 if(view==='settings')paintSettings();
}
function snapshot(){
 return {format:1,complete:scene==='end',pos,history:trail,savedAt:Date.now(),
  wood:pos.flags.home?{home:pos.flags.home,art:'INB06'+pos.flags.home}:null};
}
function autoSave(){
 if(!pos||replay)return;
 const s=snapshot();
 if(scene==='end'){
  const key=keys[pos.chapter];
  // Only the current chapter is needed for the last-scene replay.
  const log=compact({...s,history:s.history.filter(p=>p.chapter===pos.chapter)});
  if(!read(key+'.first')&&!legacy(oldNS(partNumber)+key+'.first'))write(key+'.first',log);
  write(key,log);
 }
 write('auto',compact(s));
}
function slots(save){
 function entry(s,label,command,disabled){
  const p=book.get(book.migrate(s?.pos)?.id);
  return '<button class="entry" data-cmd="'+command+'" '+(disabled&&!p?'disabled':'')+'><b>'+esc(label)+'</b><div>'+
   (p?'<strong>'+esc(loc(chapterNames[p.chapter])+' · '+sceneName(p))+'</strong><small>'+esc(line(p).slice(0,74))+'</small><time>'+new Date(s.savedAt).toLocaleString(document.documentElement.lang)+'</time>':T('空位','Empty'))+'</div></button>';
 }
 const slotLabel=k=>k==='auto'?T('自动','Auto'):T('存档 ','Slot ')+k;
 let body=(save?oldNames.slice(1):oldNames).map(k=>entry(read(k),slotLabel(k),(save?'write:':'read:')+k,!save)).join('');
 if(!save){
  const old=previousSaves();
  if(!currentValue('auto')){
   const mirror=old.findIndex(x=>x.k==='auto');
   if(mirror>=0)old.splice(mirror,1);
  }
  if(old.length)body+='<h3>'+T('旧版存档 · 只读','Earlier saves · Read only')+'</h3>'+
   old.map(({n,k,s})=>entry(s,slotLabel(k),'legacy:'+n+'-'+k,true)).join('');
 }
 modal(save?'save':'load',save?T('保存进度','Save game'):T('读取进度','Load game'),body+(temporary?'<p>'+T('当前只保存在窗口内。','Session saves only.')+'</p>':''));
}

let bank=0,partNumber=1,summer=false,third=false,sequel=false,turning=false;
const images={...jacket},voiceClips={},effectClips={pages:{},clips:{}};
const reset=(object,next)=>{
 for(const key of Object.keys(object))delete object[key];
 Object.assign(object,next);
};
function hush(){
 mediaWindow.trim();
 clearTimeout(panTimer?.timer);panTimer=null;
 clearTimeout(summerOnset?.timer);summerOnset=null;
 sound.samples.cancel();voice.cancel();
}
async function withBank(chapter,action){
 if(turning)return;
 const n=bankOf(chapter);
 if(bank!==n){
  stop();pauseHold();voice.pause();sound.samples.cancel();
  const loaded=banks[n-1];
  hush();sound.silence();sound.newStory();presentation++;
  changePortrait('',true);portraits.clear();displayArt='';
  stage.replaceChildren();stage.style.removeProperty('--bg');
  cast.classList.remove('pair');cast.style.removeProperty('--ish');cast.style.removeProperty('--queeq');
  impactStill=null;summerStill=null;
  bank=partNumber=n;summer=n===2;third=n>=3;sequel=n!==1;
  const meta=packs[n-1];
  reset(images,jacket);Object.assign(images,loaded[0]);
  reset(voiceClips,loaded[1]);reset(effectClips,{...meta.effects,clips:loaded[2]});
  content.used=meta.used;content.portraitOwners=meta.owners;
  content.score.resultsKey=meta.resultsKey;content.edition=meta.edition;
  $app.dataset.act=String(n);
 }
 action();
}
function gallery(){
 let body='<div class="gallery">';
 for(const key of content.cg){
  const p=[...book.events.values()].find(e=>e.art===key||e.directions.some(d=>d.impact&&d.art===key));
  if(!p||!unlocked.has(key))continue;
  const url=images[key]||banks.find(data=>data[0][key])?.[0][key];
  const visual=url?'<img loading="lazy" decoding="async" alt="" src="'+url+'">':icon('gallery',30);
  body+='<button data-cmd="cg:'+key+'">'+visual+'<span>'+esc(loc(chapterNames[p.chapter])+' · '+sceneName(p))+'</span></button>';
 }
 if(!body.includes('<button'))body+='<p>'+T('读过的事件画面会收藏在这里。','Illustrations appear here as you read.')+'</p>';
 body+='</div>';
 if(!replay)keys.forEach((key,i)=>{if(read(key))body+=btn('review:'+i,'history',loc(chapterNames[i])+T(' · 重看末场',' · Replay last scene'))});
 modal('gallery',T('回忆','Memories'),body);
}
async function artwork(key){
 if(view!=='gallery'||!unlocked.has(key)||!content.cg.includes(key))return;
 const n=packs.findIndex(x=>Object.hasOwn(x.pictures,key))+1;
 const image=images[key]||banks[n-1]?.[0][key];
 if(image&&view==='gallery')modal('artwork',T('原画','Artwork'),'<button class="zoom" data-cmd="gallery"><img src="'+image+'" alt=""></button>');
}

let impactStill;
function prepareImpact(){
 if(impactStill)return impactStill;
 impactStill=new Image();impactStill.alt='';impactStill.className='strikeCG';
 impactStill.src=images.CGB07;impactStill.decode().catch(()=>{});
 return impactStill;
}
function hammer(next){
 const skipping=mode==='fast';
 voice.cancel();sound.samples.cancel();
 stop();switchScreen('pause');sound.silence();$app.dataset.hold='impact';
 if(images.CGB07){$('credits').replaceChildren(prepareImpact());rememberArt('CGB07')}
 else $('credits').innerHTML=coin(true);
 if(!skipping)sound.samples.strike();
 armOnset(1280,()=>{
  sound.samples.cancel();
  $app.dataset.hold='black';$('credits').replaceChildren();
  arm(720,()=>{
   $app.dataset.hold='title';$('credits').innerHTML='<div class="lastTitle">'+passage(book.get(next.id))+'</div>';
   arm(2380,()=>{clearHold();transition(next,true)});
  });
 });
}
function results(){
 const home=pos.flags.home;
 const name={A:['罗科沃科','Rokovoko'],B:['喷水客栈','The Spouter-Inn'],C:['无名小镇','A little town']}[home];
 return '<div class="finish results"><div class="endline">'+paired(['约好的第一站 · '+name[0],'Our first stop · '+name[1]])+'</div>'+
 (images['INB06'+home]?'<img class="token" src="'+images['INB06'+home]+'" alt="">':plank(home,'detail'))+
 '<div class="endButtons">'+(replay?button('exit','home','结束重看','End replay'):onward()+button('review','history','重看末场','Replay last scene')+button('save','save','存档','Save')+button('gallery','gallery','回忆','Memories')+button('home','home','返回标题','Title'))+'</div></div>'
}

// Keep the film frame in the same layer as its wood or paper mask, including during a crossfade.
// The visible state is derived from the event, never a stored high-water mark.
function writingSurface(image,plan){
 const sheet=document.createElement('canvas');
 sheet.plan=plan;
 [sheet.width,sheet.height]=plan.size;
 sheet.source=image;
 sheet.className='sheet';
 sheet.dataset.media=image.dataset.media;
 return sheet;
}
function showInk(sheet,id){
 if(!sheet?.source?.naturalWidth)return;
 const {cues,regions,byId,sample}=sheet.plan;
 const cue=byId[id];
 if(!cue||sheet.dataset.cue===cue)return;
 const ctx=sheet.getContext('2d'),image=sheet.source;
 ctx.drawImage(image,0,0);
 const [sx,sy,sw,sh]=sample;
 for(const name of cues[cue]){
  const [x,y,w,h]=regions[name];
  // Keep the grain at its native resolution. Use only the artist's blank strip.
  for(let offset=0;offset<h;offset+=sh){
   const dy=Math.min(sh,h-offset);
   ctx.drawImage(image,Math.max(sx,Math.min(x,sx+sw-w)),sy,w,dy,x,y+offset,w,dy);
  }
  if(name==='flourish'){
   // The tail crosses the first rule at y=482. Continue the adjacent clean rule.
   ctx.drawImage(image,x-w,y,w,6,x,y,w,6);
  }
 }
 sheet.dataset.cue=cue;
}

function summerEnding(){
 const fast=mode==='fast';
 stop();switchScreen('pause');
 $app.dataset.hold='summer';
 $('credits').innerHTML='<div class="summerWord">'+passage(page)+'</div>';
 sound.silence();
 sound.samples.show(page.id);
 // Leave one beat for water. The results keep this exact cue and playhead.
 armOnset(900,()=>{
  if(!replay)sound.page(page.id,false,false);
  arm(fast?50:2100,()=>{
   clearHold();end(true);autoSave();
  });
 });
}
function summerResults(){
 const entries=book.checks.filter(q=>q.chapter===3||q.chapter===4).map(question=>{
  const m=question.menu,answer=m.options.find(o=>o.key===pos.flags[m.state]);
  if(!answer)return '';
  return '<div><dt>'+esc(sceneName(question))+'</dt><dd>'+paired(answer.label)+'</dd></div>';
 }).join('');
 return '<div class="finish summerResults"><div class="seal">'+icon('compass',40)+'</div>'+
  '<h2>'+paired(['晴海之夏 · 航海日志','A Summer at Sea · Logbook'])+'</h2>'+
  '<dl>'+entries+'</dl><div class="endButtons">'+(replay?button('exit','home','结束重看','End replay'):
   onward()+button('review','history','重看末场','Replay last scene')+button('save','save','存档','Save')+
   button('gallery','gallery','回忆','Memories')+button('home','home','返回标题','Title'))+'</div></div>';
}

// D01.46 and D01.19 are directions, never save slots or history entries.
// The next readable event is D01.20, including when restoring old saves.
let summerStill,summerOnset;
function summerMusic(fast,restoring){
 const id=page.id,score=content.score,key=score.index[id];
 if(summerOnset){
  if(!fast&&!restoring&&key===summerOnset.key&&id!==key)return;
  clearTimeout(summerOnset.timer);summerOnset=null;
 }
 // A quick turn within the same cue retains the original start time.
 if(key!=='D01.67'||id!==key||fast||restoring)return sound.page(id,fast,restoring);
 sound.silence();
 const onset=summerOnset={key};
 const launch=()=>{
  if(summerOnset!==onset)return;
  onset.timer=setTimeout(()=>{
  if(summerOnset!==onset)return;
  summerOnset=null;
  if(scene==='read'&&score.index[page?.id]===key)sound.page(page.id,false,false);
 },score.cues[key].delay_ms);
 };
 const cue=sound.samples.onset;
 if(cue)cue.then(launch,launch);else launch();
}
function prepareSummerStill(key){
 if(summerStill?.dataset.media===key)return summerStill;
 const img=new Image();
 img.dataset.media=key;img.alt='';img.draggable=false;
 img.src=images[key];
 img.decode?.().catch(()=>{});
 return summerStill=img;
}
function cutToSummerStill(img){
 const key=img.dataset.media;
 displayArt=key;stage.dataset.set=key;
 stage.style.setProperty('--bg',cover(key));
 img.className='visible summerCut';
 stage.replaceChildren(img);fitArt();
 if(summerStill===img)summerStill=null;
}
function summerPage(p){
 if(p.id==='D01.18'||p.id==='D01.45')prepareSummerStill('CGD05');
 if(p.id==='D01.63'||p.id==='D01.64')prepareSummerStill('BGD01');
 // Do not carry a fading face onto the new shot or an offscreen speaker.
 if(!p.actor&&['C04.36','D01.01','D01.46','D01.65','D02.J.23'].includes(p.shot))
  changePortrait('',true);
 if((p.art==='CGD05'||p.shot==='D01.65')&&p.art!==displayArt)
  cutToSummerStill(prepareSummerStill(p.art));
}
function summerInterlude(next){
 if(page.id!=='D01.45'||next?.id!=='D01.20')return false;
 // Only a forward transition owns this two-second beat. Neither loading a
 // saved page nor re-rendering a translation dispatches it a second time.
 clearTimeout(timer);presentation++;
 const fx=effectClips.pages[next.id];
 voice.cancel();sound.silence();sound.samples.enter(next.id,mode==='fast');
 switchScreen('pause');$app.dataset.hold='fourthBoat';$app.dataset.event='D01.46';
 clearMessage();changePortrait('',true);
 $('dialogue').replaceChildren();$('paper').replaceChildren();
 const image=prepareSummerStill('CGD05');
 cutToSummerStill(image);
 let started=false;
 function reveal(){
  if(started||scene!=='pause'||$app.dataset.hold!=='fourthBoat')return;
  started=true;
  if(hold)clearTimeout(hold.timer);
  image.onload=image.onerror=null;
  $app.dataset.event='D01.19';
  sound.samples.show(next.id);
  armOnset(fx.holdMs,()=>{
   sound.samples.cancel();clearHold();transition(next);
  });
 }
 if(image.complete)reveal();
 else{
  image.onload=image.onerror=reveal;
  // A suspended decoder or unavailable audio must never trap the player.
  arm(500,reveal);
 }
 return true;
}

// Delays belong to the music cue, never to the prose or a save slot.
let panTimer,delayedCue;
function ropeMusic(restoring){
 const id=page.id,key=content.score.index[id],quick=mode==='fast';
 if(panTimer){
  if(!quick&&!restoring&&key===delayedCue&&id!==key)return;
  clearTimeout(panTimer?.timer);panTimer=null;
 }
 if(quick||restoring||id!==key||!content.score.cues[key].delay_ms)return sound.page(id,quick,restoring);
 sound.silence();delayedCue=key;
 const wait=panTimer={};
 const launch=()=>{
  if(panTimer!==wait)return;
  wait.timer=setTimeout(()=>{
  panTimer=null;
  if(scene==='read'&&content.score.index[page.id]===key)sound.page(page.id,false,false);
 },content.score.cues[key].delay_ms);
 };
 const cue=sound.samples.onset;
 if(cue)cue.then(launch,launch);else launch();
}
// Both reuse the displayed illustration without adding a history entry.
function ropeBeat(event){
 stop();changePortrait('',true);switchScreen('pause');sound.silence();
 $app.dataset.event=event;$app.dataset.hold='ropeBeat';
}
function ropeChapterEnd(){
 const fast=mode==='fast',cue=effectClips.chapterEnd;
 voice.cancel();sound.samples.enter(cue.id,fast);
 if(!cue.durationMs){end();autoSave();return}
 ropeBeat(cue.id);sound.samples.show(cue.id);
 armOnset(fast?90:cue.durationMs,()=>{clearHold();end();autoSave()});
}
function ropeEnding(){
 const playback=mode,id=page.id,tail=content.score.cues[content.score.resultsKey];
 ropeBeat(content.edition.endCue);
 sound.samples.show(id);
 armOnset(playback==='fast'?80:(tail.delay_ms??0),()=>{
  $app.dataset.event=id;$app.dataset.hold='ropeTitle';
  const credits=$('credits');
  credits.innerHTML='<button type="button" class="ropeEnd">'+passage(page)+'</button>';
  if(!replay&&playback!=='fast')sound.page(id,false,false);
  if(pos.chapter<10&&(playback==='auto'||playback==='fast'))arm(playback==='fast'?90:Math.max(2400,3400*prefs.pace),finishRope);
  else credits.querySelector('button').focus({preventScroll:true});
 });
}
function finishRope(){
 if(scene!=='pause'||$app.dataset.hold!=='ropeTitle'||document.hidden)return;
 const carry=sound.cue===content.score.resultsKey;
 clearHold();end(carry);autoSave();
 // This advance already acknowledged the card. Keep a resumable log as
 // the fallback if the next group of media is temporarily unavailable.
 if(!replay&&pos.chapter<10)nextChapter();
}
document.addEventListener('keydown',e=>{
 if(scene!=='pause'||$app.dataset.hold!=='ropeTitle'||e.metaKey||e.altKey||e.ctrlKey)return;
 if([' ','Enter','ArrowRight'].includes(e.key)){
  e.preventDefault();
  if(!e.repeat)finishRope();
 }
});
document.addEventListener('click',e=>{
 if(e.target.closest('#credits .ropeEnd'))finishRope();
});
function ropeLog(){
 const final=pos.chapter===2*partNumber;
 const choices=book.checks.filter(q=>(pos.chapter===10||q.chapter>=firstIn(partNumber))&&q.chapter<=pos.chapter).map(q=>{
  const answer=q.menu.options.find(o=>o.key===pos.flags[q.menu.state]);
  return answer?'<div><dt>'+esc(sceneName(q))+'</dt><dd>'+paired(answer.label)+'</dd></div>':'';
 }).join('');
 const destination={A:['罗科沃科','Rokovoko'],B:['喷水客栈','The Spouter-Inn'],C:['无名小镇','A little town']}[pos.flags.home];
 const [zh,en]=pos.chapter===10?gameName:volumeNames[partNumber-1];
 const heading=final?[zh+' · 航海日志',en+' · Logbook']:
  [names[pos.chapter][0]+' · '+chapterNames[pos.chapter][0]+'完',names[pos.chapter][1]+' · End of '+chapterNames[pos.chapter][1]];
 const buttons=replay?button('exit','home','结束重看','End replay'):
  onward()+
  button('review','history','重看末场','Replay last scene')+button('save','save','存档','Save')+
  button('gallery','gallery','回忆','Memories')+button('home','home','返回标题','Title');
 return '<div class="finish ropeLog"><div class="seal">'+icon('compass',42)+'</div><h2>'+paired(heading)+'</h2>'+
  '<p class="stopLine">'+T('约好的第一站 · ','First stop · ')+paired(destination)+'</p>'+
  '<dl>'+choices+'</dl><div class="endButtons">'+buttons+'</div></div>';
}

function title(){
 hush();stop();clearHold();hidePanel();showArt(false);switchScreen('title');replay=false;
 pos=null;page=null;trail=[];displayArt='';presentation++;
 changePortrait('',true);stage.replaceChildren();
 sound.title();drawTitle();
}
function drawTitle(){
 header();
 const has=hasSave();
 const logo=prefs.lang?'<h1 aria-label="'+loc(gameName)+'">Moby Dick</h1>':'<img alt="'+loc(gameName)+'" sizes="(max-width: 720px) 90vw, 38vw" srcset="'+logoSmall+' 960w, '+images.logo+' 2001w" src="'+images.logo+'">';
 $('splash').innerHTML='<div class="titleBox">'+logo+
  '<p class="subtitle" aria-hidden="true"><i></i>'+T('·初雪之约','· A Winter Promise')+'<i></i></p><div class="mainMenu">'+
  button('start','ship','开始故事','New story',has?'':'class="primary"')+
  button('resume','play','继续阅读','Continue',has?'class="primary"':'disabled')+
  button('load','folder','读取存档','Load game')+button('gallery','gallery','回忆','Memories')+
  '</div></div>';
}
function newStory(){
 return withBank(0,()=>{
  hush();sound.newStory();hidePanel();trail=[];pos=book.start();replay=false;render();
 });
}
function nextChapter(){
 if(scene!=='end'||replay||!pos||!book.chapters[pos.chapter+1])return;
 const next=book.start(pos.chapter+1,pos.flags);
 return withBank(next.chapter,()=>transition(next));
}
function onward(){
 if(replay||!book.chapters[pos.chapter+1])return '';
 return btn('chapter','ship',T('进入','Read ')+loc(chapterNames[pos.chapter+1]),'class="primary"');
}
function load(s,asCopy=false){
 const updated=s?.format===1&&book.migrate(s.pos);
 if(!updated||updated.chapter>=3&&!validHome(updated.flags.home))return message(T('存档无法读取','Save unavailable'));
 const fixed=book.recover(updated);
 let history=(Array.isArray(s.history)?s.history:[]).map(book.migrate).filter(x=>x&&(x.chapter<3||validHome(x.flags.home)));
 if(fixed.id!==updated.id){
  const target=history.findLastIndex(x=>x.id===fixed.id);
  history=target<0?[]:history.slice(0,target);
  message(T('前情缺失，请重新选择。','An earlier answer is missing. Please choose again.'));
 }
 return withBank(fixed.chapter,()=>{
  hush();stop();clearHold();hidePanel();replay=asCopy;trail=history;pos=fixed;render(true);
  if(s.complete&&scene==='read'&&book.next(pos)===null){end();autoSave()}
 });
}
function playCopy(ch){
 const snap=read(keys[ch]);if(!snap||!Array.isArray(snap.history))return;
 const start=snap.history.find(x=>book.get(x?.id)?.scene===book.chapters[ch].lastScene);
 if(start)load({...snap,pos:start,complete:false,history:[]},true);
}
function jump(idx){
 const to=trail[idx];if(!to)return;
 return withBank(to.chapter,()=>{
  hush();stop();clearHold();hidePanel();pos=to;trail=trail.slice(0,idx);render(true);
 });
}

const $=id=>document.getElementById(id);
// Media tables are URL maps, shared across chapters. Defer the complete story
// until the first action that needs its event map. No network on Settings.
let book, banks=[], packs=[];
function hasSave(){
 if(book)return !!read('auto');
 if(currentValue('auto'))return true;
 return [1,2,3,4,5].some(n=>{
  const save=legacy(oldNS(n)+'auto');
  return save?.format===1&&save.pos?.id&&(n===1||validHome(save.pos.flags?.home));
 });
}
async function requestBook(action){
 const mask=$('loading'),controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),20000);
 turning=true;
 mask.querySelector('span').textContent=T('正在载入…','Loading…');
 mask.showModal();
 try{
  const response=await fetch(storyPath,{mode:'same-origin',credentials:'omit',cache:'force-cache',signal:controller.signal});
  if(!response.ok)throw Error('HTTP '+response.status);
  const data=await response.json();
  if(data.version!==buildID||data.content.parts.length!==11||data.banks.length!==5)throw Error('Invalid game');
  const next=createBook(data.content.parts);
  for(const [id,patch] of Object.entries(data.content.staging||{})){
   const display=next.get(id);
   if(Object.hasOwn(patch,'art'))display.art=patch.art;
   if(Object.hasOwn(patch,'actor'))display.actor=patch.actor;
  }
  for(const [id,key] of Object.entries(data.content.portraitPages))next.get(id).actor=key;
  // The player keeps a reference to the original score object.
  Object.assign(content.score,data.content.score);
  delete data.content.score;
  Object.assign(content,data.content);
  banks=data.banks;packs=data.packs;book=next;
 }catch{
  message(T('暂时无法载入，请检查网络后重试。','Unable to load. Check your connection and try again.'));
  return;
 }finally{clearTimeout(timeout);turning=false;mask.close()}
 if(action==='resume'&&!read('auto')){drawTitle();return}
 return cmd(action);
}
const DEFAULT_SHADE=10;
const prefs={lang:0,bilingual:false,sound:true,bgm:true,fx:true,voice:true,large:false,pace:1,overlay:true,transparency:DEFAULT_SHADE,...startingPreferences()},unlocked=new Set(read('gallery')||[]);
// Accept saved step values, including zero and numeric strings from older copies.
const savedShade=String(prefs.transparency).trim();
prefs.transparency=/^(?:0|5|[1-4][05]|50)%?$/.test(savedShade)?parseInt(savedShade,10):DEFAULT_SHADE;
const sound=createSound($('music'),images,content.score,prefs);
const audioControls=['sound','fx','bgm','voice'];
const T=(zh,en)=>prefs.lang?en:zh, loc=x=>x?.[prefs.lang]||'';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $app=$('app'),panel=$('panel'),stage=$('stage'),cast=$('cast');
const voice=createVoice(voiceClips,prefs,panel);
const btn=(cmd,key,label,options='')=>'<button data-cmd="'+cmd+'" '+options+' aria-label="'+esc(label)+'" title="'+esc(label)+'">'+(key?icon(key,19):'')+'<span>'+esc(label)+'</span></button>';
const button=(cmd,key,zh,en,options)=>btn(cmd,key,T(zh,en),options);
const cover=img=>'url("'+images[img]+'")';
$app.style.setProperty('--rose',cover('rose'));
$('splash').style.setProperty('--cover',cover('cover'));
let pos=null,trail=[],page=null,mode='',timer,notice,scene='title',artOnly=false,view='',portrait='',displayArt='',replay=false,hold=null;
const line=p=>p.lines.map(e=>loc(e.words)).join('\n');
const bilingual=()=>prefs.bilingual===true&&prefs.lang!==1;
function paired(words,suffix=''){
 const main=loc(words),en=words?.[1];
 if(!bilingual()||!en?.trim()||main.trim()===en.trim())return esc(main)+suffix;
 return esc(main)+'<span class="translation" lang="en">'+esc(en)+suffix+'</span>';
}
function passage(p,suffix=''){
 if(!bilingual())return esc(line(p))+suffix;
 return p.lines.map(({words},i)=>'<span class="unit">'+paired(words,i===p.lines.length-1?suffix:'')+'</span>').join('');
}
const sceneName=p=>loc(book.scenes.get(p.scene).title);
function clearMessage(){
 clearTimeout(notice);$('toast').classList.remove('show');delete $('toast').dataset.kind;
}
function message(text,kind=''){
 clearTimeout(notice);$('toast').dataset.kind=kind;$('toast').textContent=text;$('toast').classList.add('show');
 notice=setTimeout(clearMessage,2400);
}
function pref(){
 document.documentElement.lang=T('zh-CN','en');
 document.body.classList.toggle('large',prefs.large);
 document.body.classList.toggle('bilingual',bilingual());
 $app.classList.toggle('overlay',prefs.overlay);
 $app.style.setProperty('--veil',1-prefs.transparency/100);
 updateWindowTitle();
}
function updateWindowTitle(){document.title=loc(gameName)}
function switchScreen(which){
 scene=which;$app.dataset.screen=which;updateWindowTitle();
}
function header(){
 const title=scene==='read'&&page;
 $('top').innerHTML=(title?button('home','home','标题','Title','class="compact"')+
  '<div class="heading"><b>'+loc(chapterNames[page.chapter])+'　'+page.scene.slice(1)+'</b><strong>'+esc(sceneName(page))+'</strong></div>'+
  button('back','back','回退','Back',trail.length?'':'disabled')+button('history','history','回看','History'):'<div class="spacer"></div>')+
  btn('lang','lang',T('English','中文'))+btn('sound',sound.enabled?'music':'mute',sound.enabled?T('静音','Mute'):T('开启声音','Enable sound'),'class="compact"')+
  button('settings','settings','设置','Settings','class="compact"');
}
function canShowArt(){
 return scene==='read'&&page?.art!=='BLACK'&&!!(images[displayArt]||['DECK','SEA','CABIN'].includes(displayArt));
}
function toolbar(){
 $('tools').innerHTML=button('back','back','回退','Back',trail.length?'':'disabled')+
  (replay?button('exit','home','退出重看','Exit replay'):
  button('save','save','存档','Save')+button('load','folder','读档','Load'))+
  button('auto',mode==='auto'?'pause':'auto','自动','Auto','aria-pressed="'+(mode==='auto')+'" '+(page.menu?'disabled':''))+
  button('fast',mode==='fast'?'pause':'fast','快进','Skip','aria-pressed="'+(mode==='fast')+'" '+(page.menu?'disabled':''))+
  button('settings','settings','设置','Settings','class="lowSettings"')+
  button('art','eye','原画','Artwork',canShowArt()?'':'disabled')+
  button('next','right','继续','Next','class="primary" '+(page.menu?'hidden':''));
}
function stop(){
 clearTimeout(timer);
 if(mode){mode='';if(scene==='read'&&page)toolbar()}
}
// Measure the displayed runs in reading order, excluding the advance marker.
// A clipped line is timed only when it becomes completely visible.
function readingRuns(box){
 const words=box.querySelector('.words');
 if(!words)return [];
 const runs=[],walker=document.createTreeWalker(words,NodeFilter.SHOW_TEXT);
 for(let node;node=walker.nextNode();){
  const el=node.parentElement;
  if(!el.classList.contains('tail'))runs.push({node,rate:el.closest('[lang]')?.lang==='en'?43:106});
 }
 return runs;
}
function visibleEnd(box,runs=readingRuns(box)){
 const full=box.scrollHeight-box.clientHeight-box.scrollTop<=2;
 const bottom=box.getBoundingClientRect().top+box.clientTop+box.clientHeight;
 const range=document.createRange();
 let end=0;
 for(const {node} of runs){
  if(full){end+=node.length;continue}
  range.selectNodeContents(node);
  if(range.getBoundingClientRect().bottom<=bottom+.5){end+=node.length;continue}
  let low=0,high=node.length;
  while(low<high){
   const mid=Math.ceil((low+high)/2);range.setEnd(node,mid);
   if(range.getBoundingClientRect().bottom<=bottom+.5)low=mid;
   else high=mid-1;
  }
  return end+low;
 }
 return end;
}
function schedule(seen=0){
 clearTimeout(timer);
 if(!mode||page.menu||scene!=='read'||hold||panel.open||artOnly||document.hidden)return;
 let ms=115;
 if(mode==='auto'){
  const box=$('dialogue'),runs=readingRuns(box),end=visibleEnd(box,runs);
  let duration=seen?450:1050,offset=0;
  for(const {node,rate} of runs){
   if(offset>=end)break;
   const added=node.data.slice(Math.max(0,seen-offset),end-offset);
   duration+=Array.from(added).length*rate;
   offset+=node.length;
  }
  ms=Math.max(seen?1250:0,duration*prefs.pace);
 }
 timer=setTimeout(()=>advance(),ms);
}
function transition(next,naturalEnding=false){
 if(third&&!next&&pos.chapter===firstIn(partNumber))return ropeChapterEnd();
 if(!next){stop();end(sequel&&pos.chapter===2*partNumber);autoSave();return}
 trail.push(pos);pos=next;render(false,naturalEnding);
}
function advance(option){
 if(scene!=='read'||panel.open||artOnly||hold||document.hidden)return;
 if(!!page.menu!==!!option)return;
 const box=$('dialogue');
 if(!option&&mode!=='fast'&&box.scrollHeight-box.clientHeight-box.scrollTop>2){
  const seen=mode==='auto'?visibleEnd(box):0;
  const overlap=Math.ceil(parseFloat(getComputedStyle(box.querySelector('.words')).lineHeight));
  box.scrollTop+=Math.max(1,box.clientHeight-overlap);
  schedule(seen);
  return;
 }
 // Scrolling keeps the current line playing. Only the automatic page turn waits.
 if(mode==='auto'&&voice.busy()){timer=setTimeout(()=>advance(),70);return}
 const next=book.next(pos,option);
 if(next===pos)return;
 if($('toast').dataset.kind==='saved')clearMessage();
 if(!sequel&&next&&book.get(next.id).directions.some(d=>d.sfx==='hammer'&&d.impact))return hammer(next);
 if(!summer||!summerInterlude(next))transition(next);
}
function clearHold(){
 if(hold)clearTimeout(hold.timer);
 hold=null;$app.removeAttribute('data-hold');
}
function armOnset(delay,fn){
 const onset=sound.samples.onset;
 if(!onset)return arm(delay,fn);
 const beat=hold={fn,delay,waiting:true};
 const start=()=>{
  if(hold!==beat)return;
  beat.waiting=false;resumeHold();
 };
 onset.then(start,start);
}
function arm(delay,fn){
 hold={fn,delay};resumeHold();
}
function resumeHold(){
 if(hold&&!hold.waiting&&!hold.timer&&!document.hidden&&!panel.open){
  hold.start=performance.now();
  hold.timer=setTimeout(()=>{const cb=hold.fn;hold=null;cb()},hold.delay);
 }
}
function pauseHold(){
 if(hold?.timer){clearTimeout(hold.timer);hold.delay=Math.max(0,hold.delay-(performance.now()-hold.start));hold.timer=null}
}
function finalWord(){
 stop();switchScreen('pause');sound.page(page.id,false,false);$app.dataset.hold='word';
 $('credits').innerHTML='<div class="word">'+passage(page)+'</div>';
 arm(2400,()=>{
  $app.dataset.hold='horn';
  $('credits').innerHTML='<div class="caption">'+paired(['〔远处的船笛声〕','[A ship’s whistle in the distance]'])+'</div>';
  sound.play('horn');arm(1820,()=>{clearHold();transition(book.next(pos))});
 });
}
function end(naturalEnding=false){
 mediaWindow.trim();
 sound.samples.cancel();voice.cancel();
 const redraw=scene==='end';
 stop();switchScreen('end');header();
 if(naturalEnding&&pos.chapter===2*partNumber&&!replay)sound.results();
 else if(!redraw)sound.silence();
 const c=pos.chapter,hasNext=!!book.chapters[c+1]&&!replay;
 if(third){$('credits').innerHTML=ropeLog();return}
 if(c===2||c===4){$('credits').innerHTML=summer?summerResults():results();return}
 const words=page.art==='END'?page.lines.map(x=>x.words):[names[c],['章末','Chapter complete']];
 $('credits').innerHTML='<div class="finish"><div class="seal">'+icon('compass',48)+'</div>'+
  words.map((w,i)=>'<div class="endline l'+i+'">'+paired(w)+'</div>').join('')+
  '<div class="endButtons">'+(hasNext?btn('chapter','ship',T('进入','Read ')+loc(chapterNames[c+1]),'class="primary"'):'')+
  (replay?button('exit','home','结束重看','End replay'):button('review','history','重看末场','Replay last scene')+button('save','save','存档','Save')+button('home','home','返回标题','Title'))+
  '</div></div>';
}
function showArt(value){
 if(value&&!canShowArt())return;
 const returning=artOnly&&!value;
 if(value&&$('toast').dataset.kind==='saved')clearMessage();
 artOnly=value;$app.classList.toggle('artOnly',value);
 if(stage.dataset.focus)fitArt();
 if(returning&&page?.menu)armAnswers();
 if(value){stop();$('restore').innerHTML=icon('back',20)+' '+T('返回','Back')}
}
// Actor layers are independent of the background dissolve. Keep only a few
// nearby decoded images, never attach a loading portrait to the live cast.
const portraits=new Map();
let portraitRequest=0,retirePortrait;
function preparePortrait(key){
 if(!key||!images[key])return;
 const hit=portraits.get(key);
 if(hit){portraits.delete(key);portraits.set(key,hit);return hit}
 const img=new Image();
 img.alt='';img.draggable=false;img.dataset.media=key;img.decoding='async';
 const entry={img,decoded:false};
 const loaded=new Promise(resolve=>{
  img.onload=()=>resolve(true);img.onerror=()=>resolve(false);
 });
 img.src=images[key];
 entry.ready=(img.decode?img.decode().then(()=>true,()=>loaded):loaded).then(ok=>{
  entry.decoded=ok&&img.naturalWidth>0;
  if(!entry.decoded&&portraits.get(key)===entry)portraits.delete(key);
  return entry.decoded;
 });
 portraits.set(key,entry);
 if(portraits.size>5)portraits.delete(portraits.keys().next().value);
 return entry;
}
function changePortrait(key,reset=false,prepared){
 const request=++portraitRequest;
 portrait=key;clearTimeout(retirePortrait);
 if(reset){cast.replaceChildren();return}
 const old=cast.lastElementChild;
 if(cast.childElementCount>1)cast.replaceChildren(old);
 const quick=mode==='fast'||matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(!key){
  if(!old||quick){cast.replaceChildren();return}
  old.className='portrait leaving';
  retirePortrait=setTimeout(()=>{if(request===portraitRequest)old.remove()},200);
  return;
 }
 if(old?.dataset.media===key){old.className='portrait';return}
 const entry=prepared||preparePortrait(key);
 function commit(){
  if(request!==portraitRequest||scene!=='read'||page.actor!==key)return;
  if(!entry.decoded){cast.replaceChildren();portrait='';return}
  const next=entry.img;
  const expression=old&&!old.classList.contains('leaving')&&
   content.portraitOwners[key]&&content.portraitOwners[key]===content.portraitOwners[old.dataset.media];
  next.className='portrait';
  if(expression&&!quick){
   old.className='portrait previous-expression';
   next.classList.add('expression');
   cast.replaceChildren(old,next);
   retirePortrait=setTimeout(()=>{if(request===portraitRequest)old.remove()},200);
  }else{
   if(!old&&!quick)next.classList.add('entering');
   // Different people never share a rendered frame, including after a rewind.
   cast.replaceChildren(next);
  }
 }
 if(entry.decoded)commit();else entry.ready.then(commit);
}
function changeBackground(key){
 const old=stage.lastElementChild;
 if(!key){for(const previous of [...stage.children]){previous.classList.add('gone');setTimeout(()=>previous.remove(),320)}return}
 const source=new Image();source.alt='';source.draggable=false;source.dataset.media=key;
 const writing=key==='INA05'?content.ink:key==='INB03'?content.chalk:null;
 const img=writing?writingSurface(source,writing):source;
 stage.append(img);
 const ready=()=>{
  if(img!==stage.lastElementChild||img.classList.contains('gone'))return;
  if(img.source)showInk(img,page.id);
  fitArt();
  img.classList.add('visible');
  if(old){old.classList.add('gone');setTimeout(()=>old.remove(),400)}
  for(const sibling of [...stage.children])if(sibling!==img&&sibling!==old)sibling.remove();
 };
 source.onerror=()=>{
  if(img!==stage.lastElementChild||img.classList.contains('gone'))return;
  if(!source.dataset.retry){source.dataset.retry='1';source.src=images[key];return}
  stage.replaceChildren();displayArt='';
 };
 source.src=images[key];
 if(source.complete&&source.naturalWidth)ready();else source.onload=ready;
}
function rememberArt(art){
 if(content.cg.includes(art)&&images[art]&&!content.temp[art]&&!unlocked.has(art)&&!replay){
  unlocked.add(art);write('gallery',[...unlocked]);
 }
}
function picture(prepared){
 const p=page,art=p.art;
 if(summer)summerPage(p);
 const key=content.used[art]||art,media=images[key]?key:'';
 const actor=images[p.actor]?p.actor:'';
 stage.dataset.light=p.scene==='P05'&&content.temp[art]?'morning':art==='BG10'&&content.temp[art]?'night':'';
 stage.dataset.time=['B03','B04'].includes(p.scene)?'dusk':'day';
 // B05 reveals the deck support before showing the full figure. Protect the bottom edge.
 const previousFocus=stage.dataset.focus;
 stage.dataset.focus=!images.CGB05?'':p.shot==='B05.01'?'socket':key==='CGB05'?'captain':'';
 stage.classList.toggle('shadow',stage.dataset.focus==='socket'&&p.id>='B05.06');
 if(displayArt!==key){
  displayArt=key;
  stage.style.setProperty('--bg',media?cover(media):'none');
  stage.dataset.set=key;
  changeBackground(media);
 }
 if(previousFocus!==stage.dataset.focus)fitArt();
 if(stage.lastElementChild?.source)showInk(stage.lastElementChild,p.id);
 const pair=p.shot==='A07.36'&&key==='BGA07';
 if(pair&&!cast.classList.contains('pair')){
  cast.style.setProperty('--ish',cover('i0'));cast.style.setProperty('--queeq',cover('q0'));
 }
 cast.classList.toggle('pair',pair);
 if(!actor&&(third||pair||p.id==='D05.05'||p.id==='D05.35'||content.cg.includes(art)||/^(IN|BLACK|END)/.test(art)||p.type==='dialogue'))changePortrait('',true);
 else if(actor!==portrait||actor&&cast.lastElementChild?.dataset.media!==actor)changePortrait(actor,false,prepared);

 rememberArt(art);
 // Formal inserts carry their own artwork. Localized text stays in the dialogue area.
 const dialogueOnly=['BG02','IN06','BGA03','INA05','INB03'].includes(p.art)&&content.used[p.art]===p.art;
 if(p.scene==='B07'&&images.CGB07)prepareImpact();
 $('paper').innerHTML=p.wood&&content.temp[p.art]?plank(p.wood.home,p.wood.stage,Number(p.id.split('.').at(-1))):
  p.art==='INB07'&&content.temp.INB07?coin():p.art==='INA05'&&content.temp.INA05?contractPanel(p):p.type==='display'&&!dialogueOnly?'<div class="inscription">'+passage(p)+'</div>':'';
}
function fitArt(){
 const img=stage.lastElementChild;
 if(img?.source){img.style.setProperty('--zoom',1);return}
 if(!img?.naturalWidth||!stage.clientHeight)return;
 const ratio=(stage.clientWidth/stage.clientHeight)/(img.naturalWidth/img.naturalHeight);
 const fullFrame=/^(?:(?:CG|IN)[ABCDEFGHIJ]\d|e[67]$)/.test(img.dataset.media);
 const zoom=fullFrame||stage.dataset.focus?1:Math.min(1/.9,Math.max(ratio,1/ratio));
 img.style.setProperty('--zoom',zoom);
 if(stage.dataset.focus){
  const w=stage.clientWidth,h=stage.clientHeight;
  const available=prefs.overlay&&!artOnly?Math.max(1,h-$('deck').offsetHeight-4):h;
  const aspect=img.naturalWidth/img.naturalHeight;
  const shown=Math.min(w/aspect,available);
  // Portrait already has generous margins, so keep the picture centered when it fits.
  const y=Math.min((h-shown)/2,available-shown);
  stage.style.setProperty('--frameY',y+'px');
  stage.style.setProperty('--frameH',shown+'px');
  stage.style.setProperty('--frameW',shown*aspect+'px');
 }
 if(page?.menu)fitAnswers();
 if(img.dataset.media==='BGA07'){
  const height=stage.clientHeight*Math.min(1,ratio)*(prefs.overlay?zoom:1);
  cast.style.setProperty('--deckHeight',height+'px');
 }
}
new ResizeObserver(()=>{if(stage.dataset.focus)fitArt()}).observe($('deck'));
new ResizeObserver(()=>{
 fitArt();

 const size=Math.max(.25,stage.clientHeight/930);
 $('portrait-shadow').setAttribute('stdDeviation',6.6*size);$('portrait-stroke').setAttribute('stdDeviation',1.3*size);
 $('portrait-offset').setAttribute('dy',2.6*size)
}).observe(stage);
// Do not let the tap that changed pages select an answer, even if the next
// pointer press starts during the fade and is released after it. Keyboard focus
// and numbered shortcuts stay available, including with reduced motion.
function armAnswers(){
 const answers=$('actions'),first=answers.firstElementChild;
 if(!first)return;
 const token=++answerGeneration;
 answers.dataset.entering='';
 const delay=new Promise(resolve=>setTimeout(resolve,answers.getAnimations?250:350));
 const fades=answers.getAnimations?.().map(a=>a.finished)||[];
 Promise.allSettled([delay,...fades]).then(()=>{
  if(token===answerGeneration&&first===answers.firstElementChild)delete answers.dataset.entering;
 });
}
let answerGeneration=0;
function fitAnswers(){
 const answers=$('actions'),img=stage.lastElementChild;
 if(!page?.menu||!prefs.overlay||artOnly)return;
 if(stage.clientWidth>stage.clientHeight){
  if(bilingual()&&stage.clientHeight<=540){
   const overlap=(stage.clientHeight+answers.offsetHeight)/2+$('deck').offsetHeight+8-stage.clientHeight;
   answers.style.setProperty('--question-lift',Math.max(0,overlap)+'px');
  }
  return;
 }
 if(!img?.naturalWidth)return;
 const room=answers.getBoundingClientRect().top-stage.getBoundingClientRect().top-8;
 if(room<=0)return;
 const base=Math.min(stage.clientHeight,stage.clientWidth*img.naturalHeight/img.naturalWidth);
 const scale=Math.min(Number(img.style.getPropertyValue('--zoom'))||1,room/base);
 const shift=Math.min(0,room-(stage.clientHeight+base*scale)/2);
 img.style.setProperty('--choice-y',shift+'px');
 img.style.setProperty('--choice-zoom',scale);
}
const menuSize=new ResizeObserver(fitAnswers);
for(const el of [stage,$('deck'),$('actions')])menuSize.observe(el);
function text(){
 const p=page,m=p.menu;
 const speaker=m?T('选择','Choose'):p.who==='n'?T('以实玛利 · 独白','Ishmael · Narration'):loc(p.speaker);
 $('dialogue').innerHTML='<div class="speaker">'+icon(m?'compass':'star',15)+esc(speaker)+'</div>'+
 '<div class="words" lang="'+document.documentElement.lang+'">'+passage(p,m?'':'<span class="tail">✦</span>')+'</div>';
 $('dialogue').scrollTop=0;
 $('actions').innerHTML=m?m.options.map((o,i)=>{
  return '<button data-cmd="pick:'+o.key+'"><b>'+(i+1)+'</b><span>'+paired(o.label)+'</span></button>';
 }).join(''):'';
 cast.classList.toggle('choosing',!!m);$('deck').classList.toggle('menu',!!m);$('deck').scrollTop=0;
 stage.classList.toggle('question',!!m);
 if(m){armAnswers();fitAnswers()}
 else delete $('actions').dataset.entering;
}
// A cache miss must not expose the next speaker's words under the previous
// speaker. Keep the previous complete frame until both pieces can be painted.
let presentation=0;
function drawReading(){
 const generation=++presentation,entry=preparePortrait(page.actor);
 const draw=()=>{
  if(generation!==presentation||scene!=='read')return;
  $app.dataset.event=pos.id;$app.dataset.scene=page.scene;
  header();picture(entry);text();toolbar();
  voice.show(page.id,sound.samples.show(page.id));
  if(mode==='auto')schedule();
 };
 if(entry&&!entry.decoded&&cast.lastElementChild){
  // Never leave the old speaker on screen indefinitely after a network stall.
  const ready=mode==='fast'?Promise.resolve(false):Promise.race([entry.ready,new Promise(r=>setTimeout(()=>r(false),1500))]);
  ready.then(ok=>{
   if(generation!==presentation||scene!=='read')return;
   if(!ok)changePortrait('',true);
   draw();
  });
 }else draw();
}
function render(restoring=false,naturalEnding=false){
 clearTimeout(timer);
 if($('toast').dataset.kind==='saved')clearMessage();
 page=book.get(pos.id);mediaWindow.plan(restoring);voice.enter(page.id,mode==='fast');
 sound.samples.enter(page.id,restoring||mode==='fast'||panel.open||effectClips.pages[page.id]?.beforeText);clearHold();showArt(false);
 if(pos.id==='P10.54'||page.art==='END'){
  $app.dataset.event=pos.id;$app.dataset.scene=page.scene;
 }
 if(page.menu)stop();
 if(pos.id==='P10.54'){finalWord();autoSave();return}
 if(page.art==='END'){
  if(third&&!restoring&&page.chapter===2*partNumber)return ropeEnding();
  if(summer&&!restoring&&page.chapter===4)return summerEnding();
  end(naturalEnding);autoSave();return
 }
 if(third)ropeMusic(restoring);
 else if(summer)summerMusic(mode==='fast',restoring);
 else sound.page(page.id,mode==='fast',restoring);
 switchScreen('read');drawReading();
 if(!sequel&&!restoring&&page.chapter===0)for(const d of page.directions){
  const effect=d.sfx||({'P04.12':'steps','P02.C.07':'knock','P08.32':'coins'})[d.id];
  if(effect)sound.play(effect)
 }
 autoSave();if(mode==='fast')schedule();
}

function hidePanel(){
 if(panel.open)panel.close();view='';resumeHold();
 // Loading and rewinding close the panel before changing the page.
 queueMicrotask(()=>voice.sync());
}
function modal(name,heading,body){
 sound.samples.cancel();voice.pause();stop();pauseHold();view=name;
 panel.innerHTML='<header><h2 id="paneltitle">'+esc(heading)+'</h2>'+button('close','close','关闭','Close','class="compact"')+'</header><div id="inside">'+body+'</div>';
 if(!panel.open)panel.showModal();
 $('inside').scrollTop=name==='history'?$('inside').scrollHeight:0;
}
function settings(){
 modal('settings',T('偏好设置','Preferences'),'<div class="prefs"></div><p id="prefsHelp"></p>');
 paintSettings();
}
// Keep the native dialog, scroll container and buttons mounted. In particular,
// Space should continue toggling the same control after its label changes.
function paintSettings(){
 if(view!=='settings')return;
 const grid=panel.querySelector('.prefs');
 $('paneltitle').textContent=T('偏好设置','Preferences');
 const close=panel.querySelector('[data-cmd=close]');
 close.title=close.ariaLabel=close.querySelector('span').textContent=T('关闭','Close');
 function opt(cmd,key,label,value,tip=''){
  let b=grid.querySelector('[data-cmd="'+cmd+'"]');
  if(!b){
   b=document.createElement('button');b.dataset.cmd=cmd;grid.append(b);
   if(cmd==='shade'){
    const row=document.createElement('div');row.className='shadeRow';
    b.replaceWith(row);row.append(b);
   }else if(cmd==='shadeDefault')grid.querySelector('.shadeRow').append(b);
  }
  const toggle=typeof value==='boolean';
  const state=toggle?(value?T('开','On'):T('关','Off')):value;
  const title=label+(state?'　'+state:'');
  b.title=title;
  if(toggle){
   b.setAttribute('role','switch');b.setAttribute('aria-checked',value);
   b.setAttribute('aria-label',label);
   if(tip)b.setAttribute('aria-describedby','hint-'+cmd);
  }
  const text=toggle?label:title;
  const content=(key?icon(key,19):'')+'<span>'+esc(text)+(tip?'<small id="hint-'+cmd+'">'+esc(tip)+'</small>':'')+'</span>'+
   (toggle?'<strong aria-hidden="true">'+state+'</strong>':'');
  if(b.innerHTML!==content)b.innerHTML=content;
  return b;
 }
 opt('lang','lang',T('语言','Language'),T('简体中文','English'));
 opt('bilingual','log',T('双语模式','Bilingual mode'),prefs.bilingual,T('在中文下方显示英文小字','Shows English subtitles in Chinese mode'));
 opt('overlay','eye',T('界面','Layout'),prefs.overlay?T('晴海','Overlay'):T('分栏','Separate'));
 const shade=opt('shade','down',T('对白透明度','Transparency'),prefs.transparency+'%',prefs.overlay?'':T('仅在晴海界面生效','Overlay only'));
 const reset=opt('shadeDefault','',T('默认 ','Default ')+DEFAULT_SHADE+'%');
 reset.setAttribute('aria-label',T('恢复对白透明度为默认值 ','Reset transparency to ')+DEFAULT_SHADE+'%');
 if(prefs.transparency===DEFAULT_SHADE&&document.activeElement===reset)shade.focus({preventScroll:true});
 reset.disabled=prefs.transparency===DEFAULT_SHADE;
 opt('large','zoom',T('大字模式','Large text'),prefs.large);
 opt('pace','auto',T('自动阅读','Auto pace'),prefs.pace===1?T('标准','Normal'):prefs.pace>1?T('慢速','Slow'):T('快速','Fast'));
 opt('sound',sound.enabled?'music':'mute',T('总声音','Audio'),sound.enabled,
  sound.enabled?T('控制音乐、音效和配音','Music, sound effects and voice'):T('已静音，分项选择仍会保留','Muted. Individual settings are saved.'));
 opt('bgm','music',T('背景音乐','Music'),sound.bgm);
 opt('fx','anchor',T('音效','Sound effects'),sound.fx);
 opt('voice','headset',T('配音','Voice'),prefs.voice,
  T('英文配音，部分对白仅显示文字。','English voices. Some lines are text only.'));
 opt('full','full',T('进入全屏','Enter fullscreen'));
 updateFullscreen();
 opt('gallery','gallery',T('回忆','Memories'));
 $('prefsHelp').textContent=T(
  '点击画面或对白翻页，长文可滑动。空格前进，← 回退，L 回看，H 查看原画，数字键选择。\n音乐、音效和配音可分别开关，偏好保存在本机。若声音未起播，请点击画面或按键。',
  'Tap the scene or text to advance. Scroll long passages. Space advances, ← goes back, L opens history, H shows artwork and number keys select options.\nMusic, effects and voice settings are saved separately on this device. If audio hasn’t started, tap or press a key.');
}
const fullscreen=()=>!!(document.fullscreenElement||document.webkitFullscreenElement);
const requestFull=document.documentElement.requestFullscreen||document.documentElement.webkitRequestFullscreen;
const exitFull=document.exitFullscreen||document.webkitExitFullscreen;
function updateFullscreen(failed=false){
 if(view!=='settings')return;
 const b=panel.querySelector('[data-cmd=full]'),on=fullscreen();
 const supported=requestFull&&exitFull&&(document.fullscreenEnabled??document.webkitFullscreenEnabled??true);
 const label=on?T('退出全屏','Exit fullscreen'):T('进入全屏','Enter fullscreen');
 b.disabled=!supported&&!on;
 b.title=b.disabled?T('全屏不可用','Fullscreen unavailable'):label;
 b.innerHTML=icon(on?'shrink':'full',19)+'<span>'+b.title+(failed&&!b.disabled?'<small role="status">'+T('浏览器未允许切换全屏','Fullscreen change denied')+'</small>':'')+'</span>';
}
async function toggleFullscreen(){
 try{
  if(fullscreen())await exitFull.call(document);
  else await requestFull.call(document.documentElement);
  updateFullscreen();
 }catch{updateFullscreen(true)}
}
for(const type of ['fullscreenchange','webkitfullscreenchange'])document.addEventListener(type,()=>updateFullscreen());
for(const type of ['fullscreenerror','webkitfullscreenerror'])document.addEventListener(type,()=>updateFullscreen(true));
function historyView(){
 modal('history',T('回看 · 点选可回退','History · Select a line to rewind'),trail.concat(pos).map((x,i)=>{
  const p=book.get(x.id),after=trail[i+1]||pos;
  const picked=bilingual()&&p.menu?.options.find(o=>o.key===after.flags[p.menu.state]);
  const answer=picked?'<span class="chosen">'+paired(picked.label)+'</span>':'';
  return '<button class="entry" data-cmd="rewind:'+i+'" '+(i===trail.length?'disabled':'')+'><b>'+esc(loc(p.speaker))+'</b><div>'+passage(p)+answer+'</div></button>'
 }).join(''));
}
function refresh(action){
 pref();
 if(action==='lang'||action==='bilingual'){
  if(scene==='title'&&action==='lang')drawTitle();
  else if(scene==='end')end();
  else if(scene==='read')drawReading();
 }else if(scene==='read'&&(action==='overlay'||action==='large')){
  fitArt();if(page.menu)fitAnswers();
 }
 paintSettings();
}
function cmd(name,gesture=false){
 if(turning)return;
 // Resolve the destination first so a blocked title track is never briefly
 // started by Start, Continue, Load or the mute button.
 try{return execute(name,gesture)}
 finally{
  if(gesture&&!audioControls.includes(name))sound.sync(true);
  if(gesture||audioControls.includes(name))voice.sync(gesture);
 }
}
function execute(name,gesture){
 const [action,k]=name.split(':');
 if(action==='close')return hidePanel();
 if(!book&&['start','resume','load','gallery'].includes(action)){
  if(action==='start'||action==='resume')sound.silence();
  return requestBook(action);
 }
 if(action==='start'){
  if(scene!=='title')return;
  if(currentValue('auto'))return modal('new',T('从序章重新开始？','Start over?'),'<p>'+T('自动进度会更新，手动存档和回忆保留。','This updates autosave. Manual saves and memories are kept.')+'</p>'+button('new','ship','开始','Start','class="primary"'));
  return cmd('new')
 }
 if(action==='new'&&scene==='title')return newStory();
 if(action==='legacy'&&view==='load'&&/^[1-5]-(auto|[123])$/.test(k))return load(oldRecord(Number(k[0]),k.slice(2)));
 if(action==='resume'||action==='read')return load(read(k||'auto'));
 if(action==='home'||action==='exit')return title();
 if(action==='settings')return settings();
 if(action==='gallery')return gallery();
 if(action==='cg')return artwork(k);
 if(action==='full')return toggleFullscreen();
 if(audioControls.includes(action)){
  if(action==='voice')prefs.voice=!prefs.voice;else sound.toggle(action,gesture);
  if(scene==='read'&&page)mediaWindow.plan(true);
  write('prefs',prefs);header();paintSettings();return
 }
 if(['lang','bilingual','large','pace','overlay','shade','shadeDefault'].includes(action)){
  if(action==='bilingual')prefs.bilingual=!prefs.bilingual;
  if(action==='overlay')prefs.overlay=!prefs.overlay;
  if(action==='shade')prefs.transparency=(prefs.transparency+5)%55;
  if(action==='shadeDefault')prefs.transparency=DEFAULT_SHADE;
  if(action==='lang')prefs.lang=1-prefs.lang;
  if(action==='large')prefs.large=!prefs.large;
  if(action==='pace')prefs.pace=prefs.pace===1?1.5:prefs.pace>1?.65:1;
  write('prefs',prefs);refresh(action);
  return
 }
 if(action==='load'&&!replay)return slots(false);
 if(action==='review')return playCopy(k===undefined?pos.chapter:Number(k));
 if(!pos)return;
 if(action==='save'&&!replay)return slots(true);
 if(action==='write'&&read(k))return modal('overwrite',T('覆盖存档 ','Overwrite slot ')+k+'?',button('confirm:'+k,'save','确认覆盖','Overwrite','class="primary"')+button('save','back','取消','Cancel'));
 if((action==='confirm'||action==='write')&&!replay){
  write(k,compact(snapshot()));hidePanel();message(temporary?T('暂存于本窗口','Saved for this session'):T('已保存至存档 ','Saved in slot ')+k,'saved');return
 }
 if(action==='chapter')return nextChapter();
 if(scene!=='read')return;
 if(action==='art')return showArt(!artOnly);
 if(action==='history')return historyView();

 if(action==='back')return jump(trail.length-1);
 if(action==='rewind')return jump(Number(k));
 if(action==='pick')return advance(k);
 if((action==='auto'||action==='fast')&&!page.menu){
  if(mode===action)return stop();
  mode=action;
  if(mode==='fast'){mediaWindow.trim();sound.samples.cancel();voice.cancel()}
  toolbar();return schedule()
 }
 if(action==='next'){stop();advance()}
}
document.addEventListener('click',event=>{
 if(turning)return;
 const el=event.target.closest('button[data-cmd]');
 const pointer=event.detail||event.pointerType;
 if(pointer&&el?.closest('#actions[data-entering]'))return;
 if(el&&!el.disabled){
  // A modal remembers its opener. Remove pointer focus before showModal(),
  // and keep the browser's native focus restoration for keyboard activation.
  const wasOpen=panel.open;
  if(pointer)el.blur();
  cmd(el.dataset.cmd,event.isTrusted);
  if(pointer&&wasOpen&&!panel.open)document.activeElement.closest('button')?.blur();
  return;
 }
 if(event.isTrusted&&!el){sound.sync(true);voice.sync(true)}
 if(panel.open){
  if(event.target===panel){
   hidePanel();
   if(pointer)document.activeElement.closest('button')?.blur();
  }
  return;
 }
 if(artOnly)return showArt(false);
 if(scene==='read'&&!page.menu&&event.target.closest('#picture,#dialogue,#deck'))cmd('next')
});
panel.addEventListener('cancel',e=>{e.preventDefault();hidePanel()});
document.addEventListener('keydown',e=>{
 if(turning||e.metaKey||e.ctrlKey||e.altKey||panel.open||e.repeat)return;
 if((e.key===' '||e.key==='Enter')&&document.activeElement.matches('button:focus-visible'))return;
 if(scene==='end'&&!replay&&book.chapters[pos.chapter+1]&&[' ','Enter','ArrowRight'].includes(e.key)){
  e.preventDefault();return cmd('chapter',e.isTrusted);
 }
 if(scene!=='read')return;
 const key=e.key.toLowerCase();
 const action=artOnly?'art':({' ':'next',enter:'next',arrowright:'next',arrowleft:'back',l:'history',h:'art',escape:'settings'})[key]||
 (page.menu?.options[Number(key)-1]?'pick:'+page.menu.options[Number(key)-1].key:null);
 if(action){e.preventDefault();cmd(action,e.isTrusted)}
});
document.addEventListener('contextmenu',e=>{
 if(scene==='read'&&!panel.open){e.preventDefault();if(e.isTrusted)sound.sync(true);showArt(!artOnly)}
});
function sleepGame(){stop();pauseHold();voice.background(true);sound.background(true)}
function wakeGame(){resumeHold();voice.background(false);sound.background(false)}
document.addEventListener('freeze',sleepGame);
document.addEventListener('resume',wakeGame);
window.addEventListener('pagehide',sleepGame);
window.addEventListener('pageshow',e=>{if(e.persisted)wakeGame()});
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){stop();pauseHold()}else resumeHold();
 voice.sync();sound.sync();
});
$('loading').addEventListener('cancel',e=>e.preventDefault());
pref();drawTitle();
restoreLibrary().finally(()=>{if(scene==='title'&&!turning)sound.title()});
