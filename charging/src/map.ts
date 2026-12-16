import maplibregl, {type Map as GLMap, type StyleSpecification, type GeoJSONSource} from 'maplibre-gl';
import type {FeatureCollection,Point} from 'geojson';
import {stations, favorite, invoices, passportStats, states, type Invoice} from './model';

const assets = new URL(import.meta.env.BASE_URL, window.location.href);
export const style: StyleSpecification = {
  version:8,
  glyphs:new URL('glyphs/{fontstack}/{range}.pbf', assets).href.replaceAll('%7B','{').replaceAll('%7D','}'),
  sources:{
    land:{type:'geojson',data:new URL('land.geojson',assets).href},
    borders:{type:'geojson',data:new URL('borders.geojson',assets).href},
    cities:{type:'geojson',data:new URL('cities.geojson',assets).href},
    roads:{type:'geojson',data:new URL('roads.geojson',assets).href},
    stops:{type:'geojson',data:{type:'FeatureCollection',features:[]}},
  },
  layers:[
    {id:'water',type:'background',paint:{'background-color':'#121518'}},
    {id:'land',type:'fill',source:'land',paint:{'fill-color':'#212326'}},
    {id:'coast',type:'line',source:'land',paint:{'line-color':'#36383b','line-width':0.65}},
    {id:'roads',type:'line',source:'roads',paint:{'line-color':'#3a3b3e','line-opacity':['interpolate',['linear'],['zoom'],3,0.07,5,0.38,8,0.76],'line-width':['interpolate',['linear'],['zoom'],3,0.4,8,1.15]}},
    {id:'borders',type:'line',source:'borders',paint:{'line-color':'#515154','line-opacity':0.65,'line-width':0.7,'line-dasharray':[3,2]}},
    {id:'cities',type:'symbol',source:'cities',
      filter:['>=',['get','pop'],['step',['zoom'],480000,4.25,260000,5.4,115000,6.4,85000]],
      layout:{'text-field':['get','name'],'text-font':['Open Sans Regular'],'text-size':['interpolate',['linear'],['zoom'],3,10,7,13],'text-padding':8,'symbol-sort-key':['-',0,['get','pop']]},
      paint:{'text-color':'#85868c','text-halo-color':'#1c1d20','text-halo-width':1.35}},
    {id:'glow',type:'circle',source:'stops',paint:{'circle-color':'#ff303f','circle-radius':['case',['get','active'],14,10],'circle-blur':1,'circle-opacity':0.48}},
    {id:'rings',type:'circle',source:'stops',filter:['any',['get','active'],['==',['get','id'],favorite.id]],paint:{'circle-radius':11,'circle-color':'transparent','circle-stroke-color':'#ff4251','circle-stroke-width':1,'circle-stroke-opacity':0.9}},
    {id:'pulse',type:'circle',source:'stops',filter:['get','replay'],paint:{'circle-radius':8,'circle-color':'transparent','circle-stroke-color':'#ff777d','circle-stroke-width':1.6,'circle-stroke-opacity':0}},
    {id:'pin',type:'circle',source:'stops',paint:{
      'circle-radius':['case',['get','active'],6,['interpolate',['linear'],['get','count'],1,3.4,5,5,20,6.5]],
      'circle-color':['case',['get','active'],'#ffc0bd','#ff3c49'],'circle-stroke-color':'#ff7a77','circle-stroke-width':0.7}},
  ]
};

export function makeMap(container: HTMLElement, exportMode = false) {
  return new maplibregl.Map({container, style, attributionControl:false, renderWorldCopies:false,
    minZoom:2.5,maxZoom:12, dragRotate:false,pitchWithRotate:false, scrollZoom:false, interactive:!exportMode, cooperativeGestures:!exportMode,
    preserveDrawingBuffer:exportMode, pixelRatio:exportMode ? 2 : undefined, touchPitch:false,
    center:[-108,40], zoom:3.5});
}

export function fit(map: GLMap) {
  const bounds = new maplibregl.LngLatBounds();
  for (const site of stations) bounds.extend(site.coordinates);
  const horizontal = map.getContainer().clientWidth < 560 ? 22 : 80;
  map.fitBounds(bounds,{padding:{left:horizontal,right:horizontal,top:24,bottom:24},duration:0,maxZoom:6});
}

export function updateStops(map: GLMap, visible: Invoice[], active: Set<number>, selected?: number | null) {
  const visits = new Map<number,number>();
  for (const row of visible) visits.set(row.station,(visits.get(row.station) || 0) + 1);
  const data: FeatureCollection<Point> = {
    type:'FeatureCollection',
    features:stations.filter(s => visits.has(s.id)).map(s=>({
      type:'Feature',id:s.id,properties:{id:s.id,count:visits.get(s.id),active:active.has(s.id)||s.id===selected,replay:active.has(s.id)},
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
        updateStops(map!,invoices,new Set());
        map!.once('idle', () => {clearTimeout(timer);resolve();});
      });
    });
    await rendered;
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
    write('2021  /  SUPERCHARGING PASSPORT',58,61,'600 16px system-ui','#ff626b');
    passportStats.forEach((stat,index) => {
      const x = index % 2 === 0 ? 58 : 566;
      const y = index < 2 ? 100 : 661;
      write(stat.label,x,y,'500 18px system-ui','#a7a7ae');
      write(stat.value,x,y+54,'650 57px system-ui','#f9f9f9');
      const width = ctx.measureText(stat.value).width;
      if(stat.unit) write(stat.unit,x+width+11,y+53,'500 23px system-ui','#f9f9f9');
      write(stat.scope,x,y+77,'400 14px system-ui','#999aa0');
    });
    write(states.join('  ·  '),58,764,'500 13px system-ui','#a7a7ae');
    write('Natural Earth  ·  Supercharge.info',690,764,'400 12px system-ui','#a7a7ae');
    return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob ? resolve(blob) : reject(new Error('PNG creation failed.')),'image/png'));
  } finally {
    map?.remove();
    container.remove();
  }
}
