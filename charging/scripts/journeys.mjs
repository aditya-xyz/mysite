// Build approximate, undirected connections from the local cartographic linework.
// This is a visualization, not a routing engine or a reconstruction of GPS tracks.
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const data = readFileSync('src/data.json');
const roads = readFileSync('public/roads.geojson');
const output = 'src/journeys.json';
const hash = createHash('sha256').update(data).update(roads).update(readFileSync(new URL(import.meta.url))).digest('hex');
try {
  if (JSON.parse(readFileSync(output)).hash === hash) process.exit(0);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const {stations, invoices} = JSON.parse(data);
const sites = new Map(stations.map(s=>[s.id,s.coordinates]));
const rad = Math.PI/180;
function miles([x,y],[u,v]) {
  const h = Math.sin((v-y)*rad/2)**2 + Math.cos(y*rad)*Math.cos(v*rad)*Math.sin((u-x)*rad/2)**2;
  return 7917.6 * Math.asin(Math.sqrt(h));
}

const nodes = new Map();
function node(point) {
  const key = point.join(',');
  if (!nodes.has(key)) nodes.set(key,{point, edges:new Map()});
  return nodes.get(key);
}
function connect(a,b) {
  const cost = miles(a.point,b.point);
  a.edges.set(b,cost);
  b.edges.set(a,cost);
}
for (const {geometry} of JSON.parse(roads).features) {
  const lines = geometry.type==='LineString' ? [geometry.coordinates] : geometry.coordinates;
  for (const line of lines) {
    for (let i=1;i<line.length;i++) connect(node(line[i-1]),node(line[i]));
  }
}

// Split the closest segment at the perpendicular projection. Exclude attached
// station driveways from subsequent searches.
function snap([x,y],limit,exclude) {
  const cos = Math.cos(y*rad);
  let best;
  for (const a of nodes.values()) {
    const [u,v] = a.point;
    if (Math.abs(y-v)>1 || Math.abs(x-u)>1.5 || a===exclude) continue;
    for (const b of a.edges.keys()) {
      if (b===exclude || a===b) continue;
      const dx=b.point[0]-u, dy=b.point[1]-v;
      const t=Math.min(1,Math.max(0,((x-u)*dx*cos*cos+(y-v)*dy)/((dx*cos)**2+dy**2)));
      const point = t===0 ? a.point : t===1 ? b.point : [u+t*dx,v+t*dy];
      const d=miles([x,y],point);
      if (d<limit) {best={a,b,point};limit=d;}
    }
  }
  if (!best) return;
  const {a,b,point}=best;
  const n=node(point);
  if (n!==a && n!==b) {
    a.edges.delete(b);
    b.edges.delete(a);
    connect(a,n);
    connect(n,b);
  }
  return n;
}

// Simplification leaves gaps at junctions. Only bridge short endpoint gaps.
for (const n of [...nodes.values()].filter(n=>n.edges.size===1)) {
  const nearest=snap(n.point,3,n);
  if (nearest && !n.edges.has(nearest)) connect(n,nearest);
}
const anchors = new Map(stations.map(s=>[s.id,snap(s.coordinates,12)]));

function route(from,to) {
  const a=sites.get(from), b=sites.get(to);
  const direct=miles(a,b);
  const start=anchors.get(from), end=anchors.get(to);
  if (start && end && start!==end) {
    const cost=new Map([[start,0]]), prev=new Map(), queue=new Set([start]);
    while (queue.size) {
      let n;
      for (const next of queue) if (!n || cost.get(next)<cost.get(n)) n=next;
      queue.delete(n);
      if (cost.get(n)>direct*1.65) break;
      if (n===end) {
        const distance=miles(a,start.point)+cost.get(end)+miles(end.point,b);
        if (distance>direct*1.65) break;
        const path=[b];
        for (let p=end;p;p=prev.get(p)) path.push(p.point);
        return {path:path.concat([a]).reverse(),miles:distance,road:true};
      }
      for (const [neighbor,length] of n.edges) {
        const d=cost.get(n)+length;
        if (d >= (cost.get(neighbor) ?? Infinity)) continue;
        cost.set(neighbor,d);
        prev.set(neighbor,n);
        queue.add(neighbor);
      }
    }
  }
  return {path:[a,b],miles:direct,road:false};
}

const legs=invoices.map(({station},i)=>route(invoices[i-1]?.station ?? station,station));
let total=0;
for (const leg of legs) {
  leg.distances = leg.path.map((point,i)=>{
    if (i) total+=miles(leg.path[i-1],point);
    return total;
  });
}
const moving=legs.filter(l=>l.miles>0);
console.log(moving.length,'connections,',moving.filter(l=>l.road).length,'road estimates,',Math.round(total),'estimated miles');
writeFileSync(output,JSON.stringify({hash,legs}));
