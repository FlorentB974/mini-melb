import * as maplibregl from './vendor/maplibre-gl.mjs';
import { basemap } from './basemap.mjs';
import { cityTopics, createCityLoader, emptyCollection, heatWeight } from './city-data.mjs';
import { BUILDING_SOURCE, buildingSources } from './building-data.mjs';
import { drawDatasetDetails, drawDatasetDirectory } from './dataset-view.mjs';
import { liveFreshness } from './live-data.mjs';
import { addCameraPins } from './camera-view.mjs';
import { createMetroLoader, metroBounds, metroLayers, suburbLayerId } from './metro-data.mjs';
import { aircraftRefreshAt, congestionBands, metroLiveLayers, metroRefreshTickMs, transportModes } from './metro-live.mjs';
import { officialConditionsLinks } from './regional-conditions.mjs';
import { livePointSymbol } from './metro-icons.mjs';
import { drawDepartures, loadMetroLiveLayer, metroStatus } from './metro-live-view.mjs';
import { createVehicleTripView } from './metro-trip-view.mjs';
import { watchTimetable } from './readiness.mjs';

const $ = id => document.getElementById(id);
const city = createCityLoader();
const loadMetroLayer = createMetroLoader();
const catalogRoot = 'https://data.melbourne.vic.gov.au/explore/dataset/';
const defaultLayerIds = ['trams', 'metro-trains', 'buses', 'vline-trains', 'freeway-congestion',
  'unplanned-incidents', 'planned-roadworks', 'aircraft'];
const heatEnabled = new Set();
const topicColors = {
  Movement: '#ff9d90', 'Places & services': '#8fe9e6', Environment: '#bddf9a',
  'Planning & property': '#dfb1fc', 'City infrastructure': '#f6c681', 'Sensors & research': '#a0b8ff',
};
const cityStart = { center: [144.9675, -37.813], zoom: 13.55, bearing: 0, pitch: 0 };
const defaultSceneAngles = { pitch: 53, bearing: -16 };
const metroExtent = metroBounds.flat();
const mobile = matchMedia('(max-width: 760px)');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const cameraLayer = { id: 'traffic-cameras', title: 'Traffic cameras', topic: 'Movement', keywords: 'CCTV webcam live video' };
const localLayers = [...metroLayers, ...metroLiveLayers];
const layers = new Map(localLayers.map(layer => [layer.id, layer]));
const active = new Map(defaultLayerIds.map(id => [id, { heatOnly: false }]));
const liveReports = new Map();
const openTopics = new Set();
const drawKinds = ['area', 'line', 'point'];
const heatControl = ':is(.heat-mode, .sensor-switch)';
const day = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', dateStyle: 'medium' });
const timestamp = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', dateStyle: 'medium', timeStyle: 'short' });
const localTime = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const number = new Intl.NumberFormat('en-AU');
const atlas = $('atlas');
const timetableMessages = {
  checking: 'Checking timetable…',
  downloading: 'Downloading timetable…',
  indexing: 'Indexing timetable…',
  retrying: 'Timetable paused · retrying',
  configuration: 'Transport setup required',
  unavailable: 'Timetable connection unavailable',
  ready: '',
};
const detailPanel = $('detail-panel');
const layerPanel = $('layer-panel');
let timetable = { phase: 'checking', message: timetableMessages.checking, percent: null };
let map;
let cameraMap;
let camerasVisible = true;
let cityBoundary;
let cityBounds;
let filter = 'all';
let selection;
let catalogSource = '';
let catalogRequest;
let lastFocus;
let datasets = [];
let directory = false;
let cancelDatasetRecords;
let departuresView;
let vehicleTrip;
let railScene;
let railSceneOpening;
let scene;
let sceneOpening;
let buildingsOn = false;
let sceneAngles = defaultSceneAngles;
let flatCamera;

