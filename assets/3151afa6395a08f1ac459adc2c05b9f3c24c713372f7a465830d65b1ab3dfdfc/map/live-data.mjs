export { melbourneReadingTime } from '../shared/melbourne-time.mjs';

const movementFeeds = {
  'pedestrian-counting-system-past-hour-counts-per-minute': { type: 'pedestrian', field: 'sensing_datetime', staleMinutes: 30, cadence: 'Every 15 minutes' },
  'on-street-parking-bay-sensors': { type: 'parking', field: 'lastupdated', staleMinutes: 10, cadence: 'Every 2 minutes' },
  'transport-activity-counts': { type: 'transport', field: 'datetime', staleMinutes: 120, cadence: 'Hourly' },
};

const climate = [
  ['airtemperature', 'Air temperature', '°C'], ['relativehumidity', 'Relative humidity', '%'],
  ['pm25', 'PM2.5', 'µg/m³'], ['pm10', 'PM10', 'µg/m³'], ['noise', 'Noise', 'dB'],
  ['minimumwindspeed', 'Minimum wind speed', 'm/s'], ['averagewindspeed', 'Average wind speed', 'm/s'], ['gustwindspeed', 'Wind gusts', 'm/s'],
  ['atmosphericpressure', 'Atmospheric pressure', 'hPa'],
];

const dailyPedestrians = 'pedestrian-counting-system-monthly-counts-per-hour';
const soil = 'soil-sensor-readings-historical-data';
const soilMeasures = [
  { id: 'soil-temperature', title: 'Soil temperature', probes: ['Temperature', '#4 Temperature', '#5 Temperature', '#6 Temperature', '#7 Temperature'], unit: 'ºC', label: '°C' },
  ...[10, 20, 30, 40, 50, 60, 70, 80].map(depth => ({
    id: `soil-moisture-${depth}`, title: `Soil moisture at ${depth} cm`, unit: '%VWC', label: '% VWC',
    probes: [`#0 Soil Moisture ${depth}cm`, ...(depth === 10 ? ['#0 Soil Moisture 10cm Clay Loam'] : [])],
  })),
];

export const standardLiveFeed = id => movementFeeds[id];

export function liveViews(layer) {
  const sourceId = layer.id;
  const sensorMeasure = 'Labels show sensor readings. Colours show relative levels.';
  function make(id, title, feed, measure, maxWeight = 1) {
    return { ...layer, id, sourceId, title, count: 0, archive: false, live: true, liveFeed: feed, cadence: feed.cadence,
      heat: { title, measure, maxWeight }, join: null, permits: false };
  }
  if (sourceId === 'microclimate-sensors-data') return climate.map(([metric, title, label]) => make(`live-${metric}`, title,
    { type: 'climate', field: 'received_at', metric, label, staleMinutes: 45, cadence: 'Every 15 minutes' }, sensorMeasure));
  if (sourceId === soil) return soilMeasures.map(({ id, title, probes, unit, label }) => make(`live-${id}`, title,
    { type: 'soil', field: 'local_time', metric: 'soil_value', probes, unit, label, staleMinutes: 120, cadence: 'Hourly' },
    sensorMeasure));
  if (sourceId === dailyPedestrians) return [make('live-pedestrian-hourly', 'Hourly pedestrian activity',
    { type: 'pedestrian-hour', field: 'sensing_date', staleMinutes: 2880, cadence: 'Daily publication' }, 'Pedestrian count in the latest published hourly interval', 1800)];
  return [];
}

export function liveFreshness(latest, staleMinutes, now = new Date()) {
  const observation = Date.parse(latest ?? '');
  if (!Number.isFinite(observation) || observation > now.getTime() + 5 * 60_000) return 'unknown';
  return now.getTime() - observation > staleMinutes * 60_000 ? 'delayed' : 'recent';
}

export function weightSensorReadings(features) {
  const measured = features.filter(feature => Number.isFinite(feature.properties.atlasValue));
  if (!measured.length) return [];
  const values = measured.map(feature => feature.properties.atlasValue);
  const low = Math.min(...values);
  const high = Math.max(...values);
  for (const feature of measured) {
    const value = feature.properties.atlasValue;
    feature.properties.atlasHeatWeight = high === low ? .65 : .25 + .75 * (value - low) / (high - low);
  }
  return measured;
}
