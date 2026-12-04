import * as THREE from 'three';
import { aircraftMotionLimitSeconds, aircraftMotionSeconds } from './metro-live.mjs';
import { MercatorCoordinate } from './vendor/maplibre-gl.mjs';
import { lngLatAtLocalPosition, local, mapRay, units, world } from './map-3d-space.mjs';
import { createBuildingView } from './building-view.mjs';

const modeId = 'mini-melb-airspace-3d';

export function openCityScene(map, { boundary, reduceMotion, onTileError }) {
  const buildings = createBuildingView(map, boundary, onTileError);
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const raycaster = new THREE.Raycaster();
  const aircraftGroup = new THREE.Group();
  const aircraftGround = new THREE.Group();
  const plane = new THREE.Shape();
  plane.moveTo(0, 1.25);
  for (const [x, y] of [[.19, .49], [.21, .23], [1.05, -.23], [1.05, -.46], [.24, -.24], [.19, -.83],
    [.49, -1.04], [.49, -1.19], [0, -1.03], [-.49, -1.19], [-.49, -1.04], [-.19, -.83], [-.24, -.24],
    [-1.05, -.46], [-1.05, -.23], [-.21, .23], [-.19, .49]]) plane.lineTo(x, y);
  plane.closePath();
  const aircraftGeometry = new THREE.ExtrudeGeometry(plane, { depth: .12, bevelThickness: .045, bevelSize: .045, bevelSegments: 1 });
  const aircraftMaterials = {
    current: ['#fff0ad', '#bb8369'].map(color => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })),
    stale: ['#cbac8e', '#937064'].map(color => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })),
  };
  const groundRing = new THREE.RingGeometry(.23, .32, 24);
  const groundMaterial = new THREE.MeshBasicMaterial({ color: '#ffe7af', transparent: true, opacity: .56,
    depthWrite: false, side: THREE.DoubleSide });
  const tether = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]);
  const tetherMaterial = new THREE.LineBasicMaterial({ color: '#ffe7af', transparent: true, opacity: .42, depthWrite: false });
  scene.add(aircraftGround, aircraftGroup);
  let renderer;
  let paused = false;

  function hits(point, group) {
    if (!group.children.length) return [];
    mapRay(raycaster, camera, map.getCanvas(), point);
    return raycaster.intersectObjects(group.children, false);
  }

  function setAircraft(features) {
    aircraftGroup.clear();
    aircraftGround.clear();
    for (const feature of features) {
      const [lon, lat, altitude] = feature.geometry.coordinates;
      const { atlasStale, speed, track } = feature.properties;
      const mesh = new THREE.Mesh(aircraftGeometry, atlasStale ? aircraftMaterials.stale : aircraftMaterials.current);
      const position = local(lon, lat, altitude);
      const angle = THREE.MathUtils.degToRad(track ?? 0);
      const metresPerSecond = (speed ?? 0) * .514444;
      const scale = MercatorCoordinate.fromLngLat([lon, lat]).meterInMercatorCoordinateUnits() / units;
      const velocity = new THREE.Vector3(Math.sin(angle), Math.cos(angle), 0).multiplyScalar(metresPerSecond * scale);
      const base = new THREE.Group();
      const ring = new THREE.Mesh(groundRing, groundMaterial);
      const line = new THREE.Line(tether, tetherMaterial);
      base.add(ring, line);
      aircraftGround.add(base);
      mesh.position.copy(position);
      mesh.rotation.z = -angle;
      mesh.userData = { feature, position, velocity, base, ring, line };
      aircraftGroup.add(mesh);
    }
    map.triggerRepaint();
  }

  const layer = {
    id: modeId,
    type: 'custom',
    renderingMode: '3d',
    onAdd(current, context) {
      renderer = new THREE.WebGLRenderer({ canvas: current.getCanvas(), context, antialias: true });
      renderer.autoClear = false;
    },
    render(context, parameters) {
      camera.projectionMatrix.fromArray(parameters.defaultProjectionData.mainMatrix).multiply(world);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      const size = 42 * 2 ** (14 - map.getZoom());
      const now = Date.now();
      const terrain = map.getTerrain();
      let moving = false;
      for (const aircraft of aircraftGroup.children) {
        const { feature, position, velocity, base, ring, line } = aircraft.userData;
        const seconds = reduceMotion.matches ? 0 : aircraftMotionSeconds(feature.properties, now);
        moving ||= seconds > 0 && seconds < aircraftMotionLimitSeconds;
        aircraft.position.copy(position).addScaledVector(velocity, seconds);
        aircraft.scale.setScalar(size);
        base.position.set(aircraft.position.x, aircraft.position.y, 2);
        if (terrain) {
          const location = lngLatAtLocalPosition(aircraft.position);
          const ground = map.queryTerrainElevation(location) ?? 0;
          base.position.z += MercatorCoordinate.fromLngLat(location, ground).z / units;
        }
        line.scale.z = Math.max(0, aircraft.position.z - base.position.z);
        ring.scale.setScalar(size);
      }
      renderer.resetState();
      renderer.render(scene, camera);
      if (moving && !paused) map.triggerRepaint();
    },
    onRemove() {
      buildings.hide();
      aircraftGroup.clear();
      aircraftGround.clear();
      aircraftGeometry.dispose();
      for (const material of Object.values(aircraftMaterials).flat()) material.dispose();
      groundRing.dispose();
      groundMaterial.dispose();
      tether.dispose();
      tetherMaterial.dispose();
      renderer?.dispose();
    },
  };
  map.addLayer(layer, 'water-labels');
  if (!renderer) {
    map.removeLayer(modeId);
    throw new Error('The 3D renderer could not open');
  }
  return { pick: buildings.pick, pickAircraft: point => hits(point, aircraftGroup)[0]?.object.userData.feature,
    setAircraft, showBuildings: buildings.show, hideBuildings: buildings.hide,
    pause() {
      paused = true;
      buildings.pause();
    },
    resume() {
      paused = false;
      buildings.resume();
    },
    close: () => map.removeLayer(modeId),
  };
}
