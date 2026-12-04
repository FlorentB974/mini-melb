export function sameVehicleTrip(a, b) {
  return ['atlasTripId', 'atlasTripDate', 'atlasTripStart', 'atlasRouteId', 'atlasTripDirection']
    .every(key => a[key] === b[key]);
}
