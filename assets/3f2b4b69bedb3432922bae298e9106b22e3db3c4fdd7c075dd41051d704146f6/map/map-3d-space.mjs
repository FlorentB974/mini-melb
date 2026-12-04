import * as THREE from 'three';
import { MercatorCoordinate } from './vendor/maplibre-gl.mjs';

const origin = MercatorCoordinate.fromLngLat([144.9675, -37.813]);
export const units = origin.meterInMercatorCoordinateUnits();
export const world = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z)
  .scale(new THREE.Vector3(units, -units, units));

export function local(lon, lat, altitude = 0) {
  const point = MercatorCoordinate.fromLngLat([lon, lat], altitude);
  return new THREE.Vector3((point.x - origin.x) / units, (origin.y - point.y) / units, point.z / units);
}

export function lngLatAtLocalPosition({ x, y }) {
  return new MercatorCoordinate(origin.x + x * units, origin.y - y * units).toLngLat();
}

export function mapRay(raycaster, camera, canvas, point) {
  const x = point.x / canvas.clientWidth * 2 - 1;
  const y = 1 - point.y / canvas.clientHeight * 2;
  const near = new THREE.Vector3(x, y, -1).applyMatrix4(camera.projectionMatrixInverse);
  const far = new THREE.Vector3(x, y, 1).applyMatrix4(camera.projectionMatrixInverse);
  raycaster.set(near, far.sub(near).normalize());
}
