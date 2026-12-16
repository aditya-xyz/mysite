import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import type {Map as GLMap} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import {showJourney,fit,makeMap,updateStops,exportPassport} from './map';
import {nextBeat,replayEnd} from './replay';
import {
  stations, siteById, invoices, invoiceGroups, telemetry, audit, favorite, states, months, passportStats,
  driving, autopilotStat, tripPeriod, roadCount, directCount, matched, ambiguous, billedCents, chargedWh, elapsed, sum, money, number, duration, dayOf, isoDay, dateLabel,
  type Invoice
} from './model';

const stateNames:Record<string,string> = {
  AZ:'Arizona', CA:'California', CO:'Colorado', ID:'Idaho', NM:'New Mexico',
  NV:'Nevada', OR:'Oregon', TX:'Texas', UT:'Utah', WA:'Washington'
};
const stateLabel = (state:string)=>stateNames[state] ?? state;

const paths = {
  chevron:'m6 9 6 6 6-6',
  pin:'M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0Zm-4.5 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  bolt:'M13 2 4 14h7l-1 8 10-12h-7l1-8Z',
  download:'M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4',
  play:'M8 5v14l11-7Z',
  pause:'M9 5v14m6-14v14',
  reset:'M5 10a7 7 0 1 1 1 7M5 5v5h5',
  target:'M12 3v4m0 10v4M3 12h4m10 0h4m-4 0a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z',
  close:'m6 6 12 12M18 6 6 18',
  plus:'M5 12h14m-7-7v14',
  minus:'M5 12h14',
  arrow:'M6 12h12m-5-5 5 5-5 5',
};
function Icon({name,size=17}:{name:keyof typeof paths,size?:number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill={name==='play' ? 'currentColor':'none'} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

function StationDetails({id,visible,onClose}:{id:number,visible:Invoice[],onClose:()=>void}) {
  const site = siteById.get(id)!;
  const rows = visible.filter(row=>row.station===id);
  const energy = rows.filter(row=>row.kwh!==null).length;
  const list = useRef<HTMLDivElement>(null);
  useEffect(()=>{list.current?.scrollTo(0,0);},[id]);
  return <aside className="station-detail" aria-label="Station details">
    <div className="station-head"><span className="eyebrow"><i className="red-dot"/> SUPERCHARGER</span><button className="icon" aria-label="Close station details" onClick={onClose}><Icon name="close"/></button></div>
    <h2>{site.name}</h2><p>{site.address}</p>
    <div className="station-totals"><span><strong>{rows.length}</strong>Invoice visits</span><span><strong>{money(sum(rows,row=>row.cents))}</strong>Invoiced</span><span><strong>{energy ? number(sum(rows,row=>row.kwh ?? 0))+' kWh':'—'}</strong>Billed · {energy}/{rows.length} visits</span></div>
    <div ref={list} className="visit-list" tabIndex={0}>
      {[...rows].reverse().map(row=>{
        const session = row.match===null ? null : telemetry[row.match];
        return <div className="visit" key={invoices.indexOf(row)}>
          <strong>{dateLabel(row.date)}</strong><span>{row.kwh!==null ? row.kwh+' kWh billed' : row.minutes+' min billed'}{session && <small>~{duration(session.seconds)} telemetry · estimated link</small>}</span><span>{money(row.cents)}</span>
        </div>;
      })}
    </div>
  </aside>;
}

function PassportMap({onProgress,day,playing,visible,active,selected,onSelect}:{onProgress:(progress:number)=>void,day:number,playing:boolean,visible:Invoice[],active:Set<number>,selected:number|null,onSelect:(id:number|null)=>void}) {
  const node = useRef<HTMLDivElement>(null);
  const ref = useRef<GLMap>();
  const journey = useRef<ReturnType<typeof showJourney>>();
  const [ready,setReady]=useState(false);
  const [error,setError]=useState(false);
  const latest = useRef({playing,onSelect});
  latest.current = {playing,onSelect};
  useEffect(()=>{
    let map: GLMap;
    try {map=makeMap(node.current!);} catch {setError(true);return;}
    ref.current=map;
    const load = () => {
      fit(map);
      setReady(true);
      map.on('mousemove',event=>{
        const pins=map.queryRenderedFeatures(event.point,{layers:['pin','stop-name']});
        map.getCanvas().style.cursor=pins.length ? 'pointer' : '';
      });
      map.on('click',event=>{
        const {x,y}=event.point;
        const label=map.queryRenderedFeatures(event.point,{layers:['stop-name']})[0];
        const pin=label ?? map.queryRenderedFeatures([[x-11,y-11],[x+11,y+11]],{layers:['pin']})
          .sort((a,b)=>map.project(siteById.get(a.properties.id)!.coordinates).dist(event.point)-map.project(siteById.get(b.properties.id)!.coordinates).dist(event.point))[0];
        if(pin) latest.current.onSelect(pin.properties.id);
      });
    };
    map.once('load',load);
    map.once('error',()=>setError(true));
    let width=0, height=0;
    const observer=new ResizeObserver(()=>{
      const nextWidth = node.current?.clientWidth || 0;
      const nextHeight = node.current?.clientHeight || 0;
      if(!nextWidth || (width===nextWidth && height===nextHeight)) return;
      height=nextHeight;
      width=nextWidth;
      map.resize();
      fit(map);
    });
    observer.observe(node.current!);
    return ()=>{observer.disconnect(); map.remove();};
  },[]);
  useEffect(()=>{
    if(ref.current && ready) updateStops(ref.current,visible,active,selected);
  },[visible,active,ready,selected]);
  useEffect(()=>{
    const map = ref.current;
    if(!ready || !map) return;
    const animate = latest.current.playing && active.size && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    journey.current = showJourney(map,visible,active,animate ? nextBeat(day).ms : 0,day===replayEnd,onProgress);
    return ()=>journey.current?.dispose();
  },[ready,day,visible,active,onProgress]);
  useEffect(()=>{
    journey.current?.setPlaying(playing);
  },[playing,ready]);
  React.useLayoutEffect(()=>{
    const map = ref.current;
    if(!ready || !map || selected===null) return;
    const center = map.getCenter(), zoom = map.getZoom();
    // Keep the chosen pin clear of the details sheet.
    const {clientWidth:w,clientHeight:h} = map.getContainer();
    const offset:[number,number] = window.innerWidth<=750 ? [0,-h*.32] : [-w*.21,0];
    map.easeTo({center:siteById.get(selected)!.coordinates,zoom:Math.max(6,map.getZoom()),offset,duration:380});
    return ()=>{
      if(map.getContainer().isConnected) map.jumpTo({center,zoom});
    };
  },[selected,ready]);
  return <>
    <div ref={node} className="atlas-map" aria-label="Map of verified Supercharger locations"/>
    {error && <p className="map-error" role="status">Map rendering is unavailable. Station details are available in Browse stations.</p>}
    {ready && <div className="map-controls">
      <button className="icon" aria-label="Zoom in" onClick={()=>ref.current?.zoomIn()}><Icon name="plus"/></button>
      <button className="icon" aria-label="Zoom out" onClick={()=>ref.current?.zoomOut()}><Icon name="minus"/></button>
      <button className="icon" aria-label="Fit all stations" onClick={()=>ref.current && fit(ref.current)}><Icon name="target"/></button>
    </div>}
  </>;
}

function App() {
  const counter = useRef<HTMLSpanElement>(null);
  const clock=useRef({day:-1,elapsed:0});
  const [day,setDay]=useState(replayEnd);
  const [playing,setPlaying]=useState(false);
  const [selected,setSelected]=useState<number|null>(null);
  const [busy,setBusy]=useState(false);
  const [exportError,setExportError]=useState('');
  const [month,setMonth]=useState<number|null>(null);
  const full=day===replayEnd;
  const onProgress = React.useCallback((progress:number)=>{
    const start = driving.cumulative[day-1] ?? 0;
    if(counter.current) counter.current.textContent=number(start+(driving.cumulative[day]-start)*progress);
  },[day]);
  const date=isoDay(day);
  const visible=useMemo(()=>invoices.filter(row=>row.date<=date),[date]);
  const latestBills=useMemo(()=>visible.filter(row=>row.date===date),[visible,date]);
  const active=useMemo(()=>new Set(full ? [] : latestBills.map(row=>row.station)),[latestBills,full]);
  const current=selected!==null && visible.some(row=>row.station===selected) ? selected : null;
  const sessionProgress=telemetry.filter(row=>row.start.slice(0,10)<=date).length;
  const replaySites=[...active].map(id=>siteById.get(id)!);
  const stationGroups=useMemo(()=>{
    const visited = new Set(visible.map(row=>row.station));
    return states.map(state=>({
      state,
      sites:stations.filter(site=>site.state===state && visited.has(site.id))
        .sort((a,b)=>a.name.localeCompare(b.name))
    })).filter(group=>group.sites.length)
      .sort((a,b)=>stateLabel(a.state).localeCompare(stateLabel(b.state)));
  },[visible]);
  const peak=Math.max(...months.flatMap(row=>[row.invoices,row.sessions]));

  useEffect(()=>{
    if(clock.current.day!==day) clock.current={day,elapsed:0};
    if(!playing || full) return;
    const beat=nextBeat(day);
    const start=performance.now();
    const handle=window.setTimeout(()=>setDay(beat.next),beat.ms-clock.current.elapsed);
    return ()=>{
      clearTimeout(handle);
      clock.current.elapsed+=performance.now()-start;
    };
  },[day,full,playing]);
  useEffect(()=>{if(full) setPlaying(false);},[full]);
  useEffect(()=>{
    function close(event:KeyboardEvent) {if(event.key==='Escape') setSelected(null);}
    window.addEventListener('keydown',close);
    return ()=>window.removeEventListener('keydown',close);
  },[]);

  async function download() {
    setBusy(true);
    setExportError('');
    try {
      const png=await exportPassport();
      const url=URL.createObjectURL(png);
      const link=document.createElement('a');
      link.href=url;
      link.download='2021-supercharging-passport.png';
      link.click();
      window.setTimeout(()=>URL.revokeObjectURL(url),30000);
    } catch {
      setExportError('PNG creation failed. Try exporting again.');
    } finally {setBusy(false);}
  }
  function openFavorite() {
    setDay(replayEnd);
    setPlaying(false);
    setSelected(favorite.id);
    document.getElementById('passport')?.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
  }

  return <main className="shell">
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark"><Icon name="bolt" size={24}/></span>
        <div><h1>Supercharging Passport</h1><p>Jan 1 – Dec 31, 2021</p></div>
      </div>
      <button className="secondary export" aria-label={busy ? "Exporting PNG" : "Export PNG"} onClick={download} disabled={busy}><Icon name="download"/><span>{busy ? 'Exporting…':'Export PNG'}</span></button>
    </header>
    {exportError && <p className="export-error" role="status">{exportError}</p>}
    <section className="passport" id="passport" aria-label="Annual charging passport">
      <PassportMap onProgress={onProgress} day={day} playing={playing} visible={visible} active={active} selected={current} onSelect={id=>{setPlaying(false);setSelected(id);}}/>
      <div className="map-fade" aria-hidden="true"/>
      {passportStats.map((stat,index)=><div className={`stat stat-${index}`} key={stat.label}>
        <span className="stat-label">{stat.label}</span>
        <div className="stat-value">{index===3 && !full ? <span ref={counter}>{number(driving.cumulative[day])}</span> : stat.value}{stat.unit && <small>{stat.unit}</small>}</div>
        <span className="scope">{stat.scope}</span>
      </div>)}
      <div className="map-caption"><span><i className="red-dot"/> Invoice locations</span><span className="route-key">Estimated route</span><span>Natural Earth · Supercharge.info</span></div>
      {current!==null && <StationDetails id={current} visible={visible} onClose={()=>setSelected(null)}/>}
    </section>
    <section className="replay" aria-labelledby="replay-title">
      <div className="replay-top">
        <div className="replay-actions">
          <button className="play" onClick={()=>{if(full) setDay(0);setSelected(null); setPlaying(!playing);}} aria-label={playing ? 'Pause replay':'Play replay'}><Icon name={playing ? 'pause':'play'}/></button>
          <button className="icon reset" title="Show full year" aria-label="Show full year" onClick={()=>{setPlaying(false);setDay(replayEnd);}}><Icon name="reset" size={20}/></button>
          <div className="replay-info"><h2 id="replay-title">{replaySites.length===1 ? replaySites[0].name : replaySites.length ? `${replaySites.length} Superchargers` : 'Charging replay'}</h2><p>{full ? 'Full year' : dateLabel(date)} <span aria-hidden="true">·</span> {visible.length} invoices <span aria-hidden="true">·</span> {sessionProgress} telemetry sessions</p></div>
        </div>
        <label className="station-picker"><span className="sr-only">Browse stations</span><Icon name="pin"/><select value={current ?? ''} onChange={event=>{setPlaying(false);setSelected(event.target.value ? Number(event.target.value) : null);}}>
          <option value="">Browse stations</option>
          {stationGroups.map(({state,sites})=><optgroup key={state} label={stateLabel(state)}>
            {sites.map(site=><option key={site.id} value={site.id}>{site.name}</option>)}
          </optgroup>)}
        </select><Icon name="chevron"/></label>
      </div>
      <div className="timeline">
        <input aria-label="Replay day" aria-valuetext={dateLabel(date)} type="range" min="0" max={replayEnd} value={day}
          style={{'--progress':(day/replayEnd)*100+'%'} as React.CSSProperties} onChange={event=>{setPlaying(false);setSelected(null);setDay(Number(event.target.value));}}/>
        <div className="timeline-labels" aria-hidden="true">{months.map(item=><span key={item.name}>{item.name}</span>)}</div>
      </div>
    </section>
    <section className="highlights" aria-labelledby="highlights-title">
      <h2 id="highlights-title">Year in numbers</h2>
      <div className="overview">
        <div><span className="overview-label">States visited</span><strong>{states.length}</strong><small>{states.join(' · ')}</small></div>
        <div><span className="overview-label">Total expenditure</span><strong>{money(billedCents)}</strong><small>Invoiced, including tax</small></div>
        <div><span className="overview-label">Time Supercharging</span><strong>{duration(elapsed)}</strong><small>Telemetry coverage</small></div>
        <button onClick={openFavorite} className="favorite"><span className="overview-label">Most visited Supercharger</span><strong>{favorite.name.split(' - ')[0]} <Icon name="arrow" size={19}/></strong><small>{invoiceGroups.get(favorite.id)!.length} invoice visits · {favorite.address.split(',')[0]}</small></button>
        <div className="autopilot"><span className="overview-label">{autopilotStat.label}</span><strong>{autopilotStat.value} mi</strong><small>{autopilotStat.scope}</small></div>
      </div>
    </section>
    <section className="months" aria-labelledby="months-title">
      <div className="section-head"><h2 id="months-title">Monthly charging</h2><div className="legend"><span><i className="red-dot"/> Invoices</span><span><i className="gray-dot"/> Telemetry sessions</span></div></div>
      <div className="chart" aria-label="Monthly counts. Select a month to see totals.">
        {months.map((row,index)=><button className="month" key={row.name} aria-pressed={index===month}
          aria-label={`${row.name}: ${row.invoices} invoices, ${row.sessions} telemetry sessions`} onClick={()=>setMonth(index===month ? null : index)}>
          <span className="bars"><i className="invoice-bar" style={{height:row.invoices/peak*100+'%'}}/><i className="telemetry-bar" style={{height:row.sessions/peak*100+'%'}}/></span><span>{row.name}</span>
        </button>)}
      </div>
      {month!==null && <p className="month-detail" role="status"><strong>{months[month].name}</strong> · {months[month].invoices} invoices · {money(months[month].cents)} invoiced · {months[month].sessions} telemetry sessions · {number(months[month].wh/1000,3)} kWh · {duration(months[month].seconds)}</p>}
      <details className="monthly-table"><summary>View monthly totals</summary><div className="table-wrap"><table><thead><tr><th>Month</th><th>Invoices</th><th>Invoiced</th><th>Telemetry sessions</th><th>Telemetry kWh</th><th>Telemetry time</th></tr></thead>
        <tbody>{months.map(row=><tr key={row.name}><th scope="row">{row.name}</th><td>{row.invoices}</td><td>{money(row.cents)}</td><td>{row.sessions}</td><td>{number(row.wh/1000,3)}</td><td>{duration(row.seconds)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">2021</th><td>{invoices.length}</td><td>{money(billedCents)}</td><td>{telemetry.length}</td><td>{number(chargedWh/1000,3)}</td><td>{duration(elapsed)}</td></tr></tfoot>
      </table></div></details>
    </section>
    <details className="method">
      <summary>Data coverage and reconciliation</summary>
      <div className="method-text">
        <p><strong>Verified in source.</strong> {audit.pdfCopies} PDFs across loose files and the nested ZIP reduced to {audit.distinctInvoices} invoice IDs across all years. The 2021 event dates identify {invoices.length} Supercharging invoices. {audit.premium} 2021 Premium Connectivity invoices are outside the charging totals. The {audit.csvYearRows} UTC-start telemetry records include {telemetry.length} Supercharger sessions. Only invoices identify stations or prices.</p>
        <p><strong>Estimated overlap.</strong> {matched} pairs are mutual one-to-one candidates using the UTC or station-local start or end date and an energy difference of at most 1 kWh, or a time difference of at most 2 minutes for time-billed invoices. {ambiguous} other invoices have candidates that are ambiguous. {invoices.length-matched-ambiguous} have no candidate under these rules. {telemetry.length-matched} telemetry sessions remain unpaired. The archive has no shared event key.</p>
        <p><strong>Estimated miles driven.</strong> The January 1 odometer estimate assumes steady driving between the August 2020 and April 2021 service visits. Replay spreads mileage evenly between odometer readings through October 5. After check-in that day, recorded trips add {number(driving.postService,2)} miles through December 31.</p>
        <p><strong>Autopilot miles.</strong> Tesla Safety Score recorded {driving.trips} trips covering {number(driving.tripMiles,2)} miles from {tripPeriod} (UTC). Subtracting miles driven without Autopilot gives {number(driving.autopilot,2)} Autopilot miles. Earlier months are unavailable. Tesla excludes service-mode trips and trips shorter than 0.1 miles.</p>
        <p><strong>Estimated route.</strong> The blue line connects verified stops in invoice order using simplified Natural Earth roads for {roadCount} connections and straight lines for {directCount}. The exact route and stop order within a day are unknown. The line is for illustration only and does not determine mileage.</p>
        <p><strong>Unavailable.</strong> A reconciled all-year session count, energy and duration across both sources remain unknown. The archive has no session-level range added. Replay uses invoice event dates for locations and UTC session start dates for the telemetry counter.</p>
      </div>
    </details>
    <footer><span>2021 Supercharging Passport</span><span>Personal charging history</span></footer>
  </main>;
}

createRoot(document.getElementById('root')!).render(<App/>);
