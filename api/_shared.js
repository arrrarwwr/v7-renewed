
const TOKEN=process.env.MARKETDATA_TOKEN||"",BASE="https://api.marketdata.app/v1";
const n=(x,d=0)=>Number.isFinite(Number(x))?Number(x):d;
const clamp=(x,a=0,b=100)=>Math.max(a,Math.min(b,x));
const hasToken=()=>!!TOKEN;
const dt=x=>x?new Date(Number(x)*1000).toISOString().slice(0,10):"";
async function md(path){
  if(!TOKEN)throw Error("Missing MARKETDATA_TOKEN.");
  const r=await fetch(BASE+path,{headers:{Authorization:`Bearer ${TOKEN}`,Accept:"application/json"}});
  const txt=await r.text();
  if(!r.ok)throw Error(`MarketData ${r.status}: ${txt.slice(0,700)}`);
  return txt?JSON.parse(txt):{s:"no_data"};
}
function a(d,k,i,def=null){const v=d?.[k];return Array.isArray(v)?(v[i]??def):def}
function norm(d,ticker){
  const syms=d.optionSymbol||[], rows=[];
  for(let i=0;i<syms.length;i++){
    const bid=n(a(d,"bid",i)), ask=n(a(d,"ask",i)), last=n(a(d,"last",i));
    let mid=n(a(d,"mid",i)); if(mid<=0)mid=bid>0&&ask>0?(bid+ask)/2:last;
    const type=String(a(d,"side",i,"")).toLowerCase(), strike=n(a(d,"strike",i)), u=n(a(d,"underlyingPrice",i));
    rows.push({ticker:a(d,"underlying",i,ticker)||ticker,symbol:a(d,"optionSymbol",i,""),expiration:dt(a(d,"expiration",i)),days:n(a(d,"dte",i)),type,strike,bid,ask,last,mid:Number(mid.toFixed(4)),spreadPct:mid>0&&ask>=bid?Number((((ask-bid)/mid)*100).toFixed(2)):999,volume:Math.round(n(a(d,"volume",i))),openInterest:Math.round(n(a(d,"openInterest",i))),iv:n(a(d,"iv",i)),delta:n(a(d,"delta",i)),gamma:n(a(d,"gamma",i)),theta:n(a(d,"theta",i)),vega:n(a(d,"vega",i)),underlyingPrice:u,isItm:!!a(d,"inTheMoney",i,false),breakeven:Number((type==="call"?strike+mid:strike-mid).toFixed(2))});
  }
  return rows;
}
async function fetchTicker(t){const d=await md(`/options/chain/${encodeURIComponent(t)}/`);if(d.s==="error")throw Error(d.errmsg||"MarketData error");if(d.s==="no_data")return[];return norm(d,t)}
function clean(b={}){const o={...b};["maxPremium","minPremium","minDelta","maxDelta","minOpenInterest","minVolume","maxSpreadPct","maxDays","minDays","strikeLimit","targetMovePct"].forEach(k=>{if(o[k]===""||o[k]==null)delete o[k];else{o[k]=Number(o[k]);if(Number.isNaN(o[k]))delete o[k]}});if(!o.optionType)delete o.optionType;return o}
function score(r,b={}){
  const mid=n(r.mid),sp=n(r.spreadPct,999),delta=Math.abs(n(r.delta)),vol=n(r.volume),oi=n(r.openInterest),iv=n(r.iv),days=n(r.days);
  let bad=0;if(sp>15)bad+=25;if(vol<50)bad+=15;if(oi<100)bad+=15;if(delta<.15)bad+=25;if(days<=2)bad+=15;if(iv>1.5)bad+=10;
  let liq=clamp(100-clamp(sp*2.5,0,55)+Math.min(15,Math.log10(vol+1)*5)+Math.min(15,Math.log10(oi+1)*4));
  let val=55;if(delta>0)val+=clamp(35-(mid/delta)*3,-35,35);val=clamp(val-clamp(iv*7,0,25));
  let fit=50,pnl=null;if(b.targetMovePct){const target=r.type==="call"?r.underlyingPrice*(1+b.targetMovePct/100):r.underlyingPrice*(1-b.targetMovePct/100);const intr=r.type==="call"?Math.max(0,target-r.strike):Math.max(0,r.strike-target);pnl=Number(((intr-mid)*100).toFixed(2));fit+=pnl>0?20:-20}if(delta>=.25&&delta<=.75)fit+=10;fit=clamp(fit);
  const w=[];if(sp>15)w.push("wide spread");if(vol<50)w.push("low volume");if(oi<100)w.push("low OI");if(delta<.15)w.push("lotto delta");if(days<=2)w.push("short DTE");if(iv>1.5)w.push("high IV");
  return {...r,dealScore:Number(clamp(liq*.3+val*.25+(100-bad)*.25+fit*.2).toFixed(1)),badContractScore:bad,estimatedPnlAtTarget:pnl,warnings:w.join(", ")||"clean enough"};
}
function limitStrikes(rows,limit){if(!limit||limit<=0)return rows;const g={},out=[];for(const r of rows){const k=`${r.ticker}|${r.expiration}|${r.type}`;(g[k]||=[]).push(r)}for(const v of Object.values(g)){v.sort((a,b)=>Math.abs(a.strike-a.underlyingPrice)-Math.abs(b.strike-b.underlyingPrice));out.push(...v.slice(0,Number(limit)))}return out}
function filterRows(rows,b){return rows.filter(r=>!(b.optionType&&r.type!==b.optionType)&&!(b.maxPremium!=null&&r.mid>b.maxPremium)&&!(b.minPremium!=null&&r.mid<b.minPremium)&&!(b.minDelta!=null&&Math.abs(r.delta)<b.minDelta)&&!(b.maxDelta!=null&&Math.abs(r.delta)>b.maxDelta)&&!(b.minOpenInterest!=null&&r.openInterest<b.minOpenInterest)&&!(b.minVolume!=null&&r.volume<b.minVolume)&&!(b.maxSpreadPct!=null&&r.spreadPct>b.maxSpreadPct)&&!(b.itmOnly&&!r.isItm)&&!(b.maxDays!=null&&r.days>b.maxDays)&&!(b.minDays!=null&&r.days<b.minDays))}
async function runScan(body={}){
  const b=clean(body), tickers=b.tickers?.length?b.tickers:["AAPL"];let raw=[];
  for(const t of tickers)raw.push(...await fetchTicker(t));
  const limited=limitStrikes(raw,b.strikeLimit||0);
  let scored=limited.map(r=>score(r,b)), filtered=filterRows(scored,b).sort((a,b)=>b.dealScore-a.dealScore);
  return {ok:true,realData:hasToken(),rawCount:raw.length,limitedCount:limited.length,filteredCount:filtered.length,count:filtered.length,filtersUsed:b,results:filtered.slice(0,b.limit||50),note:"v7: raw/limited/filtered counts shown. If 0, loosen filters."};
}
function numberAfter(q,regexes){for(const re of regexes){const m=q.match(re);if(m)return Number(m[1])}return null}
function parseAI(query,tickers){
  const q=String(query||"").toLowerCase(), b={tickers:tickers?.length?tickers:["AAPL"],strikeLimit:40,limit:50};
  if(q.includes("call"))b.optionType="call"; if(q.includes("put"))b.optionType="put"; if(q.includes("in the money")||q.includes("itm"))b.itmOnly=true;
  let prem=numberAfter(q,[/(?:under|below|less than|max|maximum)\s*\$?(\d+(?:\.\d+)?)/,/\$?(\d+(?:\.\d+)?)\s*(?:premium|max)/,/around\s*\$?(\d+(?:\.\d+)?)/]); if(q.includes("20 cent"))prem=.25; if(prem!=null)b.maxPremium=prem;
  let delta=numberAfter(q,[/delta\s*(?:above|over|greater than|min|minimum)?\s*(\d+(?:\.\d+)?)/,/(\d+(?:\.\d+)?)\s*delta/]); if(delta!=null)b.minDelta=delta>1?delta/100:delta;
  let oi=numberAfter(q, [/(?:oi|open interest)\s*(?:above|over|greater than|min|minimum)?\s*(\d+)/,/(\d+)\s*(?:oi|open interest)/]); if(oi!=null)b.minOpenInterest=oi;
  let vol=numberAfter(q, [/volume\s*(?:above|over|greater than|min|minimum)?\s*(\d+)/,/(\d+)\s*volume/]); if(vol!=null)b.minVolume=vol;
  let dte=numberAfter(q, [/(?:dte|days?)\s*(?:under|below|less than|max|maximum)?\s*(\d+)/,/(?:next|within)\s*(\d+)\s*days?/]); if(dte!=null)b.maxDays=dte;
  let spread=numberAfter(q, [/spread\s*(?:under|below|less than|max|maximum)?\s*(\d+(?:\.\d+)?)/,/(?:under|below)\s*(\d+(?:\.\d+)?)\s*%\s*spread/]); if(spread!=null)b.maxSpreadPct=spread; else if(q.includes("tight spread"))b.maxSpreadPct=15;
  return b;
}
module.exports={hasToken,md,fetchTicker,runScan,parseAI};
