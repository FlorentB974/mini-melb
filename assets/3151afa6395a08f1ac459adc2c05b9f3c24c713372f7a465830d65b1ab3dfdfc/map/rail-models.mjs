import * as THREE from 'three';
import { mergeGeometries } from './vendor/three/examples/jsm/utils/BufferGeometryUtils.js';

const glass = '#263644';
const wheels = '#302537';
const lamp = '#fff0b6';

function makeModel(draw) {
  const parts = [];
  function add(source, color, x, y, z) {
    const geometry = source.index ? source.toNonIndexed() : source;
    geometry.translate(x, y, z);
    const normals = geometry.getAttribute('normal');
    const data = new Float32Array(normals.count * 3);
    const base = new THREE.Color(color);
    for (let i = 0; i < normals.count; i++) {
      const shade = .69 + Math.max(0, normals.getZ(i)) * .31 + Math.max(0, normals.getX(i)) * .15;
      data.set([base.r * shade, base.g * shade, base.b * shade], i * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
    parts.push(geometry);
    if (source !== geometry) source.dispose();
  }
  const box = (color, x, y, z, width, length, height) => add(new THREE.BoxGeometry(width, length, height), color, x, y, z);
  function body(color, centre, width, length, base, height, nose) {
    const x = width / 2;
    const y = length / 2;
    const outline = new THREE.Shape();
    outline.moveTo(-x + nose * .35, -y);
    for (const [px, py] of [[x - nose * .35, -y], [x, -y + nose], [x, y - nose],
      [x - nose * .35, y], [-x + nose * .35, y], [-x, y - nose], [-x, -y + nose]]) outline.lineTo(px, py);
    outline.closePath();
    add(new THREE.ExtrudeGeometry(outline, { depth: height, bevelThickness: .13, bevelSize: .13, bevelSegments: 1 }),
      color, 0, centre, base);
  }
  const tyre = (x, y, z) => add(
    new THREE.CylinderGeometry(.48, .48, .28, 10).rotateZ(Math.PI / 2), wheels, x, y, z,
  );
  draw(box, body, tyre);
  const model = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return model;
}

function tram(box, body) {
  const green = '#72ad24';
  const white = '#e5ead4';
  for (const [centre, length] of [[-10.8, 10.2], [0, 10.5], [10.8, 10.2]]) {
    const end = Math.sign(centre);
    body(white, centre, 2.5, length, .56, 2.62, end ? 1 : .2);
    box(wheels, 0, centre, .43, 1.9, length - 1.6, .58);
    box('#aebead', 0, centre, 3.3, 1.75, length - 2.4, .35);
    for (const side of [-1, 1]) {
      box(green, side * 1.32, centre, 1.16, .09, length - 1.55, .67);
      for (const offset of [-3.4, -1.55, .25, 2.05, 3.35]) {
        box(glass, side * 1.35, centre + offset, 2.15, .09, 1.12, .83);
      }
      box('#83b8a3', side * 1.36, centre + .9, 1.69, .1, .14, 1.94);
    }
    if (!end) continue;
    const face = centre + end * (length / 2 + .11);
    box(glass, 0, face, 2.26, 1.85, .09, 1.1);
    box(green, 0, face, 1.32, 1.95, .10, .58);
    for (const x of [-.66, .66]) box(end > 0 ? lamp : '#fe7569', x, face + end * .06, 1.24, .28, .11, .18);
  }
  for (const y of [-5.45, 5.45]) box(glass, 0, y, 1.75, 2.18, .84, 2.34);
  box('#474e50', 0, 1.1, 3.65, .68, 3.2, .32);
  box('#454a50', 0, 1.65, 3.92, 1.4, .32, .13);
}

function metro(box, body) {
  const blue = '#1d76af';
  const silver = '#d4dbe2';
  const yellow = '#f2c943';
  for (const centre of [-22, 0, 22]) {
    const end = Math.sign(centre);
    const face = centre + end * 10.63;
    body(silver, centre, 2.92, 21, .88, 2.86, end ? 1.6 : .25);
    body('#aabccc', centre, 2.39, 19.45, 3.74, .36, .35);
    for (const wheelsAt of [-6.5, 6.5]) box(wheels, 0, centre + wheelsAt, .52, 2.42, 3.9, .79);
    for (const side of [-1, 1]) {
      box(blue, side * 1.54, centre, 2.19, .12, 18.35, 1.43);
      for (const offset of [-8, -5.76, -3.25, -1.03, 1.03, 3.25, 5.76, 8]) {
        box(glass, side * 1.61, centre + offset, 2.48, .10, 1.63, .70);
      }
      for (const offset of [-6.9, 0, 6.9]) {
        box('#99b7c9', side * 1.64, centre + offset, 1.97, .11, .62, 1.80);
      }
    }
    box('#697987', 0, centre + 3, 4.18, 1.6, 5.7, .23);
    if (!end) continue;
    box(yellow, 0, face, 2.04, 1.84, .16, 2.10);
    box(glass, 0, face + end * .1, 2.62, 1.74, .13, .88);
    for (const x of [-.65, .65]) box(end > 0 ? lamp : '#ff6d69', x, face + end * .11, 1.63, .3, .16, .19);
  }
  for (const y of [-11, 11]) box(wheels, 0, y, 1.98, 1.87, 1.36, 2.15);
}

function bus(box, body, tyre) {
  const orange = '#df6c24';
  const white = '#eceddf';
  const graphite = '#475257';
  body(graphite, 0, 2.43, 11.72, .45, .72, .39);
  body(white, 0, 2.48, 11.9, 1.03, 1.83, .38);
  body('#bac5bd', 0, 2.23, 11.26, 2.86, .16, .48);
  box('#9ba8a1', 0, -.8, 3.15, 1.58, 2.5, .27);
  box('#c9d0c5', 0, 1.75, 3.09, 1.38, .87, .18);
  for (const side of [-1, 1]) {
    for (const y of [-3.55, 3.55]) tyre(side * 1.17, y, .52);
    box(orange, side * 1.35, -.67, 1.24, .08, 9.9, .38);
    for (const y of [-4.40, -2.99, -1.58, -.16, 1.26, 2.67, 4.00]) {
      box(glass, side * 1.35, y, 2.16, .09, 1.26, .97);
    }
  }
  for (const y of [.26, 4.65]) {
    box(graphite, -1.42, y, 1.46, .10, 1.20, 2.00);
    box('#58717b', -1.49, y, 1.91, .06, .86, 1.10);
    box('#bac5bd', -1.52, y, 1.60, .04, .08, 1.42);
  }
  box(glass, 0, 5.99, 2.20, 2.05, .14, 1.11);
  box('#e1aa52', 0, 6.07, 2.66, 1.40, .06, .15);
  box(orange, 0, 5.99, 1.22, 2.03, .14, .58);
  box(orange, 0, -6.00, 1.50, 2.11, .12, .99);
  box(glass, 0, -6.03, 2.22, 1.80, .12, .84);
  for (const x of [-.84, .84]) {
    box(lamp, x, 6.08, 1.04, .31, .10, .20);
    box('#fa736b', x, -6.09, 1.20, .24, .09, .35);
    box(graphite, x * 1.72, 5.15, 2.17, .26, .28, .32);
  }
}

export function createRailModels() {
  return { tram: makeModel(tram), metro: makeModel(metro), bus: makeModel(bus) };
}
