import maplibregl, {type Map as GLMap, type StyleSpecification, type GeoJSONSource} from 'maplibre-gl';
import type {FeatureCollection,Point} from 'geojson';
import {autopilotStat, legs, stations, favorite, invoices, passportStats, states, type Invoice} from './model';

const stopCities = [...new Set(stations.map(site=>site.name.split(',')[0]))];
// At overview zooms, keep labels on the coast and in Texas facing inward.
const east = ['left',[1.25,0],'bottom-left',[.9,-.9],'top-left',[.9,.9]];
const west = ['right',[-1.25,0],'top-right',[-.9,.9],'bottom-right',[-.9,-.9]];
const around = [...east,...west,'top',[0,1.35],'bottom',[0,-1.35]];
const assets = new URL(import.meta.env.BASE_URL, window.location.href);
export const style: StyleSpecification = {
  version:8,
  glyphs:new URL('glyphs/{fontstack}/{range}.pbf', assets).href.replaceAll('%7B','{').replaceAll('%7D','}'),
  sources:{
    land:{type:'geojson',data:new URL('land.geojson',assets).href},
    borders:{type:'geojson',data:new URL('borders.geojson',assets).href},
    cities:{type:'geojson',data:new URL('cities.geojson',assets).href},
    roads:{type:'geojson',data:new URL('roads.geojson',assets).href},
    history:{type:'geojson',data:{type:'FeatureCollection',features:[]}},
    journey:{type:'geojson',data:{type:'FeatureCollection',features:[]}},
    stops:{type:'geojson',data:{type:'FeatureCollection',features:[]}},
  },
  layers:[
    {id:'water',type:'background',paint:{'background-color':'#101316'}},
    {id:'land',type:'fill',source:'land',paint:{'fill-color':'#25272a'}},
    {id:'coast',type:'line',source:'land',paint:{'line-color':'#36383b','line-width':0.65}},
    {id:'roads',type:'line',source:'roads',paint:{'line-color':'#3a3b3e','line-opacity':['interpolate',['linear'],['zoom'],3,0.28,5,0.65,8,0.76],'line-width':['interpolate',['linear'],['zoom'],3,0.4,8,1.15]}},
    {id:'borders',type:'line',source:'borders',paint:{'line-color':'#65686e','line-opacity':0.65,'line-width':0.7,'line-dasharray':[3,2]}},
    {id:'cities',type:'symbol',source:'cities',minzoom:4,
      filter:['all',['!', ['in',['get','name'],['literal',stopCities]]],
        ['>=',['get','pop'],['step',['zoom'],480000,4.25,260000,5.4,115000,6.4,85000]]],
      layout:{'text-field':['get','name'],'text-font':['Open Sans Regular'],'text-size':['interpolate',['linear'],['zoom'],3,10,7,14],'text-padding':8,'symbol-sort-key':['-',0,['get','pop']]},
      paint:{'text-color':'#9a9da4','text-halo-color':'#1c1d20','text-halo-width':1.35}},
    {id:'trail',type:'line',source:'history',filter:['==','$type','LineString'],
      layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#2097ff','line-width':['case',['get','full'],2.5,3],
        'line-opacity':['case',['get','full'],.9,.42]}},
    {id:'drive-glow',type:'line',source:'journey',filter:['has','current'],
      paint:{'line-color':'#007aff','line-width':12,'line-blur':9}},
    {id:'drive',type:'line',source:'journey',filter:['has','current'],
      layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#28acff','line-width':4}},
    {id:'glow',type:'circle',source:'stops',paint:{'circle-color':'#ff303f','circle-radius':['case',['get','active'],14,10],'circle-blur':1,'circle-opacity':['*',.48,['coalesce',['feature-state','reveal'],1]]}},
    {id:'rings',type:'circle',source:'stops',filter:['any',['get','selected'],['==',['get','id'],favorite.id]],paint:{'circle-radius':11,'circle-color':'transparent','circle-stroke-color':'#ff4251','circle-stroke-width':1,'circle-stroke-opacity':['*',.9,['coalesce',['feature-state','reveal'],1]]}},
    {id:'pulse',type:'circle',source:'stops',filter:['get','replay'],paint:{'circle-radius':['interpolate',['linear'],['coalesce',['feature-state','phase'],1],0,6,0.5,21,1,27],'circle-color':'transparent','circle-stroke-color':'#ff777d','circle-stroke-width':1.6,'circle-stroke-opacity':['interpolate',['linear'],['coalesce',['feature-state','phase'],1],0,0,.1,0.95,1,0]}},
    {id:'pin',type:'circle',source:'stops',paint:{
      'circle-radius':['case',['get','active'],['*',7,['coalesce',['feature-state','scale'],1]],['interpolate',['linear'],['get','count'],1,4,5,5.5,20,7]],
      'circle-opacity':['coalesce',['feature-state','reveal'],1],
      'circle-stroke-opacity':['coalesce',['feature-state','reveal'],1],
      'circle-color':['case',['get','active'],'#ffdfdd','#ff3344'],'circle-stroke-color':'#ff7a77','circle-stroke-width':0.7}},
    {id:'stop-name',type:'symbol',source:'stops',
      layout:{
        'text-field':['step',['zoom'],['get','city'],9,['get','name']],
        'text-font':['Open Sans Regular'],'text-size':['interpolate',['linear'],['zoom'],3,10,6,12,9,14],
        'text-variable-anchor-offset':['step',['zoom'],
          ['case',['!', ['get','compact']],['literal',around],['<',['get','lng'],-117],['literal',east],['>',['get','lng'],-105],['literal',west],['literal',around]],
          4,['literal',around]],
        'text-padding':2,'text-max-width':12,
        'symbol-sort-key':['case',['get','selected'],-1000,['get','active'],-500,['-',0,['get','count']]]
      },
      paint:{'text-color':['case',['get','active'],'#ffffff','#d5d7dc'],
        'text-halo-color':'#15171b','text-halo-width':1.7,
        'text-opacity':['coalesce',['feature-state','reveal'],1]}},
    // Reserve space around every circle before MapLibre places the labels.
    {id:'pin-space',type:'symbol',source:'stops',
      layout:{'icon-image':'pin-space','icon-allow-overlap':true,'icon-padding':1}},
    {id:'traveler',type:'circle',source:'journey',filter:['==','$type','Point'],
      paint:{'circle-radius':5,'circle-color':'#138aff','circle-stroke-width':2,'circle-stroke-color':'white'}},
  ]
};

