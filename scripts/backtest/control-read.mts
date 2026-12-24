import { readFileSync, existsSync } from 'node:fs';
const D='/private/tmp/claude-501/s/915915852037/scratchpad/sec40/', days:string[]=JSON.parse(readFileSync(D+'days.json','utf8'));
type M={c:Float64Array,b:Float64Array,s:Float64Array,vwap:Float64Array};
// minutes: close, $ bought / sold by the tick rule on each second (up second = bought, down = sold, flat = last direction)
function load(s:string,d:string):M|null{ const f=D+`${s}_${d}.json`; if(!existsSync(f)) return null; const r=JSON.parse(readFileSync(f,'utf8')) as number[][]; if(r.length<5000) return null;
  const c=new Float64Array(390),b=new Float64Array(390),sl=new Float64Array(390),vw=new Float64Array(390); let p=r[0][1],dir=0,pv=0,v=0,i=0,last=p;
  for(let m=0;m<390;m++){ while(i<r.length&&r[i][0]<(m+1)*60){ const [,cl,vol,w]=r[i++]; if(cl>p)dir=1; else if(cl<p)dir=-1; p=cl; const usd=w*vol; if(dir>0)b[m]+=usd; else if(dir<0)sl[m]+=usd; pv+=usd; v+=vol; last=cl; } c[m]=last; vw[m]=v?pv/v:last; }
  return {c,b,s:sl,vwap:vw}; }
const T=['SOXL','SOXS','QQQ','NVDA','TSLA'], data=new Map<string,M>(); for(const s of T) for(const d of days){ const m=load(s,d); if(m) data.set(s+d,m); }
// SOXL and SOXS together: buying the bear fund counts as selling the bull one
for(const d of days){ const L=data.get('SOXL'+d),S=data.get('SOXS'+d); if(L&&S){ const mix=(x:M,y:M)=>({...x,b:x.b.map((v,i)=>v+y.s[i]),s:x.s.map((v,i)=>v+y.b[i])}) as M; data.set('SOXL+SOXS'+d,mix(L,S)); } }
const sum=(a:Float64Array,i:number,n:number)=>{let x=0;for(let k=Math.max(0,i-n+1);k<=i;k++)x+=a[k];return x;};
const share=(m:M,i:number,n:number)=>{const b=sum(m.b,i,n),s=sum(m.s,i,n);return b+s?b/(b+s):.5;};
const side=(x:number,h=.05)=>x>=.5+h?1:x<=.5-h?-1:0;
type R=(m:M,i:number,mk:M|undefined,prev:number)=>number;
const px=(m:M,i:number,n:number)=>Math.sign(m.c[i]-m.c[Math.max(0,i-n)]), vw=(m:M,i:number)=>Math.sign(m.c[i]-m.vwap[i]);
const day=(m:M,i:number)=>side(share(m,i,390),.02);
// a side is kept until the share is back past the middle
const hold=(x:number,h:number,prev:number)=>side(x,h)||(prev===1&&x>.5?1:prev===-1&&x<.5?-1:0);
const vote=(v:number,p:number,k:number)=>v>=3?1:v<=-3?-1:(p&&p*v>=k?p:0);
const rules:Record<string,R>={
 'now: 10m 55/45':(m,i)=>side(share(m,i,10)),
 'F as E, keep>=0':(m,i,_,p)=>{const f=side(share(m,i,10),.03),v=f+side(share(m,i,30),.02)+px(m,i,10)+vw(m,i);return v>=3&&f===1?1:v<=-3&&f===-1?-1:(p&&p*v>=0&&f!==-p?p:0);},
 'G drop if price+VWAP both against':(m,i,_,p)=>{const f=side(share(m,i,10),.03),mv=px(m,i,10),w=vw(m,i),v=f+side(share(m,i,30),.02)+mv+w;if(v>=3&&f===1)return 1;if(v<=-3&&f===-1)return -1; return p&&p*v>=0&&f!==-p&&!(mv===-p&&w===-p)?p:0;},
 'H drop if 10m price against':(m,i,_,p)=>{const f=side(share(m,i,10),.03),mv=px(m,i,10),w=vw(m,i),v=f+side(share(m,i,30),.02)+mv+w;if(v>=3&&f===1)return 1;if(v<=-3&&f===-1)return -1; return p&&p*v>=0&&f!==-p&&mv!==-p?p:0;},
 'I drop if price against 0.15%':(m,i,_,p)=>{const f=side(share(m,i,10),.03),mv=px(m,i,10),w=vw(m,i),v=f+side(share(m,i,30),.02)+mv+w;if(v>=3&&f===1)return 1;if(v<=-3&&f===-1)return -1; return p&&p*v>=0&&f!==-p&&!(p*(m.c[i]/m.c[Math.max(0,i-10)]-1)<-.0015)?p:0;},
};
const mean=(a:number[])=>a.length?a.reduce((x,y)=>x+y,0)/a.length:NaN;
function run(tick:string,fwd:number,ds:string[]){ const out:any={}; for(const [name,r] of Object.entries(rules)){ let mv=0,mvn=0,flips=0,n=0,on=0,whip=0,runs=0; const per:number[]=[]; let hit=0,cnt=0;
  for(const d of ds){ const m=data.get(tick+d); if(!m)continue; const q=tick==='QQQ'?data.get('NVDA'+d):data.get('QQQ'+d), sg=tick==='SOXS'?-1:1; const mk=q&&sg<0?{...q,b:q.s,s:q.b}:q; let p=0,since=0; const e:number[]=[];
    for(let i=12;i<390-fwd;i++){ const x=r(m,i,mk,p); n++; if(x){on++; if(i>=22){const y=x*(m.c[i]-m.c[i-10]); mvn++; if(y>0)mv++;}} if(x!==p){flips++; if(p){runs++; if(i-since<5)whip++;} since=i;} p=x; if(x){const y=x*(m.c[i+fwd]/m.c[i]-1)*1e4; e.push(y); cnt++; if(y>0)hit++;} } if(e.length)per.push(mean(e)); }
  const mu=mean(per),sd=Math.sqrt(mean(per.map(x=>(x-mu)**2))*per.length/(per.length-1)); out[name]={flips:flips/ds.length,on:on/n,whip:whip/runs,bp:mu,t:mu/(sd/Math.sqrt(per.length)),hit:hit/cnt,mv:mv/mvn}; } return out; }
console.log('coverage flat days',days.filter(d=>{const m=data.get('SOXL'+d);return !m||m.c[100]===m.c[200];}).length,T.map(s=>s+' '+days.filter(d=>data.has(s+d)).length).join(', '));
for(const s of [...T,'SOXL+SOXS']){ const a=run(s,10,days),h1=run(s,10,days.slice(0,20)),h2=run(s,10,days.slice(20)); console.log('\n'+s+'  changes/day | shown % | gone<5min % | next 10 min bp (t) | hit % | halves bp');
  for(const k in a) console.log(k.padEnd(32),a[k].flips.toFixed(0).padStart(4),(a[k].on*100).toFixed(0).padStart(4)+'%',(a[k].whip*100).toFixed(0).padStart(4)+'%',a[k].bp.toFixed(1).padStart(7),`(${a[k].t.toFixed(1)})`,(a[k].hit*100).toFixed(1)+'%','fits price',(a[k].mv*100).toFixed(0)+'%',h1[k].bp.toFixed(1),h2[k].bp.toFixed(1)); }
