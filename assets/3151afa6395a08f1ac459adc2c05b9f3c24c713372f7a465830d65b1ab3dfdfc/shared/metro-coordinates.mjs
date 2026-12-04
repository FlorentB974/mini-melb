export const metroBounds = [[144.30, -38.55], [146.15, -37.25]];

export const metresPerLatitude = 111_195;
export const metresPerLongitude = metresPerLatitude * Math.cos(38 * Math.PI / 180);
export const distance = (a, b) => Math.hypot((b[0] - a[0]) * metresPerLongitude, (b[1] - a[1]) * metresPerLatitude);
export const between = (a, b, ratio) => [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio];