export function makeMap(container: HTMLElement, exportMode = false) {
  const map = new maplibregl.Map({container, style, attributionControl:false, renderWorldCopies:false,
    minZoom:2.5,maxZoom:12, dragRotate:false,pitchWithRotate:false, scrollZoom:false, interactive:!exportMode, cooperativeGestures:!exportMode,
    preserveDrawingBuffer:exportMode, pixelRatio:exportMode ? 2 : undefined, touchPitch:false,
    center:[-108,40], zoom:3.5});
  map.on('styleimagemissing',({id})=>{
    if(id==='pin-space') map.addImage(id,{width:14,height:14,data:new Uint8Array(14*14*4)});
  });
  return map;
}

export function fit(map: GLMap) {
  const bounds = new maplibregl.LngLatBounds();
  for (const site of stations) bounds.extend(site.coordinates);
  const width = map.getContainer().clientWidth;
  const horizontal = width < 560 ? 21 : width >= 920 ? width * .24 : 72;
  const vertical = width >= 920 ? 44 : 24;
  map.fitBounds(bounds,{padding:{left:horizontal,right:horizontal,top:vertical,bottom:vertical},duration:0,maxZoom:6});
}

function setTrail(map:GLMap, count:number) {
  const coordinates = legs.slice(0,count).flatMap(leg=>leg.path);
  const trail = map.getSource('history') as GeoJSONSource;
  trail.setData(coordinates.length>1
    ? {type:'Feature',properties:{full:count===legs.length},geometry:{type:'LineString',coordinates}}
    : {type:'FeatureCollection',features:[]});
}

