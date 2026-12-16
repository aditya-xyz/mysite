import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import type {Map as GLMap} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import {fit,makeMap,updateStops,exportPassport} from './map';
import {nextBeat,replayEnd} from './replay';
import {
  stations, siteById, invoices, invoiceGroups, telemetry, audit, favorite, states, months, passportStats,
  matched, ambiguous, billedCents, chargedWh, elapsed, sum, money, number, duration, dayOf, isoDay, dateLabel,
  type Invoice
} from './model';

const paths = {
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
  return <aside className="station-detail" aria-label="Station details">
    <div className="station-head"><span className="eyebrow"><i className="red-dot"/> SUPERCHARGER</span><button className="icon" aria-label="Close station details" onClick={onClose}><Icon name="close"/></button></div>
    <h2>{site.name}</h2><p>{site.address}</p>
    <div className="station-totals"><span><strong>{rows.length}</strong>Invoice visits</span><span><strong>{money(sum(rows,row=>row.cents))}</strong>Invoiced</span><span><strong>{energy ? number(sum(rows,row=>row.kwh ?? 0))+' kWh':'—'}</strong>Billed · {energy}/{rows.length} visits</span></div>
    <div className="visit-list" tabIndex={0}>
      {[...rows].reverse().map(row=>{
        const session = row.match===null ? null : telemetry[row.match];
        return <div className="visit" key={invoices.indexOf(row)}>
          <strong>{dateLabel(row.date)}</strong><span>{row.kwh!==null ? row.kwh+' kWh billed' : row.minutes+' min billed'}{session && <small>~{duration(session.seconds)} telemetry · estimated link</small>}</span><span>{money(row.cents)}</span>
        </div>;
      })}
    </div>
  </aside>;
}

