'use strict';
(() => {
  const api = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/';
  const list = $('lcList'), panels = new Map();
  const visible = () => !document.hidden && !$('liveView').hidden;
  const code = t => ({WSH:'WAS',JAC:'JAX',LA:'LAR'}[t] || t);
  const pct = x => Number.isFinite(x) ? x.toFixed(1)+'%' : '—';
  const clock = () => new Date().toLocaleTimeString();
  let games = [], busy = false, timer, updated;
  async function read(path) {
    const res = await fetch(api+path,{cache:'no-store',signal:AbortSignal.timeout(12000)});
    if (!res.ok) throw Error('Feed unavailable');
    return res.json();
  }

  function downLabel(s) {
    const words=['','1st','2nd','3rd','4th'];
    const text=String(s.shortDownDistanceText || s.downDistanceText || '').split(/\s+at\s+/i)[0].trim();
    if(/^[1-4](st|nd|rd|th)\s*(?:&|and)\s*(?:\d+|goal|inches|short)$/i.test(text))return text;
    if(!words[s.down] || s.distance==null || !(Number(s.distance)>0))return '';
    return words[s.down]+' & '+(s.isGoalToGo?'Goal':Number(s.distance));
  }

  function normalize(e) {
    const c = e.competitions[0], team = side => c.competitors.find(t=>t.homeAway===side);
    const away=team('away'), home=team('home'), s=c.situation || {};
    const a=code(away.team.abbreviation), h=code(home.team.abbreviation);
    // ESPN sometimes omits possession on returns. Only infer it with a new down.
    const nextDown=s.down>=1 && s.down<=4 && s.downDistanceText;
    const owner=s.possession ?? (nextDown && !s.lastPlay?.scoreValue ? s.lastPlay?.end?.team?.id : null);
    const poss=owner==null ? null : [away,home].find(t=>String(t.id ?? t.team.id)===String(owner));
    const state=e.status.type.state;
    return {id:e.id, a,h, state, year:e.season.year, week:e.week.number, type:e.season.type,
      time:e.date, status:state==='pre' && e.status.type.name==='STATUS_SCHEDULED' ? date(e.date) : e.status.type.shortDetail,
      as:away.score, hs:home.score, red:state==='in' && s.isRedZone,
      possession:state==='in' && e.status.type.name!=='STATUS_HALFTIME' && poss ? code(poss.team.abbreviation) : null,
      downLabel:downLabel(s),
      field:[poss && code(poss.team.abbreviation),s.downDistanceText].filter(Boolean).join(' · '),
      last:s.lastPlay, prob:s.lastPlay?.probability};
  }

  function match(g) {
    const w=payload?.weeks.find(x=>x.season===g.year && x.week===g.week && g.type===2);
    g.pick=w?.games.find(p=>p.home===g.h && p.away===g.a);
    g.late=g.pick && !pregameEligible(w,g.pick);
    g.side=g.pick?.pick || g.h;
    const delta=(g.hs-g.as)*(g.side===g.h?1:-1);
    g.result=!g.pick || g.state==='pre' || !Number.isFinite(delta) ? '' :
      delta===0?'Tied':g.state==='post'?(delta>0?'Correct':'Missed'):(delta>0?'Leading':'Trailing');
  }

  function wp(g,p) {
    if (!Number.isFinite(p?.homeWinPercentage)) return null;
    return 100*(g.side===g.h?p.homeWinPercentage:
      (p.awayWinPercentage ?? 1-p.homeWinPercentage-(p.tiePercentage||0)));
  }

  function market(g) {
    const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'2-digit',month:'short',day:'2-digit'}).formatToParts(new Date(g.time));
    const d=Object.fromEntries(parts.map(p=>[p.type,p.value]));
    const abbr=t=>t==='JAX'?'JAC':t;
    const slug=[names[g.a],names[g.h]].join('-vs-').replaceAll(' ','-');
    return encodeURI(('https://kalshi.com/markets/kxnflgame/'+slug+'/kxnflgame-'+d.year+d.month+d.day+abbr(g.a)+abbr(g.h)).toLowerCase());
  }

  // Compare consecutive feed updates, independent of filters and open details.
  const observations=new Map(), notices=new Map();
  function paintBorder(panel) {
    const g=panel.game, notice=notices.get(g.id);
    panel.card.dataset.alert=g.red?'red':notice?'yellow':'';
    panel.card.querySelector('.lcNotice').textContent=notice?.label||'';
  }
  function highlight(id,label) {
    const old=notices.get(id);
    if(old?.label==='Score' && label!=='Score') return;
    clearTimeout(old?.timer);
    const repaint=()=>{const panel=panels.get(id);if(panel)paintBorder(panel);};
    const timer=setTimeout(()=>{notices.delete(id);repaint();},60000);
    notices.set(id,{label,timer});
    repaint();
  }
  function checkChanges(g) {
    const prev=observations.get(g.id);
    const now=Date.now();
    const home=g.prob?.homeWinPercentage;
    const live=g.state==='in';
    const score=[g.as,g.hs].map(v=>v==null||v===''?NaN:Number(v));
    if(prev && now-prev.time<120000 && (live||prev.live)){
      if(score.some((v,i)=>v>prev.score[i])) highlight(g.id,'Score');
      else if(live && prev.live && Number.isFinite(home) && Number.isFinite(prev.home)
          && Math.abs(home-prev.home)>=0.1-1e-9) highlight(g.id,'ESPN swing');
    }
    observations.set(g.id,{time:now,score,home,live});
  }

  function summary(g,panel) {
    paintBorder(panel);
    const p=g.pick, live=g.state==='in';
    const ball='<span class="good lcBall" role="img" aria-label="Has possession" title="Has possession">●</span>';
    const row=(team,proj,score)=>`<div class="lcRow"><b>${esc(team)}${g.possession===team?'&nbsp;'+ball+(g.downLabel?`<span class="lcDown">${esc(g.downLabel)}</span>`:''):''} <small>${esc(names[team])}</small></b><span>${fmt(proj)}</span><strong>${g.state==='pre'?'—':esc(score)}</strong></div>`;
    const prob=wp(g,g.prob) ?? panel.points?.at(-1)?.value;
    const outcome=['Leading','Correct'].includes(g.result)?'good':['Missed','Trailing'].includes(g.result)?'bad':'';
    panel.head.innerHTML=`<div class="lcTop"><b class="${live?'good':''}">${live?'● LIVE · ':''}${esc(g.status)} ${g.red?' · RED ZONE':''}</b><span>Model</span><span>Score</span></div>
      ${row(g.a,p?.away_score,g.as)}${row(g.h,p?.home_score,g.hs)}
      <div class="lcOdds"><span>${p?`Model · <b>${esc(g.side)} ${pct(p.confidence)}</b>${g.late?' (late)':''}`:'No published pick'}</span>
      <span class="${outcome}">${g.result}</span></div>
      <div class="lcOdds"><span>ESPN · ${esc(g.side)} win probability</span><b>${pct(prob)}</b></div>
      ${live?`<p>${esc(g.field)}${g.field?' · ':''}${esc(g.last?.text||'Waiting for next play')}</p>`:''}`;
  }

  function create(g) {
    const card=document.createElement('article');
    card.className='lcCard';
    card.innerHTML=`<div class="lcNotice"></div><div class="lcHead"></div><details><summary>Win probability & play-by-play</summary>
      <small role="status"></small><div class="lcPlot"></div><div class="lcTip"></div>
      <select aria-label="Filter plays"><option>All plays</option><option>Scoring</option><option>Turnovers</option><option>Big swings</option></select>
      <div class="lcPlays" tabindex="0"></div></details>
      <div class="lcLinks"><a href="https://www.espn.com/nfl/game/_/gameId/${g.id}" target="_blank" rel="noopener">ESPN</a>
      <a href="${esc(market(g))}" target="_blank" rel="noopener">Kalshi market</a></div>`;
    const el=q=>card.querySelector(q);
    const panel={card,head:el('.lcHead'),details:el('details'),status:el('small'),plot:el('.lcPlot'),
      tip:el('.lcTip'),filter:el('select'),plays:el('.lcPlays'),game:g};
    panel.details.ontoggle=()=>{if(panel.details.open) detail(panel);};
    panel.filter.onchange=()=>{panel.plays.scrollTop=0; playList(panel);};
    panels.set(g.id,panel);
    return panel;
  }

  function render() {
    if (!visible() || !updated) return;
    games.forEach(match);
    const n=label=>games.filter(g=>g.result===label).length;
    const stats=['Correct','Missed','Leading','Trailing','Tied'].map(k=>[k,n(k)]);
    stats.push(['Projected W–L–T',[n('Correct')+n('Leading'),n('Missed')+n('Trailing'),n('Tied')].join('–')]);
    $('lcStats').innerHTML=stats.map(([k,v])=>`<div>${k}<strong>${v}</strong></div>`).join('');
    const filter=$('lcFilter').value;
    const show=games.filter(g=>filter==='all'||filter===g.state||(filter==='red'&&g.red));
    list.querySelector('.lcEmpty')?.remove();
    for(const [id,p] of panels) if(!show.some(g=>g.id===id)) p.card.remove();
    if(!show.length) list.innerHTML='<p class="lcEmpty">No games in this view right now.</p>';
    show.forEach((g,i)=>{
      const p=panels.get(g.id)||create(g);
      if(p.game.side!==g.side){p.points=null;p.loaded=false;p.final=false;p.tip.textContent='';p.plot.replaceChildren();p.plays.replaceChildren();}
      p.game=g;
      summary(g,p);
      p.details.hidden=g.state==='pre';
      if(list.children[i]!==p.card) list.insertBefore(p.card,list.children[i]||null);
      if(p.details.open && !p.details.hidden) detail(p);
    });
  }

  function playTime(p) {
    if(!p?.period) return '';
    return (p.period.number>4?'OT'+(p.period.number-4):'Q'+p.period.number)+' '+(p.clock?.displayValue||'');
  }
  function plot(panel) {
    const {points,game:g,tip}=panel;
    if(!points.length){panel.plot.textContent='ESPN probability history unavailable.';tip.textContent='';return;}
    const x=i=>40+440*i/Math.max(1,points.length-1), y=v=>145-1.3*v;
    const model=g.pick?.confidence;
    const path=points.map((pt,i)=>x(i).toFixed(1)+','+y(pt.value).toFixed(1)).join(' ');
    const oldSlider=panel.plot.querySelector('input');
    const focused=oldSlider && document.activeElement===oldSlider;
    const index=oldSlider && +oldSlider.value < +oldSlider.max ? Math.min(+oldSlider.value,points.length-1) : points.length-1;
    panel.plot.innerHTML=`<div class="lcLegend">ESPN · ${esc(g.side)} ${pct(points.at(-1).value)} <span>${Number.isFinite(model)?'Model · '+pct(model):''}</span></div>
      <svg viewBox="0 0 500 174" role="img" aria-label="${esc(g.side)} win probability by play">
      ${[0,50,100].map(v=>`<path stroke="#314451" d="M40 ${y(v)}H480"/><text x="0" y="${y(v)+4}">${v}%</text>`).join('')}
      <text x="40" y="167">First update</text><text x="480" text-anchor="end" y="167">Latest</text>
      ${Number.isFinite(model)?`<path stroke="#cdfc79" stroke-width="2" stroke-dasharray="6 5" d="M40 ${y(model)}H480"/>`:''}
      <polyline fill="none" stroke="#91c8f5" stroke-width="2.5" points="${path}"/><circle r="5" fill="white"/></svg>
      <input aria-label="Inspect probability by play" type="range" min="0" max="${points.length-1}" value="${points.length-1}">`;
    const svg=panel.plot.querySelector('svg'), slider=panel.plot.querySelector('input');
    function inspect(i) {
      const pt=points[i], play=pt.play, dot=svg.querySelector('circle');
      dot.setAttribute('cx',x(i));dot.setAttribute('cy',y(pt.value));
      slider.value=i;
      tip.textContent=[playTime(play),pct(pt.value),play && g.a+' '+play.awayScore+' – '+g.h+' '+play.homeScore,play?.text].filter(Boolean).join(' · ');
    }
    slider.oninput=()=>inspect(+slider.value);
    svg.onpointermove=e=>inspect(Math.round(Math.max(0,Math.min(1,((e.clientX-svg.getBoundingClientRect().left)/svg.clientWidth*500-40)/440))*(points.length-1)));
    inspect(index);
    if(focused) slider.focus({preventScroll:true});
  }

  function playList(panel) {
    const filter=panel.filter.selectedIndex;
    const turnover=p=>!/no play/i.test(p.text) && (
      /intercept|turnover on downs/i.test(p.type?.text) || /intercepted|turnover on downs/i.test(p.text) ||
      (/fumble/i.test(p.text) && p.start?.team?.id && p.end?.team?.id && p.start.team.id!==p.end.team.id));
    const rows=(panel.rows||[]).filter(p=>[true,p.scoringPlay,turnover(p),Math.abs(p.delta)>=10][filter]);
    panel.plays.innerHTML=rows.map(p=>`<div><b>${esc(playTime(p))} · ${esc(p.awayScore)}–${esc(p.homeScore)}</b>
      <span class="${p.delta>0?'good':'bad'}">${Number.isFinite(p.delta)?(p.delta>0?'+':'')+p.delta.toFixed(1)+' pp':''}</span>
      <div>${esc(p.text)}</div></div>`).join('') || 'No matching plays yet.';
  }

  async function detail(panel) {
    const g=panel.game;
    if(!visible() || panel.busy || (panel.loaded && (panel.final || Date.now()-panel.loaded<12000))) return;
    panel.busy=true;
    if(!panel.loaded) panel.status.textContent='Loading ESPN history…';
    try {
      const data=await read('summary?event='+g.id);
      if(panel.game.side!==g.side) return;
      const drives=[...(data.drives?.previous||[]),data.drives?.current].filter(Boolean);
      const byId=new Map(drives.flatMap(d=>d.plays||[]).map(p=>[String(p.id),p]));
      const points=[];
      for(const item of data.winprobability||[]) {
        const value=wp(g,item), play=byId.get(String(item.playId));
        if(value===null) continue;
        if(play && points.length) play.delta=value-points.at(-1).value;
        points.push({value,play});
      }
      panel.points=points;
      panel.rows=[...byId.values()].reverse();
      panel.final=g.state==='post' && data.header?.competitions?.[0]?.status?.type?.completed;
      panel.loaded=Date.now();
      panel.status.textContent='ESPN · '+clock()+' · Changes in '+g.side+' win chance (percentage points). Big swings ≥10 pp.';
      summary(panel.game,panel);
      plot(panel);playList(panel);
    } catch {
      panel.status.textContent='ESPN history unavailable. Any previous plays may be stale. Close and reopen to retry.';
    } finally {panel.busy=false;}
  }

  async function refresh() {
    if(busy || document.hidden) return;
    busy=true;
    $('lcRefresh').disabled=true;
    try {
      const b=await read('scoreboard');
      const order={in:0,pre:1,post:2};
      games=b.events.filter(e=>/^\d+$/.test(e.id)).map(normalize).sort((a,b)=>order[a.state]-order[b.state]||Date.parse(a.time)-Date.parse(b.time));
      games.forEach(checkChanges);
      updated=clock();
      const count=games.filter(g=>g.state==='in').length;
      $('liveCount').textContent=count?'● '+count:'';
      $('lcWeek').textContent='ESPN / '+(b.season?.year||'NFL')+' · WEEK '+(b.week?.number||'—');
      $('lcStatus').textContent=(count?count+' live':'No games live')+' · Checked '+updated+' · Refreshes every 15s here. Feed may lag.';
      render();
    } catch {
      $('liveCount').textContent='';
      $('lcStatus').textContent='ESPN unavailable. '+(updated?'Showing stale scores from '+updated+'.':'Retrying automatically.');
    } finally {
      busy=false;$('lcRefresh').disabled=false;
      clearTimeout(timer);
      if(!document.hidden) timer=setTimeout(refresh,visible()?15000:90000);
    }
  }
  $('liveTab').onclick=()=>view('live');
  $('lcRefresh').onclick=refresh;
  // Preserve the preferred count when a window temporarily becomes narrower.
  const columns=$('lcColumns'), sizeKey='nfl.live.columns';
  let preferred=0;
  try {
    const saved=Number(localStorage.getItem(sizeKey));
    if(Number.isInteger(saved) && saved>=1 && saved<=8) preferred=saved;
  } catch {}
  function sizeGrid() {
    if(!list.clientWidth) return;
    const limit=Math.min(8,Math.max(1,Math.floor((list.clientWidth+12)/252)));
    const count=Math.min(preferred,limit);
    if(count) list.dataset.columns=String(count);
    else delete list.dataset.columns;
    for(const opt of columns.options) opt.disabled=Number(opt.value)>limit;
    columns.value=String(count);
  }
  columns.onchange=()=>{
    preferred=Number(columns.value);
    try {localStorage.setItem(sizeKey,String(preferred));} catch {}
    sizeGrid();
  };
  new ResizeObserver(sizeGrid).observe(list);
  document.addEventListener('dashboardview',sizeGrid);
  $('lcFilter').onchange=render;
  document.addEventListener('picksloaded',render);
  document.addEventListener('dashboardview',()=>{
    history.replaceState(null,'',visible()?'#live':location.pathname+location.search);
    if(visible()){render();refresh();}
  });
  document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)refresh();});
  if(location.hash==='#live') view('live'); else refresh();
})();
