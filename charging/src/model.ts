import driving from './driving.json';
import journeys from './journeys.json';
import archive from './data.json';

export type Station = Omit<(typeof archive.stations)[number], 'coordinates'> & { coordinates: [number, number] };
export type Invoice = (typeof archive.invoices)[number];
export const { invoices, telemetry, audit } = archive;
export const stations = archive.stations as Station[];
export const siteById = new Map(stations.map(site => [site.id, site]));
export const invoiceGroups = new Map(stations.map(site => [site.id, invoices.filter(item => item.station === site.id)]));
export const favorite = [...stations].sort((a, b) => invoiceGroups.get(b.id)!.length - invoiceGroups.get(a.id)!.length)[0];
export const states = [...new Set(stations.map(site => site.state))].sort();
export const sum = <T,>(rows: T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);
export const billedCents = sum(invoices, row => row.cents);
export const chargedWh = sum(telemetry, row => row.wh);
export const elapsed = sum(telemetry, row => row.seconds);
export const matched = invoices.filter(row => row.match !== null).length;
export const ambiguous = invoices.filter(row => row.match === null && row.candidateCount > 0).length;
export const money = (cents: number) => (cents / 100).toLocaleString('en-US', {style:'currency', currency:'USD'});
export const number = (value: number, maximumFractionDigits = 0) => value.toLocaleString('en-US', {maximumFractionDigits});
export const duration = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};
export const dateLabel = (date: string) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', {month:'short',day:'numeric',timeZone:'UTC'});
const yearStart = Date.UTC(2021,0,1);
export const dayOf = (date: string) => Math.round((Date.parse(date + 'T00:00:00Z') - yearStart) / 86400000);
export const isoDay = (day: number) => new Date(yearStart + day * 86400000).toISOString().slice(0,10);
export const months = Array.from({length:12}, (_, index) => {
  const key = '2021-' + String(index+1).padStart(2,'0');
  const bills = invoices.filter(row => row.date.startsWith(key));
  const sessions = telemetry.filter(row => row.start.startsWith(key));
  return {
    name: new Date(Date.UTC(2021,index,1)).toLocaleDateString('en-US',{month:'short',timeZone:'UTC'}),
    invoices:bills.length, sessions:sessions.length, cents:sum(bills,row=>row.cents),
    wh:sum(sessions,row=>row.wh), seconds:sum(sessions,row=>row.seconds)
  };
});
export const legs = journeys.legs;
export const roadCount = legs.filter(leg=>leg.road).length;
export const directCount = legs.filter(leg=>!leg.road && leg.miles>0).length;
export {driving};
export const estimatedMiles = driving.cumulative[364];
export const autopilotShare = number(100*driving.autopilot/driving.tripMiles,1)+'%';
export const tripPeriod = dateLabel(driving.first)+' – '+dateLabel(driving.last);
export const autopilotStat = {
  label:'Autopilot Miles', value:number(driving.autopilot), unit:'',
  scope:tripPeriod+' · '+autopilotShare+' of recorded miles'
};
export const passportStats = [
  {label:'Unique Superchargers', value:String(stations.length), unit:'', scope:'Invoice locations'},
  {label:'Supercharger Sessions', value:String(telemetry.length), unit:'', scope:'Recorded in telemetry'},
  {label:'Total Charged', value:(chargedWh / 1e6).toFixed(2), unit:'MWh', scope:'Recorded in telemetry'},
  {label:'Miles Driven', value:number(estimatedMiles), unit:'', scope:'Est. from odometer & trips'},
];
