import { setTimeout as wait } from 'node:timers/promises';
import { dtpOrigin, isoTime, melbourneRoadTime, transportHeaders } from './source.mjs';

const freewayRoot = `${dtpOrigin}/opendata/roads/traffic/freeway-travel-time/v1`;
const plannedUrl = `${dtpOrigin}/opendata/roads/disruptions/planned/v1/?format=GeoJson`;
const incidentUrl = `${dtpOrigin}/api/opendata/roads/disruptions/unplanned/v3`;
const halfDay = 43_200_000;
const roadworksRequestsPerMinute = 20;

function features(collection) {
  if (!Array.isArray(collection?.features) || collection.features.some(item => !item || typeof item.properties !== 'object' || !item.properties)) {
    throw new Error('Malformed road feature collection');
  }
  return collection.features;
}

function coordinate(value) {
  return Array.isArray(value) && value.length >= 2 && Number.isFinite(value[0]) && Number.isFinite(value[1]) &&
    Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;
}

function roadGeometry(geometry) {
  const { type, coordinates } = geometry ?? {};
  const validLine = line => Array.isArray(line) && line.length >= 2 && line.every(coordinate);
  if (type === 'Point' && coordinate(coordinates) || type === 'LineString' && validLine(coordinates)) return geometry;
  if (type === 'MultiLineString' && Array.isArray(coordinates) && coordinates.length && coordinates.every(validLine)) return geometry;
  if (type === 'MultiPoint' && Array.isArray(coordinates) && coordinates.length && coordinates.every(coordinate)) return geometry;
  if (type !== 'GeometryCollection' || !Array.isArray(geometry.geometries)) return null;
  const geometries = geometry.geometries.map(roadGeometry).filter(Boolean);
  return geometries.length ? { type, geometries } : null;
}

function nonNegative(value) {
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function freewayFeature(report, segments) {
  const p = report.properties ?? {};
  const segment = segments.get(String(p.id ?? p.source?.sourceId));
  if (!segment || p.enabled === false || p.pathValid === false) return null;
  const geometry = roadGeometry(segment.geometry);
  if (!geometry) return null;
  const travelTime = nonNegative(p.actualTravelTime);
  const nominal = nonNegative(p.nominalTravelTime);
  const delay = nonNegative(p.delay) ?? (travelTime != null && nominal != null ? Math.max(0, travelTime - nominal) : null);
  return { type: 'Feature', id: String(p.id ?? p.source?.sourceId), geometry, properties: {
    name: p.segmentName || segment.properties.segmentName || p.freewayName || segment.properties.freewayName || 'Freeway segment',
    direction: p.direction || segment.properties.direction || null, travelTime, delay, speed: nonNegative(p.averageSpeed),
    condition: p.condition || null, atlasObserved: null, atlasPublished: isoTime(p.publishedTime),
  } };
}

function disruptionFeature(feature, planned) {
  const p = feature.properties;
  if (!p) return null;
  const geometry = roadGeometry(feature.geometry);
  const parent = p.eventId || p.id || feature.id;
  const id = p.impactId && parent ? `${parent}/${p.impactId}` : p.impactId || parent;
  const status = String(p.eventLocationStatus || p.status || '').trim();
  if (!geometry || id == null || /^(?:inactive|closed|completed|cancelled|canceled|cleared|expired)$/i.test(status)) return null;
  const startsAt = planned ? melbourneRoadTime(p.duration?.start) : isoTime(p.created);
  const endsAt = planned ? melbourneRoadTime(p.duration?.end, true) : null;
  // Unplanned endTime currently repeats nextUpdateDue. The reported impact status governs expiry.
  const nextUpdateAt = planned ? null : isoTime(p.nextUpdateDue || p.endTime);
  return { type: 'Feature', id: String(id), geometry, properties: {
    name: p.closedRoadName || p.declaredRoadName || p.eventType || (planned ? 'Planned roadworks' : 'Road incident'),
    eventType: p.eventSubType || p.eventSubtype || p.eventType || null, direction: p.impact?.direction || null,
    impact: p.impact?.impactType || p.roadAccessType || null, lanes: p.impact?.numberLanesImpacted ?? p.numberLanesImpacted ?? null,
    description: p.description || null, startsAt, endsAt, nextUpdateAt, atlasObserved: isoTime(p.lastActive || p.created),
    atlasPublished: planned ? melbourneRoadTime(p.lastUpdated) : isoTime(p.lastUpdated),
    validity: planned ? (p.duration?.recurrences ?? []).map(({ startDay, startTime, duration, allDay }) =>
      [startDay, allDay ? 'All day' : startTime, duration].filter(Boolean).join(' · ')).join(', ') || null : null,
  } };
}

function latestPublished(items) {
  return items.map(item => item.properties.atlasPublished).filter(Boolean).sort().at(-1) ?? null;
}

export function createRoads(sources, key) {
  async function json(url, extraHeaders) {
    return (await sources.request(url, { headers: { ...transportHeaders(key, !url.startsWith(incidentUrl)), ...extraHeaders } })).json();
  }

  async function freeway(interval) {
    const [gis, traffic] = await Promise.all([
      sources.shared(`${freewayRoot}/gis`, halfDay, async () => {
        const spatial = features(await json(`${freewayRoot}/gis`));
        return new Map(spatial.filter(feature => feature.properties?.id != null || feature.properties?.source?.sourceId != null)
          .map(feature => [String(feature.properties.id ?? feature.properties.source.sourceId), feature]));
      }),
      sources.shared(`${freewayRoot}/traffic`, interval, async () => features(await json(`${freewayRoot}/traffic`))),
    ]);
    if (!gis.data || !traffic.data) return { error: traffic.error || gis.error || 'unavailable' };
    const joined = traffic.data.map(report => freewayFeature(report, gis.data)).filter(Boolean);
    return { ...traffic, data: { features: joined, publishedAt: latestPublished(joined) } };
  }

  async function getDisruptions(planned, interval) {
    const root = planned ? plannedUrl : incidentUrl;
    return sources.shared(root, interval, async () => {
      const items = new Map();
      const continuations = new Set();
      const pageStarts = [];
      let token;
      for (let page = 1; ; page += 1) {
        if (planned) {
          if (pageStarts.length === roadworksRequestsPerMinute) {
            const remaining = 60_000 - (performance.now() - pageStarts.shift());
            if (remaining > 0) await wait(Math.ceil(remaining));
          }
          pageStarts.push(performance.now());
        }
        const result = planned ? await json(root, token ? { NextPageToken: token } : null) : await json(`${root}?page=${page}&limit=200`);
        for (const row of features(planned ? result : result.data)) {
          const item = disruptionFeature(row, planned);
          if (!item) continue;
          const existing = items.get(item.id);
          if (!existing || (item.properties.atlasPublished ?? '') > (existing.properties.atlasPublished ?? '')) items.set(item.id, item);
        }
        const more = planned ? result.nextPageDetails?.hasMoreRecords === true : page < result.meta?.total_pages;
        if (!more) {
          const mapped = [...items.values()];
          return { features: mapped, publishedAt: latestPublished(mapped) };
        }
        if (planned) {
          const nextToken = result.nextPageDetails?.nextPageToken;
          if (!nextToken || continuations.has(nextToken)) throw new Error('Invalid roadworks pagination');
          continuations.add(nextToken);
          token = nextToken;
        } else if (page === 15) {
          throw new Error('Incomplete road incident response');
        }
      }
    });
  }

  return { freeway, unplanned: interval => getDisruptions(false, interval), planned: interval => getDisruptions(true, interval) };
}
