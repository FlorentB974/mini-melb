import { isoTime, point } from './source.mjs';

const waveUrl = 'https://geoserver-123.aodn.org.au/geoserver/ows';
const day = 86_400_000;
const waveValue = (value, unit) => Number.isFinite(value) && value >= 0 ? `${value} ${unit}` : null;

export function loadBayWaves(sources, interval, now) {
  return sources.shared(waveUrl, interval, async () => {
    const time = now();
    const cql = `BBOX(geom,144.65,-38.36,145.10,-37.90,'CRS:84') AND TIME DURING ${isoTime(time - day)}/${isoTime(time + 1)}`;
    const query = new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'GetFeature',
      typeNames: 'aodn:aodn_wave_nrt_v2_timeseries_data', outputFormat: 'application/json', count: '500', sortBy: 'TIME D', CQL_FILTER: cql });
    const data = await (await sources.request(`${waveUrl}?${query}`)).json();
    if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('Malformed wave buoy response');
    const stations = new Map();
    for (const row of data.features) {
      const { site_name: name, institution: operator, TIME, WSSH, WPPE, WPDI, WAVE_quality_control: quality } = row?.properties ?? {};
      if (typeof name !== 'string' || !name.trim() || row?.geometry?.type !== 'Point' ||
          !Array.isArray(row.geometry.coordinates) || ['3', '4', '9'].includes(String(quality))) continue;
      const observedAt = isoTime(TIME);
      const id = `${operator ?? ''}/${name}`;
      if (!observedAt || Date.parse(observedAt) > time || (stations.get(id)?.properties.atlasObserved ?? '') >= observedAt) continue;
      const height = waveValue(WSSH, 'm');
      const period = waveValue(WPPE, 's');
      const direction = WPDI <= 360 ? waveValue(WPDI, '°') : null;
      if (height == null && period == null && direction == null) continue;
      const [longitude, latitude] = row.geometry.coordinates;
      const feature = point(id, longitude, latitude, { name, operator, height, period, direction, atlasObserved: observedAt });
      if (feature) stations.set(id, feature);
    }
    return { features: [...stations.values()], publishedAt: null };
  });
}