// Replay the cached paths at a constant speed within each invoice day.
export function showJourney(map: GLMap, visible:Invoice[], active:Set<number>, duration:number, full:boolean, onProgress:(progress:number)=>void) {
  const source = map.getSource('journey') as GeoJSONSource;
  if (!visible.length || full) {
    setTrail(map,full ? legs.length : 0);
    source.setData({type:'FeatureCollection',features:[]});
    onProgress(1);
    fit(map);
    return;
  }
  const lastDate = visible[visible.length-1].date;
  const first = visible.findIndex(row=>row.date===lastDate);
  const today = legs.slice(first,visible.length);
  const points = today.flatMap(leg=>leg.path);
  const distances = today.flatMap(leg=>leg.distances);
  const origin = distances[0], length = distances[distances.length-1]-origin;
  const visited = new Set(visible.slice(0,first).map(row=>row.station));
  const arrivals = new Map<number,number>();
  today.forEach((leg,i)=>{
    const id = visible[first+i].station;
    if (!arrivals.has(id)) arrivals.set(id,length ? .78*(leg.distances[leg.distances.length-1]-origin)/length : 0);
  });
  const bounds = new maplibregl.LngLatBounds();
  points.forEach(([x,y])=>bounds.extend([x,y]));
  const wide = map.getContainer().clientWidth >= 920;
  const side = wide ? map.getContainer().clientWidth * .26 : 36;
  map.fitBounds(bounds,{linear:true,duration:Math.min(duration*.58,500),maxZoom:7,
    padding:{top:58,bottom:58,left:side,right:wide ? side : 75}});

  setTrail(map,first);
  let start = performance.now(), elapsed = 0;
  let frame = 0, previous = -1;
  function draw(now:number) {
    elapsed = Math.max(0,now-start);
    const t = duration ? Math.min(1,elapsed/duration) : 1;
    const progress = Math.min(1,t/.78);
    const distance = progress===1 ? distances[distances.length-1] : origin + length*progress;
    onProgress(progress);
    let index = 0;
    while(index+1<points.length && distances[index+1]<=distance) index++;
    const path = points.slice(0,index+1);
    const features:FeatureCollection['features'] = [];
    if(index < points.length-1) {
      const [x,y]=points[index], [u,v]=points[index+1];
      const fraction = (distance-distances[index])/(distances[index+1]-distances[index]);
      const head:[number,number]=[x+(u-x)*fraction,y+(v-y)*fraction];
      path.push(head);
      features.push({type:'Feature',properties:{},geometry:{type:'Point',coordinates:head}});
    }
    if(path.length>1) features.push({type:'Feature',properties:{current:true},geometry:{type:'LineString',coordinates:path}});
    if(progress!==previous) source.setData({type:'FeatureCollection',features});
    previous=progress;
    for(const id of active) {
      const arrival = arrivals.get(id) ?? 0;
      const phase = Math.min(1,Math.max(0,(t-arrival+.07)/.29));
      const scale = phase < .4 ? .25 + .99 * (1 - (1-phase/.4)**3) : 1 + .24 * ((1-phase)/.6)**2;
      const reveal = visited.has(id) ? 1 : Math.min(1,phase*5);
      map.setFeatureState({source:'stops',id},{scale,phase,reveal});
    }
    if(t < 1) frame=requestAnimationFrame(draw);
  }
  draw(start);
  return {
    setPlaying(playing:boolean) {
      cancelAnimationFrame(frame);
      if (playing && elapsed<duration) {
        start = performance.now()-elapsed;
        frame=requestAnimationFrame(draw);
      }
    },
    dispose() {
      cancelAnimationFrame(frame);
      if(map.getSource('stops')) for(const id of active) map.removeFeatureState({source:'stops',id});
    }
  };
}