function PassportMap({visible,active,selected,onSelect}:{visible:Invoice[],active:Set<number>,selected:number|null,onSelect:(id:number|null)=>void}) {
  const node = useRef<HTMLDivElement>(null);
  const ref = useRef<GLMap>();
  const [ready,setReady]=useState(false);
  const [error,setError]=useState(false);
  const latest = useRef({visible,active,onSelect});
  latest.current = {visible,active,onSelect};
  useEffect(()=>{
    let map: GLMap;
    try {map=makeMap(node.current!);} catch {setError(true);return;}
    ref.current=map;
    const load = () => {
      fit(map);
      updateStops(map,latest.current.visible,latest.current.active);
      setReady(true);
      map.on('mousemove',event=>{
        const pins=map.queryRenderedFeatures(event.point,{layers:['pin']});
        map.getCanvas().style.cursor=pins.length ? 'pointer' : '';
      });
      map.on('click',event=>{
        const {x,y}=event.point;
        const pin=map.queryRenderedFeatures([[x-11,y-11],[x+11,y+11]],{layers:['pin']})
          .sort((a,b)=>map.project(siteById.get(a.properties.id)!.coordinates).dist(event.point)-map.project(siteById.get(b.properties.id)!.coordinates).dist(event.point))[0];
        if(pin) latest.current.onSelect(pin.properties.id);
      });
    };
    map.once('load',load);
    map.once('error',()=>setError(true));
    let width=0;
    const observer=new ResizeObserver(()=>{
      const nextWidth = node.current?.clientWidth || 0;
      if(!nextWidth || width===nextWidth) return;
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
    if(!ready || !map || active.size===0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    let frame = 0;
    let last = start - 34;
    function draw(now: number) {
      if (now - last >= 33) {
        last = now;
        const phase = Math.min((now - start) / 950, 1);
        map!.setPaintProperty('pulse','circle-radius',8 + 21 * phase);
        map!.setPaintProperty('pulse','circle-stroke-opacity',0.92 * (1 - phase));
      }
      if (now - start < 950) frame = requestAnimationFrame(draw);
      else map!.setPaintProperty('pulse','circle-stroke-opacity',0);
    }
    frame=requestAnimationFrame(draw);
    return ()=>{
      cancelAnimationFrame(frame);
      if(map.getLayer('pulse')) map.setPaintProperty('pulse','circle-stroke-opacity',0);
    };
  },[active,ready]);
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
  const [day,setDay]=useState(replayEnd);
  const [playing,setPlaying]=useState(false);
  const [selected,setSelected]=useState<number|null>(null);
  const [busy,setBusy]=useState(false);
  const [exportError,setExportError]=useState('');
  const [month,setMonth]=useState<number|null>(null);
  const full=day===replayEnd;
  const date=isoDay(day);
  const visible=useMemo(()=>invoices.filter(row=>row.date<=date),[date]);
  const latestBills=useMemo(()=>visible.filter(row=>row.date===date),[visible,date]);
  const active=useMemo(()=>new Set(full ? [] : latestBills.map(row=>row.station)),[latestBills,full]);
  const current=selected!==null && visible.some(row=>row.station===selected) ? selected : null;
  const csvProgress=telemetry.filter(row=>row.start.slice(0,10)<=date).length;
  const replaySites=[...active].map(id=>siteById.get(id)!);
  const stationChoices=useMemo(()=>stations.filter(site=>visible.some(row=>row.station===site.id)).sort((a,b)=>a.name.localeCompare(b.name)),[visible]);
  const peak=Math.max(...months.flatMap(row=>[row.invoices,row.sessions]));

  useEffect(()=>{
    if(!playing || full) return;
    const beat=nextBeat(day);
    const handle=window.setTimeout(()=>setDay(beat.next),beat.ms);
    return ()=>clearTimeout(handle);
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
      <div className="brand"><span className="brand-mark"><Icon name="bolt" size={16}/></span><span>SUPERCHARGING PASSPORT</span></div>
      <button className="secondary export" onClick={download} disabled={busy}><Icon name="download"/><span>{busy ? 'Exporting…':'Export PNG'}</span></button>
    </header>
    {exportError && <p className="export-error" role="status">{exportError}</p>}
    <section className="intro">
      <div><p className="eyebrow red">2021 CHARGING REVIEW</p><h1>Supercharging Passport</h1></div>
      <div className="intro-meta"><span className="red-dot"/><span>Jan 1 – Dec 31, 2021</span></div>
    </section>
    <section className="passport" id="passport" aria-label="Annual charging passport">
      <PassportMap visible={visible} active={active} selected={current} onSelect={setSelected}/>
      <div className="map-fade" aria-hidden="true"/>
      {!full && <div className="replay-map-caption" key={date}>
        <span className="replay-date"><i className="red-dot"/>{dateLabel(date)}</span>
        {!!replaySites.length && <span className="replay-location">{replaySites.length===1 ? replaySites[0].name : `${replaySites.length} Superchargers`}</span>}
      </div>}
      {passportStats.map((stat,index)=><div className={`stat stat-${index}`} key={stat.label}>
        <span className="stat-label">{stat.label}</span>
        <div className="stat-value">{stat.value}{stat.unit && <small>{stat.unit}</small>}</div>
        <span className="scope">{stat.scope}</span>
      </div>)}
      <div className="map-caption"><span><i className="red-dot"/> Invoice locations</span><span>Natural Earth · Supercharge.info</span></div>
      {current!==null && <StationDetails id={current} visible={visible} onClose={()=>setSelected(null)}/>}
    </section>
    <section className="replay" aria-labelledby="replay-title">
      <div className="replay-top">
        <div className="replay-actions">
          <button className="play" onClick={()=>{if(full) {setDay(0);setSelected(null);} setPlaying(!playing);}} aria-label={playing ? 'Pause replay':'Play replay'}><Icon name={playing ? 'pause':'play'}/></button>
          <button className="icon reset" title="Show full year" aria-label="Show full year" onClick={()=>{setPlaying(false);setDay(replayEnd);}}><Icon name="reset"/></button>
          <div><h2 id="replay-title">Charging replay</h2><p>{full ? 'Full year' : dateLabel(date)} <span aria-hidden="true">·</span> {visible.length} invoices <span aria-hidden="true">·</span> {csvProgress} CSV sessions</p></div>
        </div>
        <label className="station-picker"><span className="sr-only">Browse stations</span><select value={current ?? ''} onChange={event=>{setPlaying(false);setSelected(event.target.value ? Number(event.target.value) : null);}}>
          <option value="">Browse stations</option>
          {stationChoices.map(site=><option key={site.id} value={site.id}>{site.name}</option>)}
        </select></label>
      </div>
      <div className="timeline">
        <input aria-label="Replay day" aria-valuetext={dateLabel(date)} type="range" min="0" max={replayEnd} value={day}
          style={{'--progress':(day/replayEnd)*100+'%'} as React.CSSProperties} onChange={event=>{setPlaying(false);setDay(Number(event.target.value));}}/>
        <div className="timeline-labels" aria-hidden="true">{months.map(item=><span key={item.name}>{item.name}</span>)}</div>
      </div>
    </section>
    <section className="highlights" aria-labelledby="highlights-title">
      <h2 id="highlights-title">Year in numbers</h2>
      <div className="overview">
        <div><span className="overview-label">States visited</span><strong>{states.length}</strong><small>{states.join(' · ')}</small></div>
        <div><span className="overview-label">Total expenditure</span><strong>{money(billedCents)}</strong><small>Invoiced, including tax</small></div>
        <div><span className="overview-label">Time Supercharging</span><strong>{duration(elapsed)}</strong><small>CSV telemetry coverage</small></div>
        <button onClick={openFavorite} className="favorite"><span className="overview-label">Most visited Supercharger</span><strong>{favorite.name.split(' - ')[0]} <Icon name="arrow" size={19}/></strong><small>{invoiceGroups.get(favorite.id)!.length} invoice visits · {favorite.address.split(',')[0]}</small></button>
      </div>
    </section>
    <section className="months" aria-labelledby="months-title">
      <div className="section-head"><h2 id="months-title">Monthly charging</h2><div className="legend"><span><i className="red-dot"/> Invoices</span><span><i className="gray-dot"/> CSV sessions</span></div></div>
      <div className="chart" aria-label="Monthly counts. Select a month to see totals.">
        {months.map((row,index)=><button className="month" key={row.name} aria-pressed={index===month}
          aria-label={`${row.name}: ${row.invoices} invoices, ${row.sessions} CSV sessions`} onClick={()=>setMonth(index===month ? null : index)}>
          <span className="bars"><i className="invoice-bar" style={{height:row.invoices/peak*100+'%'}}/><i className="csv-bar" style={{height:row.sessions/peak*100+'%'}}/></span><span>{row.name}</span>
        </button>)}
      </div>
      {month!==null && <p className="month-detail" role="status"><strong>{months[month].name}</strong> · {months[month].invoices} invoices · {money(months[month].cents)} invoiced · {months[month].sessions} CSV sessions · {number(months[month].wh/1000,3)} kWh · {duration(months[month].seconds)}</p>}
      <details className="monthly-table"><summary>View monthly totals</summary><div className="table-wrap"><table><thead><tr><th>Month</th><th>Invoices</th><th>Invoiced</th><th>CSV sessions</th><th>CSV kWh</th><th>CSV time</th></tr></thead>
        <tbody>{months.map(row=><tr key={row.name}><th scope="row">{row.name}</th><td>{row.invoices}</td><td>{money(row.cents)}</td><td>{row.sessions}</td><td>{number(row.wh/1000,3)}</td><td>{duration(row.seconds)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">2021</th><td>{invoices.length}</td><td>{money(billedCents)}</td><td>{telemetry.length}</td><td>{number(chargedWh/1000,3)}</td><td>{duration(elapsed)}</td></tr></tfoot>
      </table></div></details>
    </section>
    <details className="method">
      <summary>Data coverage and reconciliation</summary>
      <div className="method-text">
        <p><strong>Verified in source.</strong> {audit.pdfCopies} PDFs across loose files and the nested ZIP reduced to {audit.distinctInvoices} invoice IDs across all years. The 2021 event dates identify {invoices.length} Supercharging invoices. {audit.premium} 2021 Premium Connectivity invoices are outside the charging totals. The {audit.csvYearRows} UTC-start CSV rows include {telemetry.length} Supercharger sessions. Only invoices identify stations or prices.</p>
        <p><strong>Estimated overlap.</strong> {matched} pairs are mutual one-to-one candidates using the UTC or station-local start or end date and an energy difference of at most 1 kWh, or a time difference of at most 2 minutes for time-billed invoices. {ambiguous} other invoices have candidates that are ambiguous. {invoices.length-matched-ambiguous} have no candidate under these rules. {telemetry.length-matched} CSV sessions remain unpaired. The archive has no shared event key.</p>
        <p><strong>Unavailable.</strong> A reconciled all-year session count, energy and duration across both sources remain unknown. The archive has no session-level range added. Replay uses invoice event dates for locations and UTC CSV start dates for the telemetry counter. Invoice visits on the same date appear together.</p>
      </div>
    </details>
    <footer><span>2021 Supercharging Passport</span><span>Personal charging history</span></footer>
  </main>;
}

createRoot(document.getElementById('root')!).render(<App/>);
