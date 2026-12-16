import {dayOf, invoices, telemetry} from './model';

export const replayEnd = 364;
const activity = Array.from({length: replayEnd + 1}, () => ({invoices: 0, sessions: 0, newSites: 0}));
const visited = new Set<number>();
for (const invoice of invoices) {
  const date = activity[dayOf(invoice.date)];
  date.invoices += 1;
  if (!visited.has(invoice.station)) date.newSites += 1;
  visited.add(invoice.station);
}
for (const session of telemetry) activity[dayOf(session.start.slice(0, 10))].sessions += 1;
const activityDays = activity.flatMap((day, index) => day.invoices || day.sessions ? [index] : []);

export function nextBeat(day: number) {
  const event = activity[day];
  const busy = event.invoices || event.sessions;
  const nextEvent = activityDays.find(candidate => candidate > day) ?? replayEnd;
  return {
    next: Math.min(day + 7, nextEvent),
    ms: busy ? Math.min(1450, 440 + event.invoices * 120 + event.sessions * 45 + event.newSites * 75) : 140
  };
}
