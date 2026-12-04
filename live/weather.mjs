import { epochSeconds, point } from './source.mjs';

const airportUrl = 'https://aviationweather.gov/api/data/metar?ids=YMML,YMAV&format=json';
const airportNames = { YMML: 'Melbourne Airport', YMAV: 'Avalon Airport' };
const forecastRoot = 'https://api.open-meteo.com/v1/forecast';
const forecastFields = ['temperature_2m', 'precipitation_probability', 'wind_speed_10m'];
const withUnit = (value, unit) => Number.isFinite(value) ? `${value} ${unit}` : null;

export function loadAirportWeather(sources, interval, now) {
  return sources.shared(airportUrl, interval, async () => {
    const response = await sources.request(airportUrl, { headers: { 'User-Agent': 'mini-melb/1.0' } });
    const rows = response.status === 204 ? [] : await response.json();
    if (!Array.isArray(rows)) throw new Error('Malformed METAR response');
    const reports = new Map();
    for (const row of rows) {
      const id = row?.icaoId;
      if (!Object.hasOwn(airportNames, id)) continue;
      const observedAt = epochSeconds(row.obsTime);
      if (!observedAt || Date.parse(observedAt) > now() || (reports.get(id)?.properties.atlasObserved ?? '') >= observedAt) continue;
      const feature = point(id, row.lon, row.lat, {
        name: airportNames[id], atlasObserved: observedAt,
        presentWeather: typeof row.wxString === 'string' ? row.wxString.trim() || null : null,
        reportType: row.metarType === 'SPECI' ? 'Special report (SPECI)' : row.metarType === 'METAR' ? 'Routine report (METAR)' : null,
        temperature: withUnit(row.temp, '°C'), dewPoint: withUnit(row.dewp, '°C'),
        windSpeed: withUnit(row.wspd, 'kt'), windDirection: row.wdir === 'VRB' ? 'Variable' : withUnit(row.wdir, '°'),
        windGust: withUnit(row.wgst, 'kt'), pressure: withUnit(row.altim, 'hPa'),
        visibility: typeof row.visib === 'string' && /^\d+(?:\.\d+)?\+?$/.test(row.visib)
          ? `${row.visib} mi` : withUnit(row.visib, 'mi'),
      });
      if (feature) reports.set(id, feature);
    }
    return { features: [...reports.values()], publishedAt: null };
  });
}

export function loadWeatherForecast(sources, interval, longitude, latitude) {
  const query = new URLSearchParams({ latitude, longitude, hourly: forecastFields.join(','), timeformat: 'unixtime',
    forecast_hours: '7', temperature_unit: 'celsius', wind_speed_unit: 'kmh' });
  const url = `${forecastRoot}?${query}`;
  return sources.shared(url, interval, async () => {
    const { hourly, hourly_units: units } = await (await sources.request(url)).json();
    if (!Array.isArray(hourly?.time) || !forecastFields.every(field => Array.isArray(hourly[field]) &&
      hourly[field].length === hourly.time.length && typeof units?.[field] === 'string')) {
      throw new Error('Malformed forecast response');
    }
    const forecast = hourly.time.flatMap((time, index) => {
      const validAt = epochSeconds(time);
      if (!validAt || !forecastFields.some(field => Number.isFinite(hourly[field][index]))) return [];
      return [{ validAt, temperature: withUnit(hourly.temperature_2m[index], units.temperature_2m),
        precipitation: withUnit(hourly.precipitation_probability[index], units.precipitation_probability),
        wind: withUnit(hourly.wind_speed_10m[index], units.wind_speed_10m) }];
    });
    const feature = point('weather-forecast-location', longitude, latitude, { name: 'Selected forecast location', forecast });
    return { features: forecast.length ? [feature] : [], publishedAt: null };
  });
}