function tag(type, text, className) {
  const node = document.createElement(type);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function link(text, href) {
  const item = tag('a', text);
  item.href = href;
  item.target = '_blank';
  item.rel = 'noreferrer';
  return item;
}

function colorFor(layer) {
  if (layer.color) return layer.color;
  if (layer.id === 'bicycle-routes-including-informal-on-road-and-off-road-routes') return '#a8e5c4';
  if (layer.id === 'on-street-parking-bay-sensors') return '#ffa080';
  return topicColors[layer.topic];
}

function formatDate(value, withTime = false) {
  if (!value) return '';
  if (/^\d{4}$/.test(String(value))) return String(value);
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(String(value));
  const date = new Date(compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : value);
  if (!Number.isFinite(date.getTime())) return String(value);
  return (withTime ? timestamp : day).format(date);
}

function report(message, source = '') {
  $('map-message').hidden = !message;
  $('map-message').textContent = message;
  $('map-message').dataset.source = source;
}

function connection(state, message) {
  $('connection').dataset.state = state;
  $('connection-text').textContent = message;
}

function setLayerPanel(open, moveFocus = false) {
  if (!open) closeLiveStatus();
  layerPanel.hidden = !open;
  $('layer-toggle').setAttribute('aria-expanded', String(open));
  $('live-toggle').setAttribute('aria-pressed', String(open && isLiveView()));
  if (open && isLiveView()) void refreshLiveReports();
  if (moveFocus) (open ? $('layer-search') : $('layer-toggle')).focus();
}

const isLiveView = () => !directory && filter === 'live';
const liveLayers = () => [...layers.values()].filter(layer => layer.live && (layer.heat || layer.metroLive));
const isSensorHeat = layer => Boolean(layer.liveFeed?.label);
const isMovementHeat = layer => layer.topic === 'Movement' && Boolean(layer.heat);
const reportKey = layer => layer.sourceId ?? layer.id;
const timetablePending = layer => Boolean(layer.mode) && timetable.phase !== 'ready';

function liveStatus(layer, state) {
  if (layer.metroLive) {
    const { status, latest, publishedAt } = state?.result ?? {};
    return {
      freshness: (status === 'current' || status === 'published') && !state.viewEmpty && (!layer.sceneOnly || scene) ? 'recent'
        : (status === 'stale' || status === 'unavailable') && latest ? 'delayed' : 'unknown',
      label: metroStatus(state, layer.sceneOnly, scene), latest,
      note: !latest && publishedAt ? `Published · ${formatDate(publishedAt, true)}` : '',
    };
  }
  const report = liveReports.get(reportKey(layer));
  const latest = report?.latest ?? state?.result?.latest;
  const freshness = liveFreshness(latest, layer.liveFeed.staleMinutes);
  const label = freshness === 'recent' ? 'Up to date'
    : freshness === 'delayed' ? 'Delayed'
      : !report || report.pending ? 'Checking source…'
        : report.unavailable ? 'Source unavailable' : 'Observation time unavailable';
  const note = state?.loading ? 'Loading map readings…'
    : state?.error ? 'Map readings unavailable'
      : state?.heatCount === 0 ? 'No readings to plot' : '';
  return { freshness, label, latest, note };
}

async function refreshLiveReports(force = false) {
  const now = Date.now();
  const current = liveLayers().filter(layer => !layer.metroLive);
  const sources = new Map(current.map(layer => [reportKey(layer), layer]));
  await Promise.all([...sources].map(async ([id, layer]) => {
    const cached = liveReports.get(id);
    if (cached?.pending || (!force && cached && now - cached.checked < 120_000)) return;
    liveReports.set(id, { ...cached, checked: now, pending: true });
    const result = await city.inspectLive(layer).catch(() => null);
    liveReports.set(id, { latest: result?.latest, unavailable: !result, checked: now });
    if (isLiveView()) for (const candidate of current) {
      if (reportKey(candidate) === id) updateRow(candidate);
    }
  }));
}

function closeLiveStatus() {
  const tooltip = layerPanel.querySelector('.live-status-tip:popover-open');
  tooltip?.hidePopover();
  return Boolean(tooltip);
}

function positionStatusPopover(dot, tooltip) {
  const anchor = dot.getBoundingClientRect();
  const { width, height } = tooltip.getBoundingClientRect();
  const gap = 4;
  tooltip.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))}px`;
  tooltip.style.top = `${anchor.bottom + gap + height > window.innerHeight - 8
    ? Math.max(8, anchor.top - gap - height) : anchor.bottom + gap}px`;
  tooltip.style.visibility = 'visible';
}

function bindStatusPopover(trigger, tooltip, hoverArea = trigger) {
  let closeTimer;
  const closeSoon = () => {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (tooltip.matches(':popover-open') && !tooltip.matches(':hover') &&
          !hoverArea.matches(':hover, :focus-visible, :has(:focus-visible)')) tooltip.hidePopover();
    }, 150);
  };
  const show = () => {
    clearTimeout(closeTimer);
    if (!trigger.hidden && !tooltip.matches(':popover-open')) tooltip.showPopover();
  };
  hoverArea.addEventListener('pointerover', event => { if (event.pointerType === 'mouse') show(); });
  hoverArea.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') closeSoon(); });
  hoverArea.addEventListener('focusin', ({ target }) => { if (target.matches(':focus-visible')) show(); });
  hoverArea.addEventListener('focusout', closeSoon);
  tooltip.addEventListener('pointerenter', () => clearTimeout(closeTimer));
  tooltip.addEventListener('pointerleave', closeSoon);
  tooltip.addEventListener('beforetoggle', () => { tooltip.style.visibility = 'hidden'; });
  tooltip.addEventListener('toggle', () => {
    if (tooltip.matches(':popover-open')) positionStatusPopover(hoverArea, tooltip);
  });
}

function liveStatusIndicator(layer) {
  const dot = tag('button', null, 'live-status-dot');
  dot.type = 'button';
  const tooltip = tag('div', null, 'live-status-tip');
  tooltip.id = `live-status-${layer.id}`;
  tooltip.setAttribute('popover', 'auto');
  tooltip.setAttribute('role', 'tooltip');
  dot.setAttribute('aria-label', `Source status for ${layer.title}`);
  dot.setAttribute('aria-describedby', tooltip.id);
  dot.setAttribute('popovertarget', tooltip.id);
  bindStatusPopover(dot, tooltip);
  return [dot, tooltip];
}

function closeLivePanelOnMobile() {
  if (!mobile.matches || !isLiveView()) return;
  if (!detailPanel.hidden) closeDetails();
  setLayerPanel(false);
  $('live-toggle').focus();
}

function refreshStatus(layer, row) {
  const toggle = row.querySelector('.switch');
  toggle?.setAttribute('aria-pressed', String(active.has(layer.id)));
  row.querySelector(heatControl)?.setAttribute(isSensorHeat(layer) ? 'aria-checked' : 'aria-pressed',
    String(active.has(layer.id) && heatEnabled.has(layer.id)));
  row.dataset.selected = String(selection?.layer.id === layer.id);
  const state = active.get(layer.id);
  const dot = row.querySelector('.live-status-dot');
  const status = row.querySelector('.layer-status');
  if (layer.mode) {
    const pending = timetablePending(layer);
    const moveFocus = pending && (document.activeElement === toggle || document.activeElement === dot);
    toggle.disabled = pending;
    const note = row.querySelector('.timetable-status');
    note.hidden = !pending;
    if (note.textContent !== timetable.message) note.textContent = timetable.message;
    const ring = row.querySelector('.timetable-progress');
    ring.hidden = !['checking', 'downloading', 'indexing'].includes(timetable.phase);
    ring.dataset.indeterminate = String(timetable.percent == null);
    if (timetable.percent == null) {
      ring.removeAttribute('aria-valuenow');
      ring.removeAttribute('aria-valuetext');
      ring.style.removeProperty('--timetable-progress');
    } else {
      ring.setAttribute('aria-valuenow', timetable.percent);
      ring.setAttribute('aria-valuetext', timetable.message);
      ring.style.setProperty('--timetable-progress', `${timetable.percent}%`);
    }
    if (pending) {
      if (status) status.hidden = true;
      if (dot) {
        const tooltip = row.querySelector('.live-status-tip');
        if (tooltip.matches(':popover-open')) tooltip.hidePopover();
        dot.hidden = true;
      }
      if (moveFocus) row.querySelector('.layer-name').focus({ preventScroll: true });
      return;
    }
    if (dot) dot.hidden = false;
  }
  if (dot) {
    const tooltip = row.querySelector('.live-status-tip');
    const { freshness, label, latest, note } = liveStatus(layer, state);
    dot.dataset.freshness = freshness;
    tooltip.replaceChildren(tag('strong', label));
    if (latest) tooltip.append(tag('p', `Latest observation · ${formatDate(latest, true)}`));
    tooltip.append(tag('p', `Reporting cadence · ${layer.liveFeed?.cadence ?? layer.cadence}`));
    if (note) tooltip.append(tag('p', note));
    if (tooltip.matches(':popover-open')) positionStatusPopover(dot, tooltip);
    return;
  }
  if (layer.metroLive) {
    status.textContent = state ? metroStatus(state, layer.sceneOnly, scene) : '';
    status.dataset.problem = String(Boolean(state?.error || state?.result?.status === 'unavailable'));
    status.hidden = !status.textContent;
    return;
  }
  status.textContent = state?.loading ? (layer.metro || layer.attachment || layer.rasters ? 'Loading local source…' : 'Loading from City API…')
    : state?.error ? 'Unavailable · select for details'
      : state?.partial ? 'Zoom in to see all features'
        : state?.result?.rasters ? 'Imagery on map'
          : state?.result?.coverage ? `${number.format(state.count)} matched to a location`
          : state?.count === 0 ? 'No features in view'
          : state?.count ? `${number.format(state.count)} mapped` : layer.archive ? 'Historical data' : '';
  status.dataset.problem = String(Boolean(state?.error || state?.partial));
  status.hidden = !status.textContent;
}

function renderRow(layer) {
  if (layer === cameraLayer) return renderCameraRow();
  const sensorHeat = isSensorHeat(layer);
  const row = tag('div', null, 'layer-row');
  row.dataset.layer = layer.id;
  row.style.setProperty('--topic-color', colorFor(layer));
  if (layer.officialLink) {
    const source = link(layer.title, layer.sourceUrl);
    source.className = 'layer-name';
    row.append(source, tag('span', 'Official site', 'layer-status'));
    return row;
  }
  const name = tag('button', layer.title, 'layer-name');
  name.type = 'button';
  if (layer.mode) name.append(tag('span', '', 'timetable-status'));
  name.addEventListener('click', () => {
    if (!sensorHeat && !active.has(layer.id)) toggleLayer(layer, true);
    showDetails(layer, null, name);
  });
  if (isLiveView() && layer.live) {
    const heading = tag('div', null, 'live-layer-heading');
    heading.append(name, ...liveStatusIndicator(layer));
    row.append(heading);
  } else {
    name.append(tag('span', '', 'layer-status'));
    row.append(name);
  }
  if (layer.heat && !isMovementHeat(layer)) {
    const heat = tag('button', sensorHeat ? null : 'Heat', sensorHeat ? 'sensor-switch' : 'heat-mode');
    heat.type = 'button';
    heat.setAttribute('aria-label', sensorHeat ? `Show ${layer.title} on map` : `Heat map for ${layer.heat.title}`);
    if (sensorHeat) {
      heat.setAttribute('role', 'switch');
      heat.append(tag('span'));
    }
    heat.addEventListener('click', () => {
      toggleHeat(layer);
      closeLivePanelOnMobile();
    });
    row.append(heat);
  }
  if (!sensorHeat) {
    if (layer.mode) {
      const ring = tag('span', null, 'timetable-progress');
      ring.setAttribute('role', 'progressbar');
      ring.setAttribute('aria-label', `Timetable preparation for ${layer.title.toLowerCase()}`);
      row.append(ring);
    }
    row.append(layerSwitch(layer.title, () => {
      toggleLayer(layer, !active.has(layer.id));
      closeLivePanelOnMobile();
    }));
  }
  refreshStatus(layer, row);
  return row;
}

function layerSwitch(title, change) {
  const toggle = tag('button', null, 'switch');
  toggle.type = 'button';
  toggle.setAttribute('aria-label', `Toggle ${title}`);
  toggle.append(tag('span'));
  toggle.addEventListener('click', change);
  return toggle;
}

function setCameraVisibility(visible) {
  if (camerasVisible === visible) return;
  camerasVisible = visible;
  cameraMap.setVisible(visible);
  if (!visible) openTopics.add(cameraLayer.topic);
  renderCatalog();
  $('announcement').textContent = `Traffic cameras ${visible ? 'enabled' : 'disabled'}`;
}

function showCameraLocations() {
  setCameraVisibility(true);
  if (!detailPanel.hidden) closeDetails({ restoreFocus: false });
  if (mobile.matches && !layerPanel.hidden) setLayerPanel(false, true);
  cameraMap.showAll(scene ? { pitch: map.getPitch(), bearing: map.getBearing() } : {});
}

function renderCameraRow() {
  const row = tag('div', null, 'layer-row');
  row.dataset.layer = cameraLayer.id;
  row.style.setProperty('--topic-color', 'var(--cyan)');
  const name = tag('button', cameraLayer.title, 'layer-name');
  name.type = 'button';
  name.setAttribute('aria-label', 'Show traffic camera locations');
  name.addEventListener('click', showCameraLocations);
  const toggle = layerSwitch(cameraLayer.title, () => setCameraVisibility(!camerasVisible));
  toggle.setAttribute('aria-pressed', String(camerasVisible));
  row.append(name, toggle);
  return row;
}

const activeCount = () => active.size + Number(Boolean(cameraMap && camerasVisible));

function renderCatalog() {
  const focus = document.activeElement;
  const focusedLayer = focus?.closest('.layer-row')?.dataset.layer;
  const focusedControl = focus?.matches(heatControl) ? heatControl
    : focus?.matches('.switch') ? '.switch' : focus?.matches('.live-status-dot') ? '.live-status-dot' : '.layer-name';
  const terms = $('layer-search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (directory) {
    drawDatasetDirectory($('layer-list'), datasets, terms, showDataset);
    return;
  }
  const entries = [...layers.values()];
  if (cameraMap) entries.push(cameraLayer);
  if (filter === 'live') entries.push(...officialConditionsLinks);
  const matching = entries.filter(layer => {
    if (filter === 'active' && !(layer === cameraLayer ? camerasVisible : active.has(layer.id))) return false;
    if (filter === 'live' && layer !== cameraLayer && !layer.officialLink && !(layer.live && (layer.heat || layer.metroLive))) return false;
    if (filter === 'history' && !layer.archive) return false;
    const haystack = `${layer.title} ${layer.topic} ${layer.keywords}`.toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
  const list = $('layer-list');
  list.replaceChildren();
  $('active-count').textContent = activeCount();
  if (!matching.length) {
    if (entries.length) list.append(tag('p', filter === 'active' && !terms.length ? 'Turn on a layer to see it here.' : 'No layers match your search.', 'empty'));
    if (focusedLayer) $('layer-search').focus({ preventScroll: true });
    return;
  }
  if (!terms.length && filter === 'all' && activeCount()) {
    const current = tag('div', null, 'on-map');
    const onMap = activeLayers();
    if (cameraMap && camerasVisible) onMap.push(cameraLayer);
    current.append(tag('h2', 'On map'), ...onMap.map(renderRow));
    list.append(current);
  }
  for (const topic of cityTopics) {
    const group = matching.filter(layer => layer.topic === topic);
    if (!group.length) continue;
    const details = tag('details', null, 'topic');
    details.open = terms.length > 0 || filter !== 'all' || openTopics.has(topic);
    details.addEventListener('toggle', () => {
      if (terms.length || filter !== 'all') return;
      if (details.open) openTopics.add(topic);
      else openTopics.delete(topic);
    });
    const title = tag('summary');
    const dot = tag('i', null, 'topic-dot');
    dot.style.setProperty('--topic-color', topicColors[topic]);
    title.append(dot, tag('span', topic), tag('span', group.length, 'topic-count'));
    details.append(title, ...group.map(renderRow));
    list.append(details);
  }
  if (focusedLayer) {
    const replacement = [...list.querySelectorAll(`[data-layer="${CSS.escape(focusedLayer)}"] ${focusedControl}`)].find(element => element.getClientRects().length);
    (replacement ?? $('layer-search')).focus({ preventScroll: true });
  }
}

function updateRow(layer) {
  const rows = $('layer-list').querySelectorAll(`[data-layer="${CSS.escape(layer.id)}"]`);
  for (const row of rows) refreshStatus(layer, row);
  $('active-count').textContent = activeCount();
}

function printable(value) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return number.format(value);
  return typeof value === 'string' ? value : '';
}

function guessName(layer, properties) {
  const best = ['sensor_description', 'sensorlocation', 'name', 'maplabel', 'feature_name', 'featurenam', 'common_name', 'com_name', 'description', 'roadsegmentdescription', 'street_name', 'streetname', 'location_name', 'countlinename', 'propertyname', 'site_name', 'sitename', 'asset_desc', 'reserve_name', 'address', 'suburb'];
  for (const key of best) {
    if (typeof properties[key] === 'string' && properties[key].trim()) return properties[key];
  }
  if (properties.kerbsideid) return `Bay ${properties.kerbsideid}`;
  if (properties.block_id) return `Block ${properties.block_id}`;
  if (properties.structure_id) return `Building ${properties.structure_id}`;
  return layer.title;
}

function addFact(list, name, value) {
  if (value == null || value === '') return;
  const row = tag('div', null, 'fact');
  row.append(tag('dt', name), tag('dd', value));
  list.append(row);
}

function renderTramHeading({ route, destination }) {
  $('detail-title').textContent = route || 'Tram';
  $('detail-topic').textContent = destination ? `Towards ${destination}` : '';
  $('detail-topic').hidden = !destination;
}

function renderDetails() {
  if (!selection) return;
  cancelDatasetRecords?.();
  cancelDatasetRecords = null;
  departuresView?.close();
  departuresView = null;
  const { layer, feature } = selection;
  const properties = feature?.properties ?? {};
  const state = active.get(layer.id);
  const isTram = Boolean(feature && layer.mode === 'tram');
  const topic = $('detail-topic');
  topic.classList.toggle('tram-destination', isTram);
  if (isTram) renderTramHeading(properties);
  else {
    topic.hidden = false;
    topic.textContent = feature ? layer.title : layer.topic;
    $('detail-title').textContent = feature ? guessName(layer, properties) : layer.title;
  }
  const tramType = isTram && ![properties.route, properties.destination, layer.title].includes(properties.name)
    ? properties.name : null;
  detailPanel.style.setProperty('--detail-accent', colorFor(layer));
  const body = $('detail-body');
  body.replaceChildren();
  if (!feature || !layer.mode) vehicleTrip?.clear();
  if (selection.dataset) {
    cancelDatasetRecords = drawDatasetDetails(body, selection.dataset, city, {
      formatDate,
      showLayer(choice) {
        if (!cityBoundary) return;
        const layer = layers.get(choice.id);
        if (!layer) {
          report('That map layer is no longer listed by the City. Refresh the catalog.');
          return;
        }
        if (!active.has(layer.id)) {
          if (isSensorHeat(layer)) toggleHeat(layer);
          else toggleLayer(layer, true);
        }
        showDetails(layer, null, lastFocus);
      },
    });
    return;
  }
  const pending = timetablePending(layer);
  if (pending) {
    if (tramType) body.append(tag('h3', tramType, 'tram-type'));
    body.append(tag('p', timetable.message, 'vehicle-timetable-status'));
  } else if (feature && layer.mode) {
    vehicleTrip ??= createVehicleTripView(map, { tag, link, fit: fitVehicleRoute, formatTime: value => formatDate(value, true) });
    const vehicles = new Set(Object.values(transportModes).map(mode => drawKey(mode.id, 'point')));
    const before = map.getStyle().layers.find(({ id }) => id === railSceneId || vehicles.has(id))?.id;
    body.append(vehicleTrip.show(layer, properties, before, isTram ? { renderHeading: renderTramHeading, type: tramType } : null));
  }
  if (feature && !pending && vehicleModelZoom(layer) && properties.atlasStatus === 'current' && !reduceMotion.matches) {
    body.append(tag('p', 'Position between reports is estimated.'));
  }
  if (feature && layer.id === 'aircraft' && !reduceMotion.matches && properties.atlasStatus === 'current' &&
      Number.isFinite(properties.speed) && properties.speed > 0 && Number.isFinite(properties.track)) {
    body.append(tag('p', 'Motion between observations is estimated from reported ground speed and track.'));
  }
  if (layer.metroLive) {
    const message = feature ? {
      'no-report': 'No current report for this feature', stale: 'Last reported · Delayed', unknown: 'Observation time unavailable',
    }[properties.atlasStatus] : metroStatus(state, layer.sceneOnly, scene);
    if (!pending && message && message !== 'Up to date') body.append(tag('p', message, 'delay'));
  } else if (properties.atlasStale) {
    body.append(tag('p', properties.atlasStatus === 'Time unavailable' ? 'Observation time unavailable' : 'Delayed reading', 'delay'));
  }
  if (properties.pedestrians != null) body.append(tag('p', `${number.format(properties.pedestrians)} pedestrians`, 'featured-value'));
  if (properties.atlasStatus && properties.kerbsideid) body.append(tag('p', properties.atlasStatus === 'Present' ? 'Occupied' : properties.atlasStatus, 'featured-value'));
  if (properties.atlasValue != null) body.append(tag('p', [printable(properties.atlasValue), properties.atlasValueLabel].filter(Boolean).join(' '), 'featured-value'));
  if (!feature && layer.description) body.append(tag('p', layer.description));
  if (layer.forecast) drawForecastDetails(body, layer, properties, state);
  if (state?.error && !layer.metroLive) body.append(tag('p', layer.metro || layer.attachment || layer.rasters ? 'The local dataset file could not load. Use Refresh to try again.' : 'The City API could not load this layer. Use Refresh to try again.'));

  const facts = tag('dl', null, 'facts');
  const coverage = state?.result?.coverage;
  const pilot = state?.result?.pilot;
  if (!feature && coverage) {
    const rate = coverage.total ? Math.round(state.count / coverage.total * 100) : 0;
    addFact(facts, 'Address match coverage', `${number.format(state.count)} of ${number.format(coverage.total)} latest permits (${rate}%)`);
    addFact(facts, 'Ambiguous addresses', number.format(coverage.ambiguous));
    addFact(facts, 'Unmatched addresses', number.format(coverage.unmatched));
    if (coverage.matched > state.count) addFact(facts, 'Matches outside scope', number.format(coverage.matched - state.count));
  }
  if (pilot) {
    body.append(tag('p', pilot.description));
    addFact(facts, 'Survey area', pilot.scope);
  }
  addFact(facts, 'Observation time', formatDate(properties.atlasObserved, true));
  if (layer.metroLive) {
    addFact(facts, 'Coverage', layer.scope);
    addFact(facts, 'Published', formatDate(feature ? properties.atlasPublished : state?.result?.publishedAt, true));
    addFact(facts, 'Starts', formatDate(properties.startsAt, true));
    addFact(facts, 'Ends', formatDate(properties.endsAt, true));
    addFact(facts, 'Next update due', formatDate(properties.nextUpdateAt, true));
    addFact(facts, 'Work schedule', properties.validity);
  }
  addFact(facts, 'Building capture date', formatDate(properties.date_captured));
  const roofHeight = properties.atlasRoofHeight ?? properties.roof_height;
  if (Number.isFinite(roofHeight)) addFact(facts, 'Roof above ground', `${number.format(roofHeight)} m`);
  if (properties.atlasBaseHeight > 0) addFact(facts, 'Base above ground', `${number.format(properties.atlasBaseHeight)} m`);
  addFact(facts, 'Height basis', properties.atlasHeightMethod);
  addFact(facts, 'Footprint source', properties.atlasBuildingProvider);
  addFact(facts, 'Completion year', properties.atlasCompletionYear);
  addFact(facts, 'Development reference', properties.atlasDevelopmentKey);
  addFact(facts, 'Reporting window', properties.minute_readings != null ? `Last published hour · ${properties.minute_readings} minute readings` : null);
  const firstReading = properties.atlasPeriodStart || properties.start_reading;
  const lastReading = properties.atlasObserved || properties.end_reading;
  const recordedPeriod = firstReading && lastReading ? `${formatDate(firstReading)} – ${formatDate(lastReading)}` : formatDate(firstReading);
  addFact(facts, 'Data period', properties.atlasPeriod || layer.period || recordedPeriod || (layer.archive ? 'Historical dataset' : ''));
  addFact(facts, 'Latest in layer', !feature && state?.result?.latest ? formatDate(state.result.latest, String(state.result.latest).includes('T')) : null);
  addFact(facts, 'Source modified', formatDate(layer.modified));
  addFact(facts, 'Source processing', formatDate(layer.processed, true));
  addFact(facts, 'Update frequency', layer.cadence);
  addFact(facts, 'Source records here', properties.atlasRecordCount != null ? printable(properties.atlasRecordCount) : null);
  if (feature) {
    const knownFields = new Map(layer.fields.map(field => [field.name, field.label]));
    if (layer.mode) {
      knownFields.delete('route');
      knownFields.delete('destination');
    }
    const exclusions = /^(atlas|location$|geo|lat$|lon$|latitude$|longitude$|lastupdated$|status_description$|observation$|pedestrians$|minute_readings$|recordid$)/i;
    const fields = Object.entries(properties).filter(([key, value]) => !exclusions.test(key) && printable(value) &&
      (!layer.metroLive || knownFields.has(key))).slice(0, 16);
    for (const [key, value] of fields) addFact(facts, knownFields.get(key) || key.replaceAll('_', ' '), printable(value).slice(0, 500));
  }
  if (facts.childElementCount) body.append(facts);
  if (feature && Array.isArray(properties.readings)) {
    const measurements = tag('section', null, 'metro-reading-details');
    measurements.append(tag('h3', layer.readingsTitle ?? 'Hourly measurements'));
    for (const reading of properties.readings) {
      const row = tag('div', null, 'metro-reading');
      const value = `${reading.label ?? reading.pollutant} · ${number.format(reading.value)}${reading.unit ? ` ${reading.unit}` : ''}`;
      const when = formatDate(reading.observedAt, true);
      row.append(tag('strong', value), tag('span', [reading.status === 'stale' && 'Delayed', reading.provisional && 'Provisional', when]
        .filter(Boolean).join(' · ')));
      measurements.append(row);
    }
    if (!properties.readings.length) measurements.append(tag('p', 'No hourly readings reported for this station.'));
    body.append(measurements);
  }
  if (feature && layer.id === 'metro-transport') {
    const section = tag('section', null, 'departures');
    body.append(section);
    departuresView = drawDepartures(section, properties, { tag, link, formatTime: format => formatDate(format, true), transportModes,
      timetableMessage: timetable.message || null });
  }
  if (pilot) {
    const view = tag('button', 'Go to survey area', 'record-control');
    view.type = 'button';
    view.onclick = () => focusBounds(pilot.bounds);
    body.append(view);
  }
  if (feature && layer.join && properties.atlasMatch) {
    const records = tag('button', 'Show source records', 'record-control');
    records.type = 'button';
    const results = tag('div', null, 'record-results');
    results.setAttribute('role', 'status');
    records.addEventListener('click', async () => {
      records.disabled = true;
      results.textContent = 'Loading records…';
      try {
        const entries = await city.loadFeatureRecords(layer, feature);
        results.replaceChildren(tag('p', entries.length ? `${entries.length} source records` : 'No source records returned.'));
        for (const [index, entry] of entries.entries()) {
          const item = tag('details', null, 'record-item');
          const list = tag('dl', null, 'facts');
          for (const [key, value] of Object.entries(entry)) addFact(list, layer.fields.find(field => field.name === key)?.label || key.replaceAll('_', ' '), printable(value).slice(0, 280));
          item.append(tag('summary', `Record ${index + 1}`), list);
          results.append(item);
        }
      } catch {
        records.disabled = false;
        results.textContent = 'Source records are unavailable. Try again.';
      }
    });
    body.append(records, results);
  }
  if (!feature && layer.id === suburbLayerId && state?.result?.collection.features.length) {
    appendSuburbFinder(body, layer, state.result.collection.features);
  } else if (!feature && state?.result?.collection.features.length) {
    const features = tag('ul', null, 'feature-list');
    const names = new Set();
    for (const entry of state.result.collection.features) {
      const title = guessName(layer, entry.properties);
      if (names.size >= 9) break;
      if (names.has(title)) continue;
      names.add(title);
      const row = tag('li');
      const button = tag('button');
      button.type = 'button';
      button.append(tag('i', null, 'legend-dot'), tag('span', title));
      button.addEventListener('click', () => showDetails(layer, entry, lastFocus, true));
      row.append(button);
      features.append(row);
    }
    body.append(features);
  }
  const links = tag('div', null, 'detail-links');
  links.append(link(layer.attribution ?? 'City of Melbourne', layer.sourceUrl ?? `${catalogRoot}${encodeURIComponent(layer.sourceId ?? layer.id)}/`));
  if (layer.relatedLink) links.append(link(layer.relatedLink.label, layer.relatedLink.url));
  if (layer.permits && properties.recordid) {
    links.append(link('Open permit record', `https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets/${layer.id}/records/${encodeURIComponent(properties.recordid)}`));
  }
  if (layer.license) {
    let license;
    try { license = new URL(layer.licenseUrl); } catch { /* Use the license label. */ }
    links.append(license?.protocol === 'https:' ? link(layer.license, license.href) : tag('span', layer.license));
  }
  body.append(links);
}

function mapForecastLocation() {
  const { lng, lat } = map.getCenter();
  return { lon: lng.toFixed(3), lat: lat.toFixed(3) };
}

function drawForecastDetails(body, layer, properties, state) {
  const button = tag('button', 'Forecast at map centre', 'record-control');
  button.type = 'button';
  button.onclick = () => {
    state?.controller?.abort();
    active.set(layer.id, { forecastLocation: mapForecastLocation() });
    removeLayer(layer.id);
    selection = { layer, feature: null };
    void refreshLayer(layer);
    renderDetails();
    $('detail-title').focus({ preventScroll: true });
  };
  body.append(button);
  const feature = state?.result?.collection.features[0];
  const forecasts = properties.forecast ?? feature?.properties.forecast;
  if (!forecasts?.length) return;
  const forecast = tag('ul', null, 'departure-list');
  for (const { validAt, temperature, precipitation, wind } of forecasts) {
    const item = tag('li');
    item.append(tag('strong', `Valid ${formatDate(validAt, true)}`));
    if (temperature) item.append(tag('span', `Temperature ${temperature}`));
    if (wind) item.append(tag('span', `Wind ${wind}`));
    if (precipitation) item.append(tag('span', `Rain chance in preceding hour ${precipitation}`));
    forecast.append(item);
  }
  body.append(forecast);
}

function appendSuburbFinder(body, layer, features) {
  const form = tag('form', null, 'record-query');
  const input = tag('input');
  input.type = 'search';
  input.placeholder = 'Find a suburb';
  input.setAttribute('aria-label', 'Find a suburb');
  input.setAttribute('list', 'metro-suburb-names');
  const list = tag('datalist');
  list.id = 'metro-suburb-names';
  const localityNames = [...new Set(features.map(feature => feature.properties.name))];
  list.append(...localityNames.map(name => new Option(name, name)));
  const go = tag('button', 'Go', 'record-control');
  go.type = 'submit';
  const status = tag('p', null, 'record-results');
  status.setAttribute('role', 'status');
  status.hidden = true;
  form.append(input, list, go);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const query = input.value.trim().toLowerCase();
    const name = localityNames.find(value => value.toLowerCase() === query);
    if (!name) {
      status.textContent = 'Choose a suburb from the suggestions.';
      status.hidden = false;
      return;
    }
    const matches = features.filter(feature => feature.properties.name === name);
    const [west, south, east, north] = globalThis.turf.bbox(emptyCollection(matches));
    if (mobile.matches) {
      setLayerPanel(false);
      closeDetails();
    } else if (matches.length === 1) showDetails(layer, matches[0]);
    focusBounds([[west, south], [east, north]]);
    $('announcement').textContent = `Map moved to ${name}`;
  });
  body.append(form, status);
}

function showDataset(dataset, origin) {
  const previous = selection?.layer;
  selection = { dataset, layer: { id: `catalog-${dataset.id}`, title: dataset.title, topic: dataset.theme || 'City catalog' }, feature: null };
  lastFocus = origin;
  detailPanel.hidden = false;
  renderDetails();
  if (previous) updateRow(previous);
  $('detail-title').focus({ preventScroll: true });
}

function showDetails(layer, feature, origin, fly = false) {
  const previous = selection?.layer;
  if (feature && vehicleModelZoom(layer) && railScene) feature = railScene.feature(layer, feature);
  selection = { layer, feature };
  if (origin) lastFocus = origin.isConnected ? origin : document.activeElement;
  detailPanel.hidden = false;
  renderDetails();
  if (previous) updateRow(previous);
  updateRow(layer);
  $('detail-title').focus({ preventScroll: true });
  if (fly && feature?.geometry) {
    const center = globalThis.turf.center(feature).geometry.coordinates;
    const altitude = feature.geometry.coordinates?.[2];
    const zoom = layer.sceneOnly ? Math.min(map.getZoom(), 14 - Math.log2(Math.max(1, altitude / 700))) : Math.max(map.getZoom(), 15);
    map.easeTo({ center, zoom, duration: reduceMotion.matches ? 0 : 420 });
  }
}

function closeDetails({ restoreFocus = true } = {}) {
  vehicleTrip?.clear();
  departuresView?.close();
  departuresView = null;
  const previous = selection?.layer;
  selection = null;
  cancelDatasetRecords?.();
  cancelDatasetRecords = null;
  $('detail-body').replaceChildren();
  detailPanel.hidden = true;
  if (previous) updateRow(previous);
  if (restoreFocus) (lastFocus?.isConnected ? lastFocus : $('layer-toggle')).focus({ preventScroll: true });
}

const sourceKey = id => `city-data-${id}`;
const drawKey = (id, kind) => `${sourceKey(id)}-${kind}`;
const railSceneId = 'mini-melb-rail-3d';
const railModelZoom = 16;
const vehicleModelZoom = layer => layer?.railModel ? railModelZoom : layer?.modelMinZoom;
const heatKey = id => `city-heat-${id}`;
const readingKey = id => drawKey(id, 'reading');
const sensorHeatColors = [
  [0, 'rgba(42,126,133,0)'], [.13, 'rgba(42,126,133,.65)'], [.32, '#26a49b'],
  [.55, '#4adabc'], [.78, '#87f0cc'], [1, '#e0ffdc'],
];
const otherHeatColors = [
  [0, 'rgba(88,201,244,0)'], [.13, 'rgba(101,207,233,.65)'], [.32, '#8f87ff'],
  [.55, '#fe629f'], [.78, '#ff976c'], [1, '#fff2ae'],
];
const heatColors = layer => isSensorHeat(layer) ? sensorHeatColors : otherHeatColors;

function removeHeat(id) {
  if (map?.getLayer(readingKey(id))) map.removeLayer(readingKey(id));
  if (map?.getLayer(heatKey(id))) map.removeLayer(heatKey(id));
  if (map?.getSource(heatKey(id))) map.removeSource(heatKey(id));
}

function addReadingBadge(id, outline, accent) {
  if (map.hasImage(id)) return;
  const canvas = document.createElement('canvas');
  canvas.width = 68;
  canvas.height = 52;
  const context = canvas.getContext('2d');
  context.scale(2, 2);
  const badge = new Path2D('M 6 1 H 32.5 V 19.5 L 28 24 H 1.5 V 5.5 Z');
  context.fillStyle = '#211a36';
  context.fill(badge);
  context.strokeStyle = outline;
  context.stroke(badge);
  context.strokeStyle = accent;
  context.stroke(new Path2D('M 1.5 19 V 5.5 L 6 1 H 10'));
  map.addImage(id, context.getImageData(0, 0, canvas.width, canvas.height), {
    pixelRatio: 2,
    stretchX: [[28, 44]],
    stretchY: [[20, 30]],
    content: [16, 10, 52, 38],
  });
}

function putReadingLabels(layer) {
  const id = readingKey(layer.id);
  if (map.getLayer(id)) return;
  addReadingBadge('reading-badge', '#88627b', '#ff928a');
  addReadingBadge('delayed-reading-badge', '#8c685a', '#ffcb8b');
  const stale = ['==', ['get', 'atlasStale'], true];
  const value = ['number-format', ['get', 'atlasValue'], { locale: 'en-AU', 'max-fraction-digits': 1 }];
  map.addLayer({
    id, source: sourceKey(layer.id), type: 'symbol',
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['has', 'atlasValue']],
    layout: {
      'icon-image': ['case', stale, 'delayed-reading-badge', 'reading-badge'],
      'icon-text-fit': 'both',
      'icon-pitch-alignment': 'viewport',
      'icon-rotation-alignment': 'viewport',
      'text-field': ['format', value, {}, ' ', {}, ['get', 'atlasValueLabel'], { 'font-scale': .74, 'text-color': '#e3cbdc' }],
      'text-font': ['Noto Sans Bold'],
      'text-size': 16,
      'text-variable-anchor': ['bottom', 'top', 'left', 'right'],
      'text-radial-offset': .85,
      'text-padding': 8,
      'text-pitch-alignment': 'viewport',
      'text-rotation-alignment': 'viewport',
      'symbol-sort-key': ['case', stale, 1, 0],
    },
    paint: {
      'text-color': ['case', stale, '#ffcb8b', '#fff0e8'],
    },
  });
}

function putHeat(layer) {
  const key = heatKey(layer.id);
  const point = drawKey(layer.id, 'point');
  const state = active.get(layer.id);
  if (!state?.result || !heatEnabled.has(layer.id)) {
    removeHeat(layer.id);
    if (map?.getLayer(point)) map.setPaintProperty(point, 'circle-opacity', .95);
    return;
  }
  const features = state.result.collection.features.flatMap(feature => {
    const weight = heatWeight(layer, feature.properties);
    if (weight <= 0) return [];
    const geometry = feature.geometry.type === 'Point' ? feature.geometry : globalThis.turf.center(feature).geometry;
    return [{ type: 'Feature', geometry, properties: { heat: Math.min(1, weight / layer.heat.maxWeight) } }];
  });
  state.heatCount = features.length;
  const collection = emptyCollection(features);
  if (map.getSource(key)) map.getSource(key).setData(collection);
  else {
    const isDensity = layer.heat.maxWeight === 1 && !layer.liveFeed?.metric;
    const styleLayers = map.getStyle().layers;
    const otherHeat = isSensorHeat(layer) && styleLayers.find(({ id }) => id.startsWith('city-heat-'));
    const firstFeature = styleLayers.find(({ id }) => /^city-data-.*-(area|line|point)$/.test(id));
    map.addSource(key, { type: 'geojson', data: collection });
    map.addLayer({ id: key, type: 'heatmap', source: key, paint: {
      'heatmap-weight': ['get', 'heat'],
      'heatmap-intensity': isDensity ? ['interpolate', ['linear'], ['zoom'], 10, .7, 14, .56, 18, .32]
        : ['interpolate', ['linear'], ['zoom'], 10, 1.4, 14, 2.2, 18, 1.1],
      'heatmap-radius': isDensity ? ['interpolate', ['linear'], ['zoom'], 10, 10, 14, 20, 18, 30]
        : ['interpolate', ['linear'], ['zoom'], 10, 12, 14, 33, 18, 52],
      'heatmap-opacity': isDensity ? .7 : .86,
      'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], ...heatColors(layer).flat()],
    } }, otherHeat?.id ?? firstFeature?.id ?? 'council-outline');
  }
  if (isSensorHeat(layer)) putReadingLabels(layer);
  else map.setPaintProperty(point, 'circle-opacity', .45);
}

function renderHeatLegend() {
  const current = activeLayers().filter(layer => heatEnabled.has(layer.id));
  const items = current.map(layer => {
    const item = tag('div', null, 'heat-legend-item');
    const state = active.get(layer.id);
    const button = tag('button', layer.heat.title);
    button.type = 'button';
    button.addEventListener('click', () => showDetails(layer, null, button));
    item.append(button, tag('p', layer.heat.measure));
    const time = state?.result?.latest;
    const features = state?.result?.collection.features ?? [];
    const delayed = features.filter(feature => feature.properties.atlasStale).length;
    const allDelayed = delayed > 0 && delayed === features.length;
    if (time) {
      const freshness = layer.live && liveFreshness(time, layer.liveFeed.staleMinutes);
      const late = allDelayed || freshness === 'delayed';
      const label = freshness === 'unknown' ? 'Observation time unavailable'
        : `${late ? 'Delayed · ' : 'Latest · '}${formatDate(time, true)}`;
      item.append(tag('p', label, late || freshness === 'unknown' ? 'late' : ''));
    }
    if (delayed > 0 && !allDelayed) item.append(tag('p', `${number.format(delayed)} delayed readings`, 'late'));
    if (state?.partial) item.append(tag('p', 'Limited at this zoom · zoom in for more records', 'late'));
    if (state?.loading) item.append(tag('p', 'Loading readings…'));
    else if (state?.error) item.append(tag('p', 'Feed unavailable', 'late'));
    else if (state?.heatCount === 0) item.append(tag('p', 'No readings to plot in this view', 'late'));
    const scale = tag('div', null, 'heat-scale');
    const ramp = tag('i');
    const colors = heatColors(layer).slice(1).map(([, color]) => color);
    ramp.style.backgroundImage = `linear-gradient(90deg, ${colors.join(', ')})`;
    scale.append(tag('span', 'Low'), ramp, tag('span', 'High'));
    item.append(scale);
    return item;
  });
  if (active.has('freeway-congestion')) {
    const item = tag('div', null, 'heat-legend-item');
    const button = tag('button', 'Freeway delay');
    button.type = 'button';
    button.onclick = () => showDetails(layers.get('freeway-congestion'), null, button);
    const scale = tag('ul', null, 'traffic-legend');
    const bands = [...congestionBands, { label: 'Delay unavailable', color: '#a696b5' }, { label: 'Last reported', color: '#937b9e' }];
    for (const { label, color } of bands) {
      const row = tag('li');
      row.style.setProperty('--topic-color', color);
      row.append(tag('i', null, 'legend-dot'), tag('span', label));
      scale.append(row);
    }
    item.append(button, scale);
    items.push(item);
  }
  if (scene && active.has('aircraft')) {
    const layer = layers.get('aircraft');
    const item = tag('div', null, 'heat-legend-item');
    const button = tag('button', layer.title);
    button.type = 'button';
    button.onclick = () => showDetails(layer, null, button);
    const credits = tag('p');
    credits.append(link(layer.attribution, layer.sourceUrl), ' · ', link(layer.license, layer.licenseUrl));
    item.append(button, credits);
    items.push(item);
  }
  $('heat-legend').hidden = !items.length;
  $('heat-legend-items').replaceChildren(...items);
}

function enableHeat(layer) {
  for (const id of heatEnabled) {
    if (id === layer.id) continue;
    const previous = layers.get(id);
    if (!previous || isSensorHeat(previous) !== isSensorHeat(layer)) continue;
    heatEnabled.delete(id);
    if (active.get(id)?.heatOnly) toggleLayer(previous, false);
    else if (active.has(id)) {
      putHeat(previous);
      updateRow(previous);
    }
  }
  heatEnabled.add(layer.id);
}

function toggleHeat(layer) {
  const enabled = active.has(layer.id) && heatEnabled.has(layer.id);
  if (enabled) {
    heatEnabled.delete(layer.id);
    if (active.get(layer.id)?.heatOnly) toggleLayer(layer, false);
  } else {
    enableHeat(layer);
    if (!active.has(layer.id)) toggleLayer(layer, true, { heatOnly: isSensorHeat(layer) || isLiveView() });
  }
  if (map?.getSource(sourceKey(layer.id))) putHeat(layer);
  updateRow(layer);
  renderHeatLegend();
}

function removeLayer(id) {
  if (id === 'aircraft') {
    scene?.setAircraft([]);
    if ($('map-message').dataset.source === 'aircraft') report('');
  }
  const layer = layers.get(id);
  if (vehicleModelZoom(layer)) railScene?.setVehicles(layer, []);
  removeHeat(id);
  if (id === 'citywide-aerial-2018' && $('map-message').dataset.source === 'aerial') report('');
  for (const image of map.getStyle().layers.filter(item => item.id.startsWith(`${sourceKey(id)}-raster-`))) {
    map.removeLayer(image.id);
    map.removeSource(image.id);
  }
  for (const kind of drawKinds) {
    if (map.getLayer(drawKey(id, kind))) map.removeLayer(drawKey(id, kind));
  }
  if (map.getSource(sourceKey(id))) map.removeSource(sourceKey(id));
}

function putRasters(layer, rasters) {
  rasters.forEach((image, index) => {
    const key = `${sourceKey(layer.id)}-raster-${index}`;
    if (map.getLayer(key)) return;
    if (image.tiles) map.addSource(key, { type: 'raster', tiles: image.tiles, bounds: image.bounds, tileSize: 256, minzoom: 10, maxzoom: 21 });
    else map.addSource(key, { type: 'image', url: `./attachments/${image.file}`, coordinates: image.coordinates });
    const before = map.getLayer('mini-melb-osm-3d') ? 'mini-melb-osm-3d' : 'water-labels';
    map.addLayer({ id: key, type: 'raster', source: key, paint: { 'raster-opacity': image.opacity ?? .65, 'raster-fade-duration': 0 } }, before);
  });
}

function putRailVehicles(layer, features) {
  const minZoom = vehicleModelZoom(layer);
  if (!minZoom) return;
  if (railScene) {
    const point = drawKey(layer.id, 'point');
    if (map.getLayoutProperty(point, 'visibility') !== 'none') map.setLayoutProperty(point, 'visibility', 'none');
    railScene.setVehicles(layer, features);
  } else if (features.length && !railSceneOpening) {
    railSceneOpening = import('./rail-scene.mjs').then(({ openRailScene }) => {
      railScene = openRailScene(map, { id: railSceneId, minZoom: railModelZoom, reduceMotion });
      for (const activeLayer of activeLayers()) {
        const collection = active.get(activeLayer.id)?.result?.collection;
        if (collection) putRailVehicles(activeLayer, collection.features);
      }
    }).catch(error => console.warn(error.message)).finally(() => { railSceneOpening = null; });
  }
}

function putLayer(layer, data) {
  if (layer.sceneOnly) {
    scene?.setAircraft(data.features);
    return;
  }
  const source = sourceKey(layer.id);
  if (map.getSource(source)) {
    if (!railScene || !vehicleModelZoom(layer)) map.getSource(source).setData(data);
    putRailVehicles(layer, data.features);
    return;
  }
  const attribution = layer.metro || layer.metroLive ? `<a href="${layer.attributionUrl ?? layer.sourceUrl}">${layer.attribution}</a>` : undefined;
  map.addSource(source, { type: 'geojson', data, attribution });
  if (isSensorHeat(layer)) return;
  const color = colorFor(layer);
  const paint = ['case', ['==', ['get', 'atlasStale'], true], '#ffcb8b', color];
  const freewayPaint = ['case', ['==', ['get', 'atlasStale'], true], '#937b9e',
    ['==', ['typeof', ['get', 'delay']], 'number'],
    ['step', ['number', ['get', 'delay'], 0], congestionBands[0].color,
      ...congestionBands.slice(1).flatMap(band => [band.minimum, band.color])], '#a696b5'];
  const before = map.getLayer('council-outline') ? 'council-outline' : undefined;
  if (!layer.boundariesOnly) map.addLayer({ id: drawKey(layer.id, 'area'), source, type: 'fill',
    filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': color, 'fill-opacity': .26, 'fill-outline-color': color } }, before);
  map.addLayer({ id: drawKey(layer.id, 'line'), source, type: 'line',
    filter: ['==', ['geometry-type'], layer.boundariesOnly ? 'Polygon' : 'LineString'],
    paint: { 'line-color': layer.id === 'freeway-congestion' ? freewayPaint : paint,
      'line-width': ['interpolate', ['linear'], ['zoom'], 11, layer.metroLive ? 3 : 1, 17, layer.metroLive ? 6 : 3.5],
      ...(layer.boundariesOnly ? { 'line-opacity': .73, 'line-dasharray': [3, 2] } : {}) } }, before);
  const pointSymbol = livePointSymbol(map, layer.id, color);
  const point = layer.id === 'pedestrian-counting-system-past-hour-counts-per-minute'
    ? ['interpolate', ['linear'], ['to-number', ['get', 'pedestrians'], 0], 0, 4, 250, 7, 1300, 12]
    : ['interpolate', ['linear'], ['zoom'], 11, 2.6, 17, 6];
  map.addLayer({ id: drawKey(layer.id, 'point'), source, filter: ['==', ['geometry-type'], 'Point'],
    ...(pointSymbol ?? { type: 'circle', paint: { 'circle-color': paint, 'circle-radius': point,
      'circle-stroke-width': 1.2, 'circle-stroke-color': '#1c1429', 'circle-opacity': .95 } }) }, pointSymbol ? undefined : before);
  putRailVehicles(layer, data.features);
}

function viewportBounds(extent, padding = .1, minimum = [.001 * padding, .001 * padding]) {
  const bounds = map.getBounds();
  const [west, south, east, north] = extent;
  const width = bounds.getEast() - bounds.getWest();
  const height = bounds.getNorth() - bounds.getSouth();
  const x = Math.max(width * padding, minimum[0]);
  const y = Math.max(height * padding, minimum[1]);
  return [Math.max(west, bounds.getWest() - x), Math.max(south, bounds.getSouth() - y),
    Math.min(east, bounds.getEast() + x), Math.min(north, bounds.getNorth() + y)];
}

function featureInBounds(feature, [west, south, east, north]) {
  const [left, bottom, right, top] = globalThis.turf.bbox(feature);
  return left <= east && right >= west && bottom <= north && top >= south;
}

function liveKey(layer, feature) {
  if (layer.metroLive) return feature.id;
  const p = feature.properties;
  switch (layer.liveFeed.type) {
    case 'parking': return p.kerbsideid;
    case 'pedestrian':
    case 'pedestrian-hour': return p.location_id;
    case 'climate': return p.device_id || p.sensorlocation || JSON.stringify(feature.geometry);
    case 'soil': return p.site_id;
    case 'transport': return p.sensorid == null ? null : `${p.sensorid}/${p.countlineid ?? ''}/${p.countlinedirection ?? ''}`;
  }
}

function reconcileLiveSelection(layer, result) {
  if (!layer.live || selection?.layer.id !== layer.id || !selection.feature) return;
  const previous = selection.feature;
  const key = liveKey(layer, previous);
  const update = key != null && result.collection.features.find(feature => liveKey(layer, feature) === key);
  if (update) {
    selection = { layer, feature: vehicleModelZoom(layer) && railScene ? railScene.feature(layer, update) : update };
  } else {
    if (vehicleModelZoom(layer) && !featureInBounds(previous, viewportBounds(metroExtent, 0))) return;
    const properties = { ...previous.properties, atlasStale: true };
    if (layer.metroLive) properties.atlasStatus = 'no-report';
    if (layer.id === 'on-street-parking-bay-sensors') properties.atlasStatus = 'Unknown';
    selection = { layer, feature: { ...previous, properties } };
  }
  renderDetails();
}

function updateMetroViewport(layer, state) {
  if (!state.result) return;
  const bounds = viewportBounds(metroExtent, vehicleModelZoom(layer) ? 0 : .1);
  state.viewEmpty = !state.result.collection.features.some(feature => featureInBounds(feature, bounds));
  updateRow(layer);
}

async function refreshLayer(layer, { force = false } = {}) {
  const state = active.get(layer.id);
  if (!state || !cityBoundary || timetablePending(layer)) return;
  if (layer.sceneOnly && !scene) return;
  const large = layer.metro ? layer.viewport : !layer.join && !layer.attachment && !layer.rasters && !layer.pilot && !layer.permits && layer.count > 3000 && !layer.id.includes('past-hour-counts');
  const movingVehicle = Boolean(vehicleModelZoom(layer));
  const extent = layer.metro || layer.metroLive ? metroExtent : cityBounds;
  // At close zoom leave enough room for projection from a report outside the visible map.
  const bounds = movingVehicle ? viewportBounds(extent, .2, [.0102, .009])
    : large ? viewportBounds(extent) : extent;
  const region = movingVehicle || large ? bounds.map(value => value.toFixed(4)).join(',') : 'all';
  if (!force && state.region === region && (!state.error || layer.metroLive)) {
    if (layer.metroLive) updateMetroViewport(layer, state);
    return;
  }
  if (layer.metroLive && state.loading && (!movingVehicle || state.region === region)) return;
  state.controller?.abort();
  const controller = new AbortController();
  state.controller = controller;
  state.loading = true;
  state.error = null;
  state.region = region;
  state.requestedAt = Date.now();
  updateRow(layer);
  try {
    const result = bounds[0] >= bounds[2] || bounds[1] >= bounds[3]
      ? { collection: { type: 'FeatureCollection', features: [] }, partial: false }
      : layer.metroLive
        ? await loadMetroLiveLayer(layer.id, controller.signal,
          layer.forecast ? state.forecastLocation : movingVehicle ? { bbox: region } : undefined)
      : layer.metro
        ? await loadMetroLayer(layer, { bounds, signal: controller.signal, force })
        : await city.loadLayer(layer, {
          bounds, signal: controller.signal,
          intersectsCity: feature => (layer.id === 'municipal-boundary' || globalThis.turf.booleanIntersects(cityBoundary, feature)),
        });
    if (controller.signal.aborted || active.get(layer.id) !== state) return;
    state.result = result;
    state.count = result.collection.features.length;
    state.partial = result.partial;
    if (layer.metroLive) updateMetroViewport(layer, state);
    if (result.rasters) {
      if (force && layer.rasterTiles) removeLayer(layer.id);
      putRasters(layer, result.rasters);
    }
    else {
      putLayer(layer, result.collection);
      if (layer.heat) putHeat(layer);
    }
    reconcileLiveSelection(layer, result);
  } catch (error) {
    if (controller.signal.aborted) return;
    state.error = error.message;
    if (layer.live && state.result && (map.getSource(sourceKey(layer.id)) || layer.sceneOnly && scene)) {
      for (const feature of state.result.collection.features) {
        feature.properties.atlasStale = true;
        if (layer.metroLive) {
          feature.properties.atlasStatus = 'stale';
          for (const reading of feature.properties.readings ?? []) reading.status = 'stale';
        }
        if (layer.id === 'on-street-parking-bay-sensors') feature.properties.atlasStatus = 'Unknown';
      }
      putLayer(layer, state.result.collection);
      if (layer.heat) putHeat(layer);
      if (selection?.layer.id === layer.id && selection.feature) {
        selection.feature.properties.atlasStale = true;
        if (layer.metroLive) selection.feature.properties.atlasStatus = 'stale';
        if (layer.id === 'on-street-parking-bay-sensors') selection.feature.properties.atlasStatus = 'Unknown';
        renderDetails();
      }
    }
    console.warn(`${layer.id}: ${error.message}`);
  } finally {
    if (state.controller === controller && !controller.signal.aborted) {
      state.controller = null;
      state.loading = false;
      updateRow(layer);
      renderHeatLegend();
      if (selection?.layer.id === layer.id && !selection.feature) renderDetails();
    }
  }
}

function toggleLayer(layer, enabled, { heatOnly = false } = {}) {
  if (enabled && timetablePending(layer)) return;
  const movementHeat = isMovementHeat(layer);
  if (enabled) {
    if (movementHeat) enableHeat(layer);
    const state = { heatOnly: heatOnly || movementHeat, ...(layer.forecast ? { forecastLocation: mapForecastLocation() } : {}) };
    active.set(layer.id, state);
    if (layer.sceneOnly) void enableAircraft(layer, state);
    else void refreshLayer(layer);
  } else {
    if (movementHeat) heatEnabled.delete(layer.id);
    active.get(layer.id)?.controller?.abort();
    active.delete(layer.id);
    if (map?.getStyle()) removeLayer(layer.id);
    if (selection?.layer.id === layer.id) closeDetails();
    if (layer.sceneOnly) closeSceneIfIdle();
  }
  if (['all', 'active'].includes(filter) && !$('layer-search').value) renderCatalog();
  else updateRow(layer);
  renderHeatLegend();
  $('announcement').textContent = `${layer.title} ${enabled ? 'enabled' : 'disabled'}`;
}

async function refreshCatalog() {
  catalogRequest?.abort();
  const request = new AbortController();
  catalogRequest = request;
  try {
    const result = await city.loadCatalog(request.signal);
    if (request.signal.aborted) return;
    catalogSource = result.source;
    datasets = result.datasets;
    layers.clear();
    for (const layer of result.layers) layers.set(layer.id, layer);
    for (const layer of localLayers) layers.set(layer.id, layer);
    for (const id of active.keys()) {
      if (layers.has(id)) continue;
      active.get(id).controller?.abort();
      active.delete(id);
      if (map?.getStyle()) removeLayer(id);
      if (selection?.layer.id === id) closeDetails();
    }
    if (selection?.dataset) {
      const current = datasets.find(dataset => dataset.id === selection.dataset.id);
      if (current) {
        selection.dataset = current;
        selection.layer.title = current.title;
        selection.layer.topic = current.theme || 'City catalog';
        renderDetails();
      } else closeDetails();
    }
    updateCatalogHeading();
    connection(catalogSource === 'api' ? 'live' : 'loading', catalogSource === 'api' ? 'City API connected' : 'Saved City catalog');
    renderCatalog();
    renderHeatLegend();
    if (isLiveView() && !layerPanel.hidden) void refreshLiveReports();
  } catch (error) {
    if (request.signal.aborted) return;
    $('catalog-count').textContent = 'City layer catalog unavailable';
    connection('error', 'City API unavailable');
    console.warn(error.message);
  } finally {
    if (catalogRequest === request) catalogRequest = null;
  }
}

function updateCatalogHeading() {
  if (!catalogSource) return;
  const count = directory ? `${number.format(datasets.length)} City datasets`
    : isLiveView() ? `${number.format(liveLayers().length + Number(Boolean(cameraMap)))} live feeds`
      : `${number.format(layers.size - localLayers.length)} City layers · ${localLayers.length} metro layers`;
  $('catalog-count').textContent = `${count}${catalogSource === 'snapshot' ? ' · saved catalog' : ''}`;
}

function focusBounds(bounds) {
  if (!map) return;
  map.fitBounds(bounds, { padding: { top: mobile.matches ? 185 : 140, bottom: 120, left: mobile.matches ? 32 : 120, right: 65 },
    maxZoom: 17.3, duration: reduceMotion.matches ? 0 : 900,
    pitch: scene ? map.getPitch() : 0, bearing: scene ? map.getBearing() : 0 });
}

function fitVehicleRoute(data) {
  const [west, south, east, north] = globalThis.turf.bbox(data);
  const bounds = [Math.max(west, metroExtent[0]), Math.max(south, metroExtent[1]),
    Math.min(east, metroExtent[2]), Math.min(north, metroExtent[3])];
  if (bounds[0] > bounds[2] || bounds[1] > bounds[3]) return;
  const canvas = map.getCanvas();
  const panel = detailPanel.getBoundingClientRect();
  const padding = { top: 28, left: 28,
    bottom: mobile.matches ? Math.min(panel.height + 28, canvas.clientHeight * .7) : 45,
    right: mobile.matches ? 50 : Math.min(panel.width + 48, canvas.clientWidth * .65) };
  map.fitBounds(bounds, { padding, maxZoom: 16.5, pitch: map.getPitch(), bearing: map.getBearing(),
    duration: reduceMotion.matches ? 0 : 650 });
}

function setSceneWarning(message = '') {
  const tooltip = $('scene-warning-message');
  if (message === tooltip.textContent) return;
  const badge = $('scene-warning');
  const restoreFocus = !message && document.activeElement === badge;
  badge.hidden = !message;
  tooltip.textContent = message;
  $('scene-warning-announcement').textContent = message;
  if (!message) tooltip.hidePopover();
  if (restoreFocus) $('scene-toggle').focus();
}

function airspaceZoom() {
  return 11 + Math.log2(Math.max(320, map.getCanvas().clientHeight) / 650);
}

async function ensureScene() {
  if (scene) return scene;
  if (sceneOpening) return sceneOpening;
  if (!map || !cityBoundary) throw new Error('The map is still loading');
  sceneOpening = import('./scene-3d.mjs').then(({ openCityScene }) => {
    flatCamera = { pitch: map.getPitch(), bearing: map.getBearing() };
    scene = openCityScene(map, { boundary: cityBoundary, reduceMotion, onTileError(failed) {
      setSceneWarning(failed ? 'Some 3D data could not load. Toggle 3D to retry.' : '');
    } });
    atlas.dataset.view = '3d';
    return scene;
  }).finally(() => { sceneOpening = null; });
  return sceneOpening;
}

function closeSceneIfIdle() {
  if (!scene || buildingsOn || active.has('aircraft')) return;
  const pitch = map.getPitch();
  const bearing = map.getBearing();
  if (pitch !== flatCamera.pitch || bearing !== flatCamera.bearing) sceneAngles = { pitch, bearing };
  scene.close();
  scene = null;
  map.easeTo({ pitch: flatCamera.pitch, bearing: flatCamera.bearing, duration: reduceMotion.matches ? 0 : 600 });
  $('atlas').dataset.view = 'map';
}

async function enableAircraft(layer, state, { focusView = true } = {}) {
  const alreadyOpen = Boolean(scene);
  try {
    await ensureScene();
    if (active.get(layer.id) !== state) {
      closeSceneIfIdle();
      return;
    }
    if ($('map-message').dataset.source === 'aircraft') report('');
    if (focusView) {
      if (mobile.matches) setLayerPanel(false);
      map.easeTo({ ...(alreadyOpen ? {} : sceneAngles), zoom: Math.min(map.getZoom(), airspaceZoom()),
        duration: reduceMotion.matches ? 0 : 650 });
    }
    void refreshLayer(layer);
    renderHeatLegend();
  } catch (error) {
    if (active.get(layer.id) !== state) return;
    state.error = error.message;
    updateRow(layer);
    report('The 3D aircraft view could not load. Toggle Live aircraft to retry.', 'aircraft');
  }
}

async function toggleBuildings() {
  const button = $('scene-toggle');
  setSceneWarning();
  buildingsOn = !buildingsOn;
  if (!buildingsOn) {
    scene.hideBuildings();
    if (selection?.feature?.atlasBuilding) closeDetails();
    button.setAttribute('aria-pressed', 'false');
    $('announcement').textContent = '3D buildings and terrain hidden';
    closeSceneIfIdle();
    return;
  }
  button.disabled = true;
  try {
    await ensureScene();
    scene.showBuildings();
    if (mobile.matches) setLayerPanel(false);
    if (!active.has('aircraft') || map.getPitch() === 0) map.easeTo({ ...sceneAngles, zoom: Math.max(map.getZoom(), 14.25),
      duration: reduceMotion.matches ? 0 : 750 });
    button.setAttribute('aria-pressed', 'true');
    $('announcement').textContent = '3D buildings and terrain shown';
  } catch (error) {
    buildingsOn = false;
    scene?.hideBuildings();
    closeSceneIfIdle();
    setSceneWarning('The 3D buildings could not load. Try the 3D control again.');
    console.warn(error.message);
  } finally {
    button.disabled = false;
  }
}

function activeLayers() {
  return [...active.keys()].map(id => layers.get(id)).filter(Boolean);
}

function featureHits(point) {
  const ids = activeLayers().flatMap(({ id }) => [...drawKinds.map(kind => drawKey(id, kind)), readingKey(id)]).filter(id => map.getLayer(id));
  if (!ids.length) return [];
  const box = [[point.x - 4, point.y - 4], [point.x + 4, point.y + 4]];
  return map.queryRenderedFeatures(box, { layers: ids });
}

function tick() {
  $('clock').textContent = localTime.format(new Date());
}

async function start() {
  try {
    map = new maplibregl.Map({ container: 'map', style: basemap(), ...cityStart, maxBounds: metroBounds, minZoom: 8, maxZoom: 19,
      canvasContextAttributes: { antialias: true }, attributionControl: false, cooperativeGestures: false });
  } catch (error) {
    report('The map needs a browser with WebGL. City layers remain searchable.');
    await refreshCatalog();
    console.warn(error.message);
    return;
  }
  const sources = $('map-sources');
  const attribution = new maplibregl.AttributionControl({ compact: false, customAttribution: sources.innerHTML });
  sources.replaceChildren(attribution.onAdd(map));
  map.once('remove', () => attribution.onRemove());
  map.getCanvas().setAttribute('aria-label', 'Map of Melbourne and its suburbs. Use arrow keys to pan and plus or minus to zoom.');
  cameraMap = addCameraPins(map, $('camera-popover'));
  renderCatalog();
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ maxWidth: 90 }), 'bottom-left');
  map.on('error', event => {
    if (event.sourceId === 'streets') report('Street tiles are unavailable. City layers may still load.');
    if (event.sourceId?.startsWith('city-data-citywide-aerial-2018')) report('City aerial tiles are unavailable. Try Refresh or the 2018 CBD sample.', 'aerial');
  });
  map.on('sourcedata', event => {
    if (event.sourceId?.startsWith('city-data-citywide-aerial-2018') && event.sourceDataType === 'content' && $('map-message').dataset.source === 'aerial') report('');
  });
  map.once('sourcedata', event => { if (event.sourceId === 'streets' && event.isSourceLoaded) report(''); });
  map.on('click', event => {
    const rail = railScene?.pick(event.point, 5);
    if (rail && active.has(rail.layerId)) {
      showDetails(layers.get(rail.layerId), rail.feature, map.getCanvas());
      return;
    }
    const aircraft = scene?.pickAircraft(event.point);
    if (aircraft) {
      showDetails(layers.get('aircraft'), aircraft, map.getCanvas());
      return;
    }
    const [feature] = featureHits(event.point);
    if (feature && layers.has(feature.source.slice('city-data-'.length))) {
      const layer = layers.get(feature.source.slice('city-data-'.length));
      const original = layer.metroLive && active.get(layer.id)?.result?.collection.features.find(item => item.id === feature.id);
      showDetails(layer, original || feature, map.getCanvas());
    } else if (buildingsOn) {
      const building = scene?.pick(event.point);
      const layer = building?.source === 'city-buildings' ? layers.get(BUILDING_SOURCE) : buildingSources[building?.source];
      if (layer) showDetails(layer, building, map.getCanvas());
    }
  });
  map.on('mousemove', event => {
    map.getCanvas().style.cursor = railScene?.pick(event.point) || featureHits(event.point).length || scene?.pickAircraft(event.point) ? 'pointer' : '';
  });
  map.on('moveend', () => { for (const layer of activeLayers()) void refreshLayer(layer); });
  void refreshCatalog();
  const [boundary] = await Promise.all([city.loadBoundary(), new Promise(resolve => map.once('load', resolve))]);
  cityBoundary = boundary;
  cityBounds = globalThis.turf.bbox(boundary);
  map.addSource('council', { type: 'geojson', data: boundary });
  map.addLayer({ id: 'council-outline', source: 'council', type: 'line', paint: { 'line-color': '#eca9c6', 'line-opacity': .74, 'line-width': 1.25, 'line-dasharray': [4, 3] } }, 'district-labels');
  $('scene-toggle').disabled = false;
  await Promise.all(activeLayers().map(layer => layer.sceneOnly
    ? enableAircraft(layer, active.get(layer.id), { focusView: false }) : refreshLayer(layer)));
}

$('layer-search').addEventListener('input', renderCatalog);
$('layer-list').addEventListener('scroll', closeLiveStatus);
window.addEventListener('resize', () => {
  closeLiveStatus();
  $('scene-warning-message').hidePopover();
});
function setLayerView(nextDirectory, nextFilter) {
  directory = nextDirectory;
  filter = nextFilter;
  for (const button of document.querySelectorAll('[data-directory]')) button.setAttribute('aria-pressed', String((button.dataset.directory === 'true') === directory));
  for (const button of document.querySelectorAll('[data-filter]')) button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  $('layer-filters').hidden = directory || isLiveView();
  $('layer-views').hidden = isLiveView();
  $('live-guide').hidden = !isLiveView();
  $('layer-search').placeholder = directory ? 'Search datasets' : isLiveView() ? 'Search live feeds' : 'Search layers';
  $('layer-search').setAttribute('aria-label', $('layer-search').placeholder);
  $('layers-title').textContent = directory ? 'City catalog' : isLiveView() ? 'Live view' : 'Map layers';
  setLayerPanel(!layerPanel.hidden);
  updateCatalogHeading();
  renderCatalog();
}
for (const button of document.querySelectorAll('[data-directory]')) {
  button.addEventListener('click', () => setLayerView(button.dataset.directory === 'true', 'all'));
}
$('scene-toggle').addEventListener('click', () => void toggleBuildings());
bindStatusPopover($('scene-warning'), $('scene-warning-message'), $('scene-control'));
$('heat-legend-toggle').addEventListener('click', ({ currentTarget }) => {
  currentTarget.setAttribute('aria-expanded', String(currentTarget.getAttribute('aria-expanded') === 'false'));
});
for (const button of document.querySelectorAll('[data-filter]')) {
  button.addEventListener('click', () => setLayerView(false, button.dataset.filter));
}
$('live-toggle').addEventListener('click', () => {
  if (isLiveView() && !layerPanel.hidden) return setLayerPanel(false);
  $('layer-search').value = '';
  setLayerView(false, 'live');
  setLayerPanel(true);
  $('layers-title').focus();
});
$('layer-toggle').addEventListener('click', () => {
  if (!isLiveView()) return setLayerPanel(layerPanel.hidden, true);
  $('layer-search').value = '';
  setLayerView(false, 'all');
  setLayerPanel(true, true);
});
$('layer-close').addEventListener('click', () => setLayerPanel(false, true));
$('detail-close').addEventListener('click', closeDetails);
$('reset-view').addEventListener('click', () => map?.easeTo({ ...cityStart,
  ...(scene && (buildingsOn || map.getPitch() > 0)
    ? { ...defaultSceneAngles, zoom: active.has('aircraft') ? airspaceZoom() : 14.25 } : {}),
  duration: reduceMotion.matches ? 0 : 450 }));
$('refresh').addEventListener('click', async () => {
  const button = $('refresh');
  button.disabled = true;
  await refreshCatalog();
  await Promise.all([
    ...activeLayers().map(layer => refreshLayer(layer, { force: true })),
    isLiveView() ? refreshLiveReports(true) : null,
  ]);
  button.disabled = false;
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const sceneWarning = $('scene-warning-message');
  if (sceneWarning.matches(':popover-open')) {
    sceneWarning.hidePopover();
    event.preventDefault();
    return;
  }
  if (closeLiveStatus()) {
    event.preventDefault();
    return;
  }
  if (!detailPanel.hidden) closeDetails();
  else if (!layerPanel.hidden) setLayerPanel(false, true);
});
setLayerPanel(!mobile.matches);
tick();
setInterval(tick, 15_000);
setInterval(() => {
  if (document.hidden) return;
  if (isLiveView() && !layerPanel.hidden) void refreshLiveReports();
  for (const layer of activeLayers()) {
    if (layer.live && !layer.metroLive) void refreshLayer(layer, { force: true });
  }
}, 120_000);
function refreshMetroLayers() {
  if (document.hidden) return;
  vehicleTrip?.refresh();
  const now = Date.now();
  for (const layer of activeLayers()) {
    if (!layer.metroLive) continue;
    const state = active.get(layer.id);
    const requestedAt = state.requestedAt ?? 0;
    const refreshAt = layer.id === 'aircraft' ? aircraftRefreshAt(state.error ? null : state.result, requestedAt)
      : requestedAt + layer.interval;
    if (now >= refreshAt) void refreshLayer(layer, { force: true });
  }
}
setInterval(refreshMetroLayers, metroRefreshTickMs);

function updateTimetable({ phase, receivedBytes, totalBytes }) {
  let message = timetableMessages[phase];
  let percent = null;
  if (phase === 'downloading' && Number.isFinite(receivedBytes) && receivedBytes >= 0 &&
      Number.isFinite(totalBytes) && totalBytes > 0) {
    const received = Math.min(receivedBytes, totalBytes);
    percent = Math.floor(received / totalBytes * 100);
    const bytes = number.format(Math.floor(received / 1_000_000));
    const total = number.format(Math.max(1, Math.round(totalBytes / 1_000_000)));
    message = `Downloading timetable · ${bytes} of ${total} MB`;
  }
  const phaseChanged = timetable.phase !== phase;
  if (!phaseChanged && timetable.message === message && timetable.percent === percent) return;
  const ready = phase === 'ready';
  const availabilityChanged = ready !== (timetable.phase === 'ready');
  timetable = { phase, message, percent };
  if (availabilityChanged && !ready) vehicleTrip?.clear({ preserveExpanded: true });

  for (const layer of metroLiveLayers.filter(layer => layer.mode)) {
    const state = active.get(layer.id);
    if (state && availabilityChanged) {
      if (ready) void refreshLayer(layer, { force: true });
      else {
        state.controller?.abort();
        Object.assign(state, { controller: null, loading: false, region: null, result: null, viewEmpty: false });
        if (map?.getStyle()) removeLayer(layer.id);
      }
    }
    updateRow(layer);
  }
  if (selection?.layer.mode) {
    if (availabilityChanged) renderDetails();
    else if (!ready) {
      const note = $('detail-body').querySelector('.vehicle-timetable-status');
      if (note) note.textContent = message;
    }
  }
  departuresView?.setTimetableMessage(message || null);
  if (phaseChanged && !layerPanel.hidden && isLiveView()) {
    $('timetable-announcement').textContent = ready ? 'Transport timetable is ready.' : timetableMessages[phase];
  }
}

void start().catch(error => {
  report('The municipal boundary could not load. Reload the page to retry.');
  console.warn(error.message);
});
watchTimetable({ onStatus: updateTimetable });