export function updateStops(map: GLMap, visible: Invoice[], active: Set<number>, selected?: number | null) {
  const visits = new Map<number,number>();
  for (const row of visible) visits.set(row.station,(visits.get(row.station) || 0) + 1);
  const compact = map.getContainer().clientWidth < 560;
  const data: FeatureCollection<Point> = {
    type:'FeatureCollection',
    features:stations.filter(s => visits.has(s.id)).map(s=>({
      type:'Feature',id:s.id,properties:{id:s.id,lng:s.coordinates[0],compact,city:s.name.split(',')[0],name:s.name,count:visits.get(s.id),selected:s.id===selected,active:active.has(s.id)||s.id===selected,replay:active.has(s.id)},
      geometry:{type:'Point',coordinates:s.coordinates}
    }))
  };
  (map.getSource('stops') as GeoJSONSource | undefined)?.setData(data);
}

export async function exportPassport() {
  const container = document.createElement('div');
  Object.assign(container.style,{width:'1000px',height:'510px',position:'fixed',left:'-12000px',top:'0'});
  document.body.append(container);
  let map: GLMap | undefined;
  try {
    map = makeMap(container,true);
    const rendered = new Promise<void>((resolve,reject) => {
      const timer = window.setTimeout(() => reject(new Error('Map export timed out.')),12000);
      map!.once('error',event => {clearTimeout(timer); reject(event.error);});
      map!.once('load', () => {
        fit(map!);
        setTrail(map!,legs.length);
        updateStops(map!,invoices,new Set());
        map!.once('idle', () => {clearTimeout(timer);resolve();});
      });
    });
    await Promise.all([rendered,document.fonts.load('400 14px Asap')]);
    const canvas = document.createElement('canvas');
    canvas.width = 2000;
    canvas.height = 1620;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(2,2);
    ctx.fillStyle='#0f1011';
    ctx.fillRect(0,0,1000,810);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(22,22,956,766,23);
    ctx.clip();
    ctx.drawImage(map.getCanvas(),0,160,1000,510);
    const gradient=ctx.createLinearGradient(0,155,0,700);
    gradient.addColorStop(0,'#0f1011');
    gradient.addColorStop(0.15,'#0f101100');
    gradient.addColorStop(0.79,'#0f101100');
    gradient.addColorStop(1,'#0f1011');
    ctx.fillStyle=gradient;
    ctx.fillRect(0,155,1000,545);
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(22,22,956,766,23);
    ctx.strokeStyle='#3c3d40';
    ctx.stroke();
    const write = (value:string,x:number,y:number,font:string,color:string) => {
      ctx.fillStyle=color;ctx.font=font;ctx.fillText(value,x,y);
    };
    write('2021  /  SUPERCHARGING PASSPORT',58,61,'600 16px Asap, system-ui','#ff626b');
    [...passportStats,autopilotStat].forEach((stat,index) => {
      const x = [58,566,58,363,665][index];
      const y = index < 2 ? 100 : 661;
      write(stat.label,x,y,'500 18px Asap, system-ui','#a7a7ae');
      write(stat.value,x,y+54,'650 57px Asap, system-ui','#f9f9f9');
      const width = ctx.measureText(stat.value).width;
      if(stat.unit) write(stat.unit,x+width+11,y+53,'500 23px Asap, system-ui','#f9f9f9');
      write(stat.scope,x,y+77,'400 14px Asap, system-ui','#999aa0');
    });
    write(states.join('  ·  '),58,764,'500 13px Asap, system-ui','#a7a7ae');
    ctx.fillStyle='#2097ff';
    ctx.fillRect(465,758,19,3);
    write('Estimated route',492,764,'500 13px Asap, system-ui','#a7a7ae');
    write('Natural Earth  ·  Supercharge.info',690,764,'400 12px Asap, system-ui','#a7a7ae');
    return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob ? resolve(blob) : reject(new Error('PNG creation failed.')),'image/png'));
  } finally {
    map?.remove();
    container.remove();
  }
}
