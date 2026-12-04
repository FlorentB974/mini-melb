import { regionalConditionsLayers } from './regional-conditions.mjs';

const ccBy = { license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
const transport = { ...ccBy, attribution: 'Transport Victoria', attributionUrl: 'https://opendata.transport.vic.gov.au/', topic: 'Movement' };
const realtimeUrl = 'https://opendata.transport.vic.gov.au/dataset/gtfs-realtime';
const transportFields = [['route', 'Route'], ['destination', 'Destination'], ['direction', 'Bearing'], ['speed', 'Speed']];
const fields = entries => entries.map(([name, label]) => ({ name, label }));

export const transportModes = {
  tram: { id: 'trams', title: 'Live trams', schedule: ['3'], interval: 60_000, alertFeed: true, railModel: true, color: '#87ded3', cadence: 'Every minute' },
  metro: { id: 'metro-trains', title: 'Live metro trains', schedule: ['2'], interval: 10_000, alertFeed: true, railModel: true, color: '#b6aaff', cadence: 'Near real time' },
  bus: { id: 'buses', title: 'Live buses', schedule: ['4', '5', '6'], interval: 15_000, modelMinZoom: 17, color: '#f5bb8d', cadence: 'Near real time' },
  vline: { id: 'vline-trains', title: 'Live V/Line trains', schedule: ['1'], interval: 60_000, color: '#e7a0de', cadence: 'Varies by service' },
};

const transitLayers = Object.entries(transportModes).map(([mode, options]) => ({
  ...transport, ...options, mode, live: true, metroLive: true, sourceUrl: realtimeUrl,
  scope: mode === 'bus' ? 'Reporting metro and regional buses within the Melbourne map extent' : 'Reporting services within the Melbourne map extent',
  keywords: 'location vehicles public transport departures train tram bus disruptions',
  staleMinutes: 3, fields: fields(transportFields),
}));

const disruptionFields = fields([['eventType', 'Event'], ['direction', 'Direction'], ['impact', 'Impact'],
  ['lanes', 'Lanes affected'], ['description', 'Description']]);

const roads = [
  { id: 'freeway-congestion', title: 'Freeway congestion', dataset: 'freeway-travel-time', interval: 30_000, staleMinutes: 2,
    scope: 'Monitored Melbourne freeway segments', keywords: 'traffic speed delay freeway congestion', cadence: 'Every 30 seconds',
    fields: fields([['direction', 'Direction'], ['speed', 'Speed (km/h)'], ['travelTime', 'Travel time (s)'],
      ['delay', 'Delay (s)'], ['condition', 'Traffic condition']]) },
  { id: 'unplanned-incidents', title: 'Unplanned road incidents', dataset: 'unplanned-disruptions-road', interval: 60_000, staleMinutes: 5,
    scope: 'Reported incidents on state and council roads in the Melbourne map extent',
    keywords: 'traffic crashes collisions lane closures diversions flood unplanned disruptions', fields: disruptionFields,
    color: '#fb937f', cadence: 'Every minute' },
  { id: 'planned-roadworks', title: 'Planned roadworks', dataset: 'planned-disruptions-road', interval: 1_800_000, staleMinutes: 60,
    scope: 'Reported works on Transport Victoria-managed roads in the Melbourne map extent',
    keywords: 'traffic works planned disruptions closures event lanes', fields: disruptionFields, color: '#e0ad6a', cadence: 'Every 30 minutes' },
].map(layer => ({ ...transport, ...layer, live: true, metroLive: true, sourceUrl: `https://opendata.transport.vic.gov.au/dataset/${layer.dataset}` }));

export const aircraftLayer = {
  id: 'aircraft', title: 'Live aircraft', topic: 'Movement', live: true, metroLive: true, sceneOnly: true,
  scope: 'Observed airborne aircraft within the Melbourne map extent', keywords: 'planes aviation flight airport altitude 3d',
  attribution: 'adsb.lol', license: 'ODbL 1.0', licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
  sourceUrl: 'https://www.adsb.lol/docs/open-data/api', interval: 180_000, staleMinutes: 6, cadence: 'As received by the aircraft network',
  fields: fields([['altitude', 'Altitude (ft)'], ['altitudeReference', 'Altitude reference'], ['track', 'Track (°)'], ['speed', 'Ground speed (kt)']]),
};

const airQuality = {
  ...ccBy, id: 'epa-air-quality', title: 'EPA air-quality stations', topic: 'Environment', live: true, metroLive: true,
  keywords: 'air pollution particles pm2.5 pm10 smoke dust monitoring epa', attribution: 'EPA Victoria',
  scope: 'Operating EPA air monitoring stations within the Melbourne map extent',
  sourceUrl: 'https://discover.data.vic.gov.au/dataset/environment-monitoring-api', interval: 300_000, staleMinutes: 120, cadence: 'Hourly readings',
  fields: fields([['siteType', 'Station type']]),
};

export const metroLiveLayers = [...transitLayers, ...roads, aircraftLayer, airQuality, ...regionalConditionsLayers];
