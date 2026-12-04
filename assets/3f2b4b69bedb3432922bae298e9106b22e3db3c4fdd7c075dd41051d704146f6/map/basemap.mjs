const SOURCE = 'streets';
const zoom = (a, b, low = 11, high = 17) => ['interpolate', ['linear'], ['zoom'], low, a, high, b];
const classIs = (...classes) => ['in', ['get', 'class'], ['literal', classes]];

function layer(id, type, sourceLayer, paint, options = {}) {
  return { id, type, source: SOURCE, 'source-layer': sourceLayer, paint, ...options };
}

function road(id, classes, ink, width, minzoom) {
  return layer(id, 'line', 'transportation', { 'line-color': ink, 'line-width': width }, {
    minzoom, filter: classIs(...classes), layout: { 'line-cap': 'round', 'line-join': 'round' },
  });
}

function names(id, sourceLayer, size, color, options = {}) {
  return layer(id, 'symbol', sourceLayer, {
    'text-color': color, 'text-halo-color': '#211630', 'text-halo-width': 1.25,
  }, {
    ...options, layout: {
      'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
      'text-font': ['Noto Sans Regular'], 'text-size': size,
      ...options.layout,
    },
  });
}

export function basemap() {
  const gold = ['motorway', 'trunk', 'primary'];
  const local = ['secondary', 'tertiary', 'minor', 'service', 'residential', 'street', 'unclassified'];
  return {
    version: 8,
    name: 'mini-melb',
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      [SOURCE]: {
        type: 'vector', url: 'https://tiles.openfreemap.org/planet',
        attribution: '<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://www.openmaptiles.org/">OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
      },
    },
    layers: [
      { id: 'ground', type: 'background', paint: { 'background-color': '#30243f' } },
      layer('residential', 'fill', 'landuse', { 'fill-color': '#392945' }, { filter: classIs('residential', 'suburb', 'neighbourhood') }),
      layer('commercial', 'fill', 'landuse', { 'fill-color': '#442d4b' }, { filter: classIs('commercial', 'retail', 'industrial') }),
      layer('green-space', 'fill', 'landcover', { 'fill-color': '#31504c', 'fill-opacity': .8 }, { filter: classIs('wood', 'grass') }),
      layer('parks', 'fill', 'park', { 'fill-color': '#345553', 'fill-opacity': .74 }),
      layer('water', 'fill', 'water', { 'fill-color': '#16394f', 'fill-outline-color': '#376579' }),
      layer('waterways', 'line', 'waterway', { 'line-color': '#396d83', 'line-width': zoom(.8, 3.2) }),
      layer('buildings', 'fill', 'building', { 'fill-color': '#624156', 'fill-outline-color': '#55384e', 'fill-opacity': zoom(.24, .85, 13, 16) }, { minzoom: 13 }),
      road('paths', ['path', 'track', 'pedestrian'], '#795675', zoom(.45, 2.3, 13, 17), 13),
      road('streets-case', local, '#282033', zoom(.9, 10), 10),
      road('streets', local, '#a98492', zoom(.45, 6.6), 10),
      road('arterials-case', gold, '#48313f', zoom(2.7, 15), 8),
      road('arterials', gold, '#e5a28b', zoom(1.5, 10.7), 8),
      layer('rail', 'line', 'transportation', { 'line-color': '#b27fa5', 'line-width': zoom(.65, 2), 'line-dasharray': [2, 2] }, { filter: classIs('rail', 'transit'), minzoom: 11 }),
      names('water-labels', 'water_name', zoom(10, 15), '#9bd6dc', { minzoom: 10 }),
      names('park-labels', 'park', zoom(10, 13), '#acd2b7', { minzoom: 12 }),
      names('street-labels', 'transportation_name', zoom(10, 13, 12, 16), '#ead2d6', { minzoom: 12, layout: { 'symbol-placement': 'line', 'text-max-angle': 38 } }),
      names('district-labels', 'place', zoom(13, 19, 10, 15), '#ffe4ce', {
        minzoom: 10, filter: classIs('suburb', 'neighbourhood', 'quarter', 'city', 'town'),
        layout: { 'text-font': ['Noto Sans Bold'], 'text-transform': 'uppercase', 'text-letter-spacing': .12, 'text-padding': 12 },
      }),
    ],
  };
}
