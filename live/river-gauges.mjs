import { SaxesParser } from 'saxes';
import { isoTime, point } from './source.mjs';

const wmisUrl = 'https://data.water.vic.gov.au/WMIS/cgi/webservice.exe';
const waterDataUrl = 'https://www.bom.gov.au/waterdata/services';
const waterDataNamespace = 'http://bom.gov.au/waterdata/services';
const waterMl = 'http://www.opengis.net/waterml/2.0';
const waterDataStation = { id: '229200B', name: 'Yarra River at Warrandyte', catchment: 'Yarra', coordinates: [145.212438, -37.739585] };
const yarraTraces = [
  { property: 'Rainfall', procedure: 'Pat2_C_B_1_DailyTot09', label: 'Daily rainfall total', unit: 'mm' },
  { property: 'Water Course Level', procedure: 'Pat3_P_C_1', label: 'River height', unit: 'm' },
  { property: 'Water Course Discharge', procedure: 'Pat4_C_B_1_DailyMean09_PR01', label: 'Daily mean river flow', unit: 'ML/day' },
];
const westernStations = {
  230200: { name: 'Maribyrnong River at Keilor', catchment: 'Maribyrnong', coordinates: [144.8364761, -37.72770609] },
  231200: { name: 'Werribee River at Bacchus Marsh', catchment: 'Werribee', coordinates: [144.4282675, -37.68101727] },
  231205: { name: 'Werribee River at Melton Reservoir tail gauge', catchment: 'Werribee', coordinates: [144.5725944, -37.74622874] },
  231211: { name: 'Lerderderg River upstream of Goodman Creek', catchment: 'Werribee', coordinates: [144.4272042, -37.6307213] },
};
const traces = [
  { varfrom: '10.00', varto: '10.00', label: 'Rain gauge reading', unit: 'mm' },
  { varfrom: '100.00', varto: '100.00', label: 'River height', unit: 'm' },
  { varfrom: '100.00', varto: '140.00', label: 'River flow', unit: 'm³/s' },
];

function wmisTime(value) {
  const parts = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value);
  if (!parts) return null;
  const [, year, month, day, hour, minute, second] = parts;
  return isoTime(`${year}-${month}-${day}T${hour}:${minute}:${second}+10:00`);
}

function stationFeature(id, station, readings) {
  if (!readings.length) return [];
  const atlasObserved = readings.map(reading => reading.observedAt).sort().at(-1);
  return [point(id, ...station.coordinates, { name: station.name, catchment: station.catchment, readings, atlasObserved })];
}

export function loadWesternGauges(sources, interval, now) {
  return sources.shared(wmisUrl, interval, async () => {
    const query = { function: 'get_latest_ts_values', version: 2, params: { site_list: Object.keys(westernStations).join(','),
      datasource: 'publish', trace_list: traces.map(({ varfrom, varto }) => ({ varfrom, varto })) } };
    const data = await (await sources.request(`${wmisUrl}?${encodeURIComponent(JSON.stringify(query))}`)).json();
    if (data?.error_num != null && Number(data.error_num) !== 0) {
      throw new Error(/rate limit|too many requests/i.test(data.error_msg) ? 'rate-limited' : 'unavailable');
    }
    if (!data?.return || typeof data.return !== 'object' || Array.isArray(data.return)) throw new Error('Malformed WMIS response');
    const time = now();
    let malformed = false;
    const features = Object.entries(westernStations).flatMap(([id, station]) => {
      const series = data.return[id];
      if (series === undefined) return [];
      if (!Array.isArray(series)) {
        malformed = true;
        return [];
      }
      const readings = traces.flatMap(({ varfrom, varto, label, unit }) => {
        const values = series.find(trace => Number(trace?.varfrom) === Number(varfrom) && Number(trace?.varto) === Number(varto))?.values;
        let latest;
        for (const sample of Array.isArray(values) ? values : []) {
          const raw = sample?.v;
          if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) continue;
          const value = Number(raw);
          const quality = Number(sample.q);
          const observedAt = wmisTime(sample.time);
          if (!Number.isFinite(value) || quality >= 180 || !observedAt || Date.parse(observedAt) > time ||
              (latest && latest.observedAt >= observedAt)) continue;
          latest = { label, value, unit, observedAt, provisional: quality === 3 };
        }
        return latest ? [latest] : [];
      });
      return stationFeature(id, station, readings);
    });
    if (malformed && !features.length) throw new Error('Malformed WMIS station series');
    return { features, publishedAt: null };
  });
}

function latestWaterMlReading(xml, trace, time) {
  let measurement;
  let field;
  let buffer;
  let latest;
  let observationResponse = false;
  const parser = new SaxesParser({ xmlns: true });
  parser.on('opentag', tag => {
    if (tag.uri === 'http://www.opengis.net/sos/2.0' && tag.local === 'GetObservationResponse') observationResponse = true;
    if (tag.uri !== waterMl) return;
    if (tag.local === 'MeasurementTVP') measurement = {};
    if (measurement && (tag.local === 'time' || tag.local === 'value')) {
      const nil = Object.values(tag.attributes).some(attribute => attribute.uri === 'http://www.w3.org/2001/XMLSchema-instance' &&
        attribute.local === 'nil' && ['true', '1'].includes(attribute.value));
      field = nil ? null : tag.local;
      buffer = '';
    }
  });
  parser.on('text', value => { if (field) buffer += value; });
  parser.on('closetag', tag => {
    if (tag.uri !== waterMl) return;
    if (field === tag.local) {
      measurement[field] = buffer.trim();
      field = null;
    }
    if (tag.local !== 'MeasurementTVP') return;
    const observedAt = isoTime(measurement?.time);
    const value = measurement?.value ? Number(measurement.value) : NaN;
    if (observedAt && Date.parse(observedAt) <= time && Number.isFinite(value) && (!latest || latest.observedAt < observedAt)) {
      latest = { label: trace.label, value, unit: trace.unit, observedAt };
    }
    measurement = null;
  });
  parser.write(xml).close();
  if (!observationResponse) throw new Error('Malformed Water Data Online response');
  return latest;
}

export async function loadYarraGauges(sources, interval, now) {
  const reports = await Promise.all(yarraTraces.map(trace => sources.shared(`${waterDataUrl}#${trace.procedure}`, interval, async () => {
    const time = now();
    const temporalFilter = `om:phenomenonTime,${isoTime(time - 14 * 86_400_000)}/${isoTime(time)}`;
    const query = new URLSearchParams({ service: 'SOS', version: '2.0.0', request: 'GetObservation',
      featureOfInterest: `${waterDataNamespace}/stations/${waterDataStation.id}`,
      observedProperty: `${waterDataNamespace}/parameters/${trace.property}`,
      procedure: `${waterDataNamespace}/tstypes/${trace.procedure}`, temporalFilter });
    const response = await sources.request(`${waterDataUrl}?${query}`, { timeout: 20_000 });
    return latestWaterMlReading(await response.text(), trace, time);
  })));
  const readings = reports.flatMap(({ data, error }) => data ? [{ ...data, ...(error ? { status: 'stale' } : {}) }] : []);
  const failed = reports.filter(report => report.error);
  const error = failed.length === reports.length || !readings.length ? failed[0]?.error ?? null : null;
  const fetchedAt = reports.map(report => report.fetchedAt).filter(Boolean).sort().at(-1) ?? null;
  return { error, fetchedAt, data: { features: stationFeature(waterDataStation.id, waterDataStation, readings), publishedAt: null } };
}
