const glyphs = new Map(Object.entries({
  trams: 'M8 9h8a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2ZM6 14h12M9 18l-1 2m7-2 1 2M14 9l-4-3 4-2',
  'metro-trains': 'M9 4.5h6a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3ZM6 11.5h12M12 5v6.5M9 14.5h.2m5.6 0h.2M9 17.5l-2.5 3m8.5-3 2.5 3',
  buses: 'M7 6h10a2 2 0 0 1 2 2v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a2 2 0 0 1 2-2ZM5 12h14M8 14.5h.2m7.6 0h.2M7 17v2m10-2v2',
  'vline-trains': 'M4.5 16V8.5H12c2 0 3.5 1 4.7 2.2l2.8 2.8a1.5 1.5 0 0 1-1 2.5h-14ZM5 12h10l2.5 2.5M8 9v3m3-3v3M8 16v2m7-2v2m-9 1h12',
  'unplanned-incidents': 'M11.1 5.7a1 1 0 0 1 1.8 0l6.4 11a1 1 0 0 1-.9 1.5H5.6a1 1 0 0 1-.9-1.5l6.4-11ZM12 9.7v3.8m0 2.1v.15',
  'planned-roadworks': 'M5 9h14v6H5zM6 15v4m12-4v4M7 14.5l4-5m1 5 4-5m.5 5 2-2.5',
  'epa-air-quality': 'M5 9h9.5a2 2 0 1 0-2-2M5 12.5h12.5a2 2 0 1 1-2 2M5 16h5.3a1.75 1.75 0 1 1-1.7 2.2',
}));

function drawBadge(glyph, accent) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const context = canvas.getContext('2d');
  context.scale(2, 2);
  context.lineCap = context.lineJoin = 'round';

  const badge = new Path2D();
  badge.roundRect(2, 2, 20, 20, 5.5);
  context.fillStyle = '#211a36';
  context.fill(badge);
  context.strokeStyle = '#17132a';
  context.lineWidth = 3;
  context.stroke(badge);
  context.strokeStyle = accent;
  context.lineWidth = 1.1;
  context.stroke(badge);
  context.lineWidth = 1.5;
  context.stroke(new Path2D(glyph));
  return canvas;
}

const sizeByZoom = [[8, .66], [12, .83], [15, 1], [18, 1.12]];

export function livePointSymbol(map, id, accent) {
  const glyph = glyphs.get(id);
  if (!glyph) return null;
  const current = `live-icon-${id}`;
  const delayed = `${current}-delayed`;
  for (const [image, color] of [[current, accent], [delayed, '#ffcb8b']]) {
    if (!map.hasImage(image)) {
      const badge = drawBadge(glyph, color);
      map.addImage(image, badge.getContext('2d').getImageData(0, 0, badge.width, badge.height), { pixelRatio: 2 });
    }
  }
  const stale = ['==', ['get', 'atlasStale'], true];
  return { type: 'symbol', layout: {
    'icon-image': ['case', stale, delayed, current],
    'icon-size': ['interpolate', ['linear'], ['zoom'], ...sizeByZoom.flat()],
    'icon-padding': 1,
    'icon-pitch-alignment': 'viewport',
    'icon-rotation-alignment': 'viewport',
    'symbol-sort-key': ['case', stale, 1, 0],
  } };
}

export function openVehicleIcons(map) {
  const canvas = document.createElement('canvas');
  canvas.className = 'vehicle-icons';
  canvas.setAttribute('aria-hidden', 'true');
  const mapCanvas = map.getCanvas();
  mapCanvas.after(canvas);
  const context = canvas.getContext('2d');
  const badges = new Map();
  const cells = new Map();
  let width, height, size;

  function begin(zoom) {
    width = mapCanvas.clientWidth;
    height = mapCanvas.clientHeight;
    if (canvas.width !== mapCanvas.width) canvas.width = mapCanvas.width;
    if (canvas.height !== mapCanvas.height) canvas.height = mapCanvas.height;
    context.setTransform(canvas.width / (width || 1), 0, 0, canvas.height / (height || 1), 0, 0);
    context.clearRect(0, 0, width, height);
    for (let i = 1; i < sizeByZoom.length; i++) {
      const [start, small] = sizeByZoom[i - 1];
      const [end, large] = sizeByZoom[i];
      size = 24 * (small + (large - small) * Math.max(0, Math.min(1, (zoom - start) / (end - start))));
      if (zoom <= end) break;
    }
    cells.clear();
  }

  function nearby(x, y) {
    const col = Math.floor(x / size);
    const row = Math.floor(y / size);
    const hits = [];
    for (let v = row - 1; v <= row + 1; v++) for (let u = col - 1; u <= col + 1; u++) {
      const item = cells.get(`${u},${v}`);
      if (item) hits.push(item);
    }
    return hits;
  }

  function draw(layer, feature, coordinates) {
    const { x, y } = map.project(coordinates);
    const half = size / 2;
    if (x < -half || y < -half || x > width + half || y > height + half) return;
    if (nearby(x, y).some(point => Math.abs(x - point.x) < size && Math.abs(y - point.y) < size)) return;
    const stale = feature.properties.atlasStale;
    const id = stale ? `${layer.id}-delayed` : layer.id;
    if (!badges.has(id)) badges.set(id, drawBadge(glyphs.get(layer.id), stale ? '#ffcb8b' : layer.color));
    context.drawImage(badges.get(id), x - half, y - half, size, size);
    cells.set(`${Math.floor(x / size)},${Math.floor(y / size)}`, { x, y, feature, layerId: layer.id });
  }

  function pick({ x, y }, tolerance = 0) {
    const radius = size / 2 + tolerance;
    let nearest;
    let best = Infinity;
    for (const icon of nearby(x, y)) {
      if (Math.abs(x - icon.x) > radius || Math.abs(y - icon.y) > radius) continue;
      const gap = Math.hypot(x - icon.x, y - icon.y);
      if (gap >= best) continue;
      best = gap;
      nearest = icon;
    }
    return nearest;
  }

  return { begin, draw, pick, remove: () => canvas.remove() };
}
