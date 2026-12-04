import { isoTime, point } from './source.mjs';

const epaUrl = 'https://gateway.api.epa.vic.gov.au/environmentMonitoring/v1/sites/parameters?environmentalSegment=air';

function readingUnit(value) {
  if (typeof value !== 'string') return null;
  const unit = value.trim().replaceAll('&micro;', 'µ').replaceAll('&sup3;', '³');
  return /^([uµμ]g)\/m[3³]$/.test(unit) ? 'µg/m³' : unit || null;
}

function hourlyReadings(parameters, time) {
  const byPollutant = new Map();
  for (const parameter of Array.isArray(parameters) ? parameters : []) {
    const pollutant = parameter?.name;
    if (typeof pollutant !== 'string' || !Array.isArray(parameter.timeSeriesReadings)) continue;
    const hourly = parameter.timeSeriesReadings.find(series => series?.timeSeriesName === '1HR_AV');
    for (const item of Array.isArray(hourly?.readings) ? hourly.readings : []) {
      const sample = item?.averageValue;
      if (!(typeof sample === 'number' || typeof sample === 'string' && sample.trim()) || !Number.isFinite(Number(sample))) continue;
      const observedAt = isoTime(item.until);
      if (!observedAt || Date.parse(observedAt) > time) continue;
      const previous = byPollutant.get(pollutant);
      if (!previous || observedAt > previous.observedAt) {
        byPollutant.set(pollutant, { pollutant, value: Number(sample), unit: readingUnit(item.unit),
          observedAt, windowStart: isoTime(item.since) });
      }
    }
  }
  return [...byPollutant.values()];
}

export function loadAirQuality(sources, key, interval, now) {
  if (!key) return { error: 'unconfigured' };
  return sources.shared(epaUrl, interval, async () => {
    const response = await sources.request(epaUrl, { headers: { 'X-API-Key': key } });
    const data = await response.json();
    if (!Array.isArray(data?.records)) throw new Error('Malformed EPA monitoring snapshot');
    const time = now();
    const features = data.records.flatMap(station => {
      if (station?.geometry?.type !== 'Point' || !Array.isArray(station.geometry.coordinates)) return [];
      const [first, second] = station.geometry.coordinates;
      // EPA documents latitude first. Also accept standard GeoJSON order when longitude is unambiguous.
      const [lat, lon] = Math.abs(first) > 90 ? [second, first] : [first, second];
      const readings = hourlyReadings(station.parameters, time);
      const feature = point(station.siteID, lon, lat, { name: station.siteName || 'EPA monitoring station',
        siteType: station.siteType || null, readings, atlasObserved: readings.map(item => item.observedAt).sort().at(-1) ?? null });
      return feature ? [feature] : [];
    });
    return { features, publishedAt: null };
  });
}
