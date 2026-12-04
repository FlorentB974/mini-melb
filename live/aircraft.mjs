import { isoTime, point } from './source.mjs';

const aircraftUrl = 'https://opendata.adsb.fi/api/v3/lat/-37.90/lon/145.225/dist/65';

export function loadAircraft(sources, interval) {
  return sources.shared(aircraftUrl, interval, async () => {
    const data = await (await sources.request(aircraftUrl)).json();
    if (!Array.isArray(data?.ac)) throw new Error('Malformed aircraft snapshot');
    const publishedAt = Number.isFinite(data.now) ? isoTime(data.now) : null;
    const features = new Map();
    for (const aircraft of data.ac) {
      if (typeof aircraft?.hex !== 'string' || !aircraft.hex || aircraft.alt_baro === 'ground') continue;
      const geometric = Number.isFinite(aircraft.alt_geom);
      const altitude = geometric ? aircraft.alt_geom : aircraft.alt_baro;
      if (!Number.isFinite(altitude) || altitude <= 0) continue;
      const observed = publishedAt && Number.isFinite(aircraft.seen_pos) && aircraft.seen_pos >= 0
        ? isoTime(data.now - aircraft.seen_pos * 1_000) : null;
      const name = typeof aircraft.flight === 'string' ? aircraft.flight.trim() : '';
      const feature = point(aircraft.hex, aircraft.lon, aircraft.lat, {
        name: name || aircraft.hex?.toUpperCase(), altitude, altitudeReference: geometric ? 'Geometric' : 'Barometric (pressure altitude)',
        track: Number.isFinite(aircraft.track) ? aircraft.track : null,
        speed: Number.isFinite(aircraft.gs) ? aircraft.gs : null, atlasObserved: observed,
      });
      if (!feature) continue;
      feature.geometry.coordinates.push(altitude * .3048);
      const existing = features.get(feature.id);
      if (!existing || (observed ?? '') > (existing.properties.atlasObserved ?? '')) features.set(feature.id, feature);
    }
    return { features: [...features.values()], publishedAt };
  });
}
