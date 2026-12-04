import * as THREE from 'three';
import { local, mapRay, world } from './map-3d-space.mjs';
import { openVehicleIcons } from './metro-icons.mjs';
import { maxRailMotionAge, railPose, updateRailMotion } from './rail-motion.mjs';
import { createRailModels } from './rail-models.mjs';

const maxRetainedMotions = 4_096;

export function openRailScene(map, { id, minZoom, reduceMotion }) {
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const raycaster = new THREE.Raycaster();
  const geometries = createRailModels();
  const current = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const delayed = new THREE.MeshBasicMaterial({ vertexColors: true, color: '#d7aa89', side: THREE.DoubleSide });
  const modes = new Map();
  const retained = new Map();
  let renderer;
  let icons;
  let nextFrame;
  let visible = [];

  function repaint() {
    map.triggerRepaint();
  }

  function setVehicles(layer, features) {
    const previous = modes.get(layer.mode)?.records;
    const records = new Map();
    modes.set(layer.mode, { layer, records });
    const now = Date.now();
    for (const feature of features) {
      if (records.has(feature.id)) continue;
      const key = `${layer.mode}/${feature.id}`;
      const cached = retained.get(key);
      retained.delete(key);
      const record = previous?.get(feature.id) ?? { motion: cached?.expires > now ? cached.motion : null };
      const motion = updateRailMotion(record.motion, feature, layer.mode, now);
      record.motion = motion;
      record.feature = motion.estimatedSpeed == null ? motion.feature : { ...motion.feature,
        properties: { ...motion.feature.properties, speed: `${Math.round(motion.estimatedSpeed * 3.6)} km/h (estimated)` } };
      records.set(feature.id, record);
    }
    for (const [featureId, record] of previous ?? []) {
      if (records.has(featureId)) continue;
      record.mesh?.removeFromParent();
      retained.set(`${layer.mode}/${featureId}`, { motion: record.motion, expires: now + maxRailMotionAge });
    }
    for (const [key, cached] of retained) {
      if (cached.expires > now && retained.size <= maxRetainedMotions) break;
      retained.delete(key);
    }
    if (!records.size) modes.delete(layer.mode);
    repaint();
  }

  const layer = {
    id,
    type: 'custom',
    renderingMode: '3d',
    onAdd(currentMap, context) {
      renderer = new THREE.WebGLRenderer({ canvas: currentMap.getCanvas(), context, antialias: true });
      renderer.autoClear = false;
      icons = openVehicleIcons(currentMap);
      reduceMotion.addEventListener('change', repaint);
    },
    render(context, parameters) {
      visible = [];
      const zoom = map.getZoom();
      icons.begin(zoom);
      if (!modes.size) return;
      const bounds = map.getBounds();
      const west = bounds.getWest() - .0007, east = bounds.getEast() + .0007;
      const south = bounds.getSouth() - .0005, north = bounds.getNorth() + .0005;
      const now = Date.now();
      let moving = false;
      const delayedIcons = [];
      for (const { layer, records } of modes.values()) for (const record of records.values()) {
        const { motion, feature } = record;
        const [observedLon, observedLat] = motion.feature.geometry.coordinates;
        // Account for bounded motion and the correction from the previous fix.
        if (observedLon < west - .0095 || observedLon > east + .0095 ||
          observedLat < south - .0085 || observedLat > north + .0085) {
          record.mesh?.removeFromParent();
          continue;
        }
        const pose = railPose(motion, now, reduceMotion.matches);
        const [lon, lat] = pose.coordinates;
        if (lon < west || lon > east || lat < south || lat > north) {
          record.mesh?.removeFromParent();
          continue;
        }
        moving ||= pose.moving;
        if (zoom < (layer.modelMinZoom ?? minZoom) || !motion.oriented || !Number.isFinite(pose.heading)) {
          record.mesh?.removeFromParent();
          if (feature.properties.atlasStale) delayedIcons.push([layer, feature, pose.coordinates]);
          else icons.draw(layer, feature, pose.coordinates);
          continue;
        }
        if (!record.mesh) {
          record.mesh = new THREE.Mesh(geometries[layer.mode], current);
          record.mesh.scale.set(1.23, 1, 1.15);
        }
        const { mesh } = record;
        if (!mesh.parent) scene.add(mesh);
        mesh.userData = { feature, layerId: layer.id };
        mesh.material = feature.properties.atlasStatus === 'current' ? current : delayed;
        const ground = map.queryTerrainElevation([lon, lat]) ?? 0;
        mesh.position.copy(local(lon, lat, ground + .35));
        mesh.rotation.z = -pose.heading;
        visible.push(mesh);
      }
      for (const args of delayedIcons) icons.draw(...args);
      if (visible.length) {
        camera.projectionMatrix.fromArray(parameters.defaultProjectionData.mainMatrix).multiply(world);
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        renderer.resetState();
        renderer.render(scene, camera);
      }
      if (moving && !document.hidden && !nextFrame) {
        nextFrame = setTimeout(() => {
          nextFrame = null;
          repaint();
        }, 24);
      }
    },
    onRemove() {
      clearTimeout(nextFrame);
      icons?.remove();
      reduceMotion.removeEventListener('change', repaint);
      scene.clear();
      for (const geometry of Object.values(geometries)) geometry.dispose();
      current.dispose();
      delayed.dispose();
      retained.clear();
      renderer?.dispose();
    },
  };
  map.addLayer(layer);
  if (!renderer) {
    if (map.getLayer(id)) map.removeLayer(id);
    throw new Error('The railway model renderer could not open');
  }

  function pick(point, tolerance = 0) {
    const icon = icons.pick(point, tolerance);
    if (icon) return icon;
    if (!visible.length || map.getZoom() < minZoom) return null;
    const targets = [point, ...(!tolerance ? [] : [
      { x: point.x - tolerance, y: point.y }, { x: point.x + tolerance, y: point.y },
      { x: point.x, y: point.y - tolerance }, { x: point.x, y: point.y + tolerance },
    ])];
    for (const target of targets) {
      mapRay(raycaster, camera, map.getCanvas(), target);
      const [hit] = raycaster.intersectObjects(visible, false);
      if (hit?.object.parent) return hit.object.userData;
    }
    return null;
  }

  return { setVehicles, pick,
    feature: (layer, feature) => modes.get(layer.mode)?.records.get(feature.id)?.feature ?? feature };
}
