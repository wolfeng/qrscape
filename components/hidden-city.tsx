'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  SyntheticEvent,
} from 'react';
import QRCode from 'qrcode';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  ArrowUpRight,
  Camera,
  Check,
  Clock3,
  Leaf,
  Link2,
  RefreshCw,
  ScanLine,
  TriangleAlert,
  Trees,
  X,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { siteConfig } from '@/lib/site-config';

const DEFAULT_CONTENT = siteConfig.qrContent;
export const RESULT_DEFAULT_CONTENT = siteConfig.qrContent;
const CELL = 1;
const QUIET_ZONE = 4;
const DEFAULT_CAMERA_FOV = 34;
const DEFAULT_CAMERA_POSITION = new THREE.Vector3(34, 24, 38);
const DEFAULT_CAMERA_TARGET = new THREE.Vector3(0, 2.2, 0);
const DEFAULT_CAMERA_UP = new THREE.Vector3(0, 1, 0);
const SCAN_CAMERA_HEIGHT = 70;
const MINUTES_PER_DAY = 24 * 60;
const INITIAL_TIME_MINUTES = 12 * 60;
const HEIGHT_SCALE = 0.78;

type Matrix = boolean[][];

type ColorBinding = {
  material: THREE.MeshStandardMaterial;
  explore: THREE.Color;
  scan: THREE.Color;
};

type SceneRuntime = {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  perspective: THREE.PerspectiveCamera;
  controls: OrbitControls;
  city: THREE.Group;
  details: THREE.Group;
  colors: ColorBinding[];
  materialCache: Map<string, THREE.MeshStandardMaterial>;
  batchStatic: boolean;
  windowLights: THREE.MeshStandardMaterial[];
  frame: number;
  transitionProgress: number;
  matrixSize: number;
  lastTime: number;
  scanViewHeight: number;
  transitionStartViewHeight: number;
  transitionStartSpherical: THREE.Spherical;
  transitionStartUp: THREE.Vector3;
  transitionStartTarget: THREE.Vector3;
  wasScanning: boolean;
  captureRequest: number;
  pendingCaptureRequest: number | null;
  frameInterval: number;
  resize: () => void;
};

type Parcel = {
  x: number;
  y: number;
  width: number;
  depth: number;
};

function createMatrix(value: string): Matrix {
  const code = QRCode.create(value || DEFAULT_CONTENT, {
    errorCorrectionLevel: 'M',
  });
  const size = code.modules.size;

  return Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, column) =>
      Boolean(code.modules.get(column, row)),
    ),
  );
}

function isFinderCell(x: number, y: number, size: number) {
  const inTopLeft = x < 7 && y < 7;
  const inTopRight = x >= size - 7 && y < 7;
  const inBottomLeft = x < 7 && y >= size - 7;
  return inTopLeft || inTopRight || inBottomLeft;
}

function hash(x: number, y: number, salt = 0) {
  const value = Math.sin(x * 127.1 + y * 311.7 + salt * 73.9) * 43758.5453;
  return value - Math.floor(value);
}

function getCurrentTimeMinutes() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function formatTime(minutes: number) {
  const normalized =
    ((Math.round(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) %
    MINUTES_PER_DAY;
  const hours = Math.floor(normalized / 60);
  const minute = normalized % 60;
  return `${hours.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
}

function getDaylightLevel(minutes: number) {
  const hour = minutes / 60;
  const solarPhase = ((hour - 6) / 12) * Math.PI;
  return THREE.MathUtils.smoothstep(Math.sin(solarPhase), -0.2, 0.22);
}

function getWindowLightLevel(daylight: number) {
  return THREE.MathUtils.smoothstep(1 - daylight, 0.14, 0.82);
}

function isAppleMobileBrowser() {
  const userAgent = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function captureSquareImage(source: HTMLCanvasElement) {
  const size = Math.min(source.width, source.height);
  if (!size) throw new Error('Canvas is empty');

  const output = document.createElement('canvas');
  output.width = size;
  output.height = size;
  const context = output.getContext('2d');
  if (!context) throw new Error('Canvas capture is unavailable');

  const sourceX = Math.floor((source.width - size) / 2);
  const sourceY = Math.floor((source.height - size) / 2);
  context.drawImage(source, sourceX, sourceY, size, size, 0, 0, size, size);
  return output.toDataURL('image/png');
}

function mergeParcels(matrix: Matrix): Parcel[] {
  const size = matrix.length;
  const used = Array.from({ length: size }, () => Array(size).fill(false));
  const parcels: Parcel[] = [];

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!matrix[y][x] || used[y][x] || isFinderCell(x, y, size)) continue;

      let width = 1;
      const widthLimit = 2 + Math.floor(hash(x, y, 2) * 3);
      while (
        width < widthLimit &&
        x + width < size &&
        matrix[y][x + width] &&
        !used[y][x + width] &&
        !isFinderCell(x + width, y, size)
      ) {
        width += 1;
      }

      let depth = 1;
      const depthLimit = 2 + Math.floor(hash(x, y, 5) * 2);
      while (depth < depthLimit && y + depth < size) {
        const rowFits = Array.from(
          { length: width },
          (_, offset) => offset,
        ).every(
          (offset) =>
            matrix[y + depth][x + offset] &&
            !used[y + depth][x + offset] &&
            !isFinderCell(x + offset, y + depth, size),
        );
        if (!rowFits) break;
        depth += 1;
      }

      for (let row = y; row < y + depth; row += 1) {
        for (let column = x; column < x + width; column += 1) {
          used[row][column] = true;
        }
      }
      parcels.push({ x, y, width, depth });
    }
  }

  return parcels;
}

function registerMaterial(
  runtime: SceneRuntime,
  material: THREE.MeshStandardMaterial,
  explore: string,
  scan: string,
) {
  // Scope sharing to one city build: these materials animate together.
  const { uuid: _uuid, metadata: _metadata, ...properties } = material.toJSON();
  const key = JSON.stringify([explore, scan, properties]);
  const shared = runtime.materialCache.get(key);
  if (shared) {
    material.dispose();
    return shared;
  }
  runtime.materialCache.set(key, material);
  const exploreColor = new THREE.Color(explore);
  const scanColor = new THREE.Color(scan);
  material.color.copy(exploreColor);
  runtime.colors.push({ material, explore: exploreColor, scan: scanColor });
  return material;
}

function box(
  width: number,
  height: number,
  depth: number,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    material,
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function addFacadeRhythm(
  runtime: SceneRuntime,
  centerX: number,
  centerZ: number,
  width: number,
  depth: number,
  roofY: number,
  seed: number,
) {
  const frame = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0.08 }),
    '#3c4741',
    '#36423a',
  );
  const glass = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({
      roughness: 0.16,
      metalness: 0.16,
      emissive: '#152321',
      emissiveIntensity: 0.22,
    }),
    '#304744',
    '#2b403b',
  );
  const warmGlass = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({
      roughness: 0.07,
      metalness: 0.3,
      emissive: '#c56f28',
      emissiveIntensity: 0,
    }),
    '#b7c8c6',
    '#b7c8c6',
  );
  if (!runtime.windowLights.includes(warmGlass)) {
    runtime.windowLights.push(warmGlass);
  }
  const timber = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 0.76 }),
    '#8d6e53',
    '#81674f',
  );
  const rowCount = Math.max(1, Math.min(4, Math.floor(roofY / 0.72)));
  const frontBays = Math.max(2, Math.min(5, Math.floor(width * 1.55)));
  const facadeWidth = Math.max(0.32, width - 0.18);
  const bandHeight = Math.min(0.34, Math.max(0.24, roofY / (rowCount * 2.35)));
  const lowerY = 0.48;
  const upperY = Math.max(lowerY, roofY - 0.38);

  for (let row = 0; row < rowCount; row += 1) {
    const y =
      rowCount === 1
        ? (lowerY + upperY) / 2
        : THREE.MathUtils.lerp(lowerY, upperY, row / (rowCount - 1));
    const backing = box(
      facadeWidth,
      bandHeight + 0.09,
      0.025,
      frame,
      centerX,
      y,
      centerZ + depth / 2 + 0.018,
    );
    backing.castShadow = false;
    runtime.details.add(backing);

    const paneWidth = Math.max(0.1, facadeWidth / frontBays - 0.075);
    for (let bay = 0; bay < frontBays; bay += 1) {
      const t = (bay + 0.5) / frontBays;
      const pane = box(
        paneWidth,
        bandHeight,
        0.028,
        hash(seed + row * 13, bay, 4) > 0.73 ? warmGlass : glass,
        centerX - facadeWidth / 2 + t * facadeWidth,
        y,
        centerZ + depth / 2 + 0.046,
      );
      pane.castShadow = false;
      runtime.details.add(pane);
    }
  }

  if (depth > 1.4) {
    const sideBays = Math.max(2, Math.min(4, Math.floor(depth * 1.35)));
    const facadeDepth = Math.max(0.32, depth - 0.18);
    for (let row = 0; row < rowCount; row += 1) {
      const y =
        rowCount === 1
          ? (lowerY + upperY) / 2
          : THREE.MathUtils.lerp(lowerY, upperY, row / (rowCount - 1));
      const backing = box(
        0.025,
        bandHeight + 0.09,
        facadeDepth,
        frame,
        centerX + width / 2 + 0.018,
        y,
        centerZ,
      );
      backing.castShadow = false;
      runtime.details.add(backing);

      const paneDepth = Math.max(0.1, facadeDepth / sideBays - 0.075);
      for (let bay = 0; bay < sideBays; bay += 1) {
        const t = (bay + 0.5) / sideBays;
        const pane = box(
          0.028,
          bandHeight,
          paneDepth,
          hash(seed + row * 17, bay, 12) > 0.8 ? warmGlass : glass,
          centerX + width / 2 + 0.046,
          y,
          centerZ - facadeDepth / 2 + t * facadeDepth,
        );
        pane.castShadow = false;
        runtime.details.add(pane);
      }
    }
  }

  const doorWidth = Math.min(0.42, Math.max(0.24, width * 0.25));
  const doorFrame = box(
    doorWidth + 0.1,
    0.58,
    0.055,
    frame,
    centerX - width * 0.2,
    0.3,
    centerZ + depth / 2 + 0.04,
  );
  const door = box(
    doorWidth,
    0.48,
    0.035,
    timber,
    centerX - width * 0.2,
    0.27,
    centerZ + depth / 2 + 0.078,
  );
  const canopy = box(
    Math.min(0.72, doorWidth + 0.3),
    0.055,
    0.26,
    frame,
    centerX - width * 0.2,
    0.64,
    centerZ + depth / 2 + 0.13,
  );
  canopy.castShadow = true;
  const sconce = new THREE.Mesh(
    new THREE.SphereGeometry(0.045, 8, 6),
    warmGlass,
  );
  sconce.position.set(
    centerX - width * 0.2 + doorWidth * 0.75,
    0.57,
    centerZ + depth / 2 + 0.09,
  );
  runtime.details.add(doorFrame, door, canopy, sconce);
}

function addBuilding(runtime: SceneRuntime, parcel: Parcel, size: number) {
  const centerX = parcel.x - size / 2 + parcel.width / 2;
  const centerZ = parcel.y - size / 2 + parcel.depth / 2;
  const edgeDistance = Math.min(
    parcel.x,
    parcel.y,
    size - parcel.x - parcel.width,
    size - parcel.y - parcel.depth,
  );
  const centerBias =
    1 - Math.min(1, Math.hypot(centerX, centerZ) / (size * 0.68));
  const floorSeed = hash(parcel.x, parcel.y, 11);
  const floors = Math.round(
    1 +
      HEIGHT_SCALE *
        (1.3 +
          floorSeed * 5.8 +
          centerBias * 2.2 +
          Math.min(2, edgeDistance * 0.08)),
  );
  const roofY = Math.max(0.72, floors * 0.54);
  const width = parcel.width * CELL;
  const depth = parcel.depth * CELL;
  const style = Math.floor(hash(parcel.x, parcel.y, 17) * 5);

  const wall = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 0.86 }),
    style === 3 ? '#c7b9a6' : '#d8d2c5',
    style === 3 ? '#c7b9a6' : '#d8d2c5',
  );
  const secondary = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 0.78 }),
    style === 2 ? '#a99c8b' : '#c7c1b6',
    style === 2 ? '#a99c8b' : '#c7c1b6',
  );
  const roof = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 0.88 }),
    style === 4 ? '#5f655d' : '#555d57',
    style === 4 ? '#2f3d34' : '#293a31',
  );

  const architecture = new THREE.Group();
  const inset = 0.12;
  const usableWidth = Math.max(0.5, width - inset * 2);
  const usableDepth = Math.max(0.5, depth - inset * 2);

  if (width >= 1.8 && depth >= 1.8 && style % 2 === 0) {
    const barWidth = Math.max(
      0.55,
      usableWidth * (0.36 + hash(parcel.x, parcel.y, 22) * 0.16),
    );
    const barDepth = Math.max(
      0.55,
      usableDepth * (0.36 + hash(parcel.x, parcel.y, 23) * 0.16),
    );
    architecture.add(
      box(
        barWidth,
        roofY - 0.12,
        usableDepth,
        wall,
        centerX - usableWidth / 2 + barWidth / 2,
        (roofY - 0.12) / 2,
        centerZ,
      ),
    );
    architecture.add(
      box(
        usableWidth - barWidth * 0.35,
        roofY * 0.68,
        barDepth,
        secondary,
        centerX + barWidth * 0.12,
        roofY * 0.34,
        centerZ - usableDepth / 2 + barDepth / 2,
      ),
    );
  } else if (style === 1 && width > 1.4) {
    architecture.add(
      box(
        usableWidth * 0.64,
        roofY - 0.12,
        usableDepth,
        wall,
        centerX - usableWidth * 0.12,
        (roofY - 0.12) / 2,
        centerZ,
      ),
    );
    architecture.add(
      box(
        usableWidth * 0.62,
        roofY * 0.46,
        usableDepth * 0.72,
        secondary,
        centerX + usableWidth * 0.13,
        roofY * 0.73,
        centerZ - usableDepth * 0.07,
      ),
    );
  } else {
    architecture.add(
      box(
        usableWidth,
        roofY - 0.12,
        usableDepth,
        wall,
        centerX,
        (roofY - 0.12) / 2,
        centerZ,
      ),
    );
    if (floors >= 5 && width > 0.9 && depth > 0.9) {
      architecture.add(
        box(
          usableWidth * 0.62,
          roofY * 0.32,
          usableDepth * 0.58,
          secondary,
          centerX + (hash(parcel.x, parcel.y, 30) - 0.5) * usableWidth * 0.18,
          roofY * 0.84,
          centerZ + (hash(parcel.x, parcel.y, 31) - 0.5) * usableDepth * 0.16,
        ),
      );
    }
  }

  const roofSlab = box(
    width + 0.018,
    0.12,
    depth + 0.018,
    roof,
    centerX,
    roofY,
    centerZ,
  );
  roofSlab.castShadow = false;
  architecture.add(roofSlab);
  runtime.city.add(architecture);

  addFacadeRhythm(
    runtime,
    centerX,
    centerZ,
    usableWidth,
    usableDepth,
    roofY,
    parcel.x * 41 + parcel.y,
  );

  if (width > 1.5 && depth > 1.5 && hash(parcel.x, parcel.y, 42) > 0.5) {
    const garden = registerMaterial(
      runtime,
      new THREE.MeshStandardMaterial({ roughness: 1 }),
      '#64765b',
      '#556c50',
    );
    const roofGarden = box(
      Math.max(0.45, width * 0.34),
      0.07,
      Math.max(0.4, depth * 0.3),
      garden,
      centerX + (hash(parcel.y, parcel.x, 43) - 0.5) * width * 0.35,
      roofY + 0.095,
      centerZ + (hash(parcel.x, parcel.y, 44) - 0.5) * depth * 0.34,
    );
    roofGarden.castShadow = false;
    runtime.details.add(roofGarden);
  }
}

function addTree(
  runtime: SceneRuntime,
  x: number,
  z: number,
  scale: number,
  encoded = false,
) {
  const trunkMaterial = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 0.96 }),
    '#705744',
    '#705744',
  );
  const foliageMaterial = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 0.92, flatShading: true }),
    encoded ? '#2d5036' : '#4f704c',
    encoded ? '#27472f' : '#496846',
  );
  const foliageHighlight = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 0.88, flatShading: true }),
    encoded ? '#416943' : '#6f8b59',
    encoded ? '#365a3a' : '#637d52',
  );
  const treeSeed = x * 17.31 + z * 29.47;
  const trunkHeight = (0.52 + hash(treeSeed, scale, 1) * 0.16) * scale;
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035 * scale, 0.075 * scale, trunkHeight, 8),
    trunkMaterial,
  );
  trunk.position.set(x, trunkHeight / 2, z);
  trunk.rotation.y = hash(treeSeed, scale, 2) * Math.PI;
  trunk.castShadow = true;
  runtime.details.add(trunk);

  for (let branchIndex = 0; branchIndex < 2; branchIndex += 1) {
    const angle = hash(treeSeed, branchIndex, 3) * Math.PI * 2;
    const start = new THREE.Vector3(x, trunkHeight * 0.58, z);
    const end = new THREE.Vector3(
      x + Math.cos(angle) * 0.15 * scale,
      trunkHeight * (0.86 + branchIndex * 0.08),
      z + Math.sin(angle) * 0.15 * scale,
    );
    const direction = end.clone().sub(start);
    const branch = new THREE.Mesh(
      new THREE.CylinderGeometry(
        0.012 * scale,
        0.026 * scale,
        direction.length(),
        6,
      ),
      trunkMaterial,
    );
    branch.position.copy(start).add(end).multiplyScalar(0.5);
    branch.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      direction.normalize(),
    );
    branch.castShadow = true;
    runtime.details.add(branch);
  }

  const clusterCount = encoded ? 3 : 4;
  for (let index = 0; index < clusterCount; index += 1) {
    const angle = hash(treeSeed, index, 10) * Math.PI * 2;
    const radius =
      (index === 0 ? 0.02 : 0.1 + hash(treeSeed, index, 11) * 0.11) * scale;
    const clusterScale = (0.23 + hash(treeSeed, index, 12) * 0.1) * scale;
    const crown = new THREE.Mesh(
      new THREE.IcosahedronGeometry(clusterScale, 1),
      index === 0 || hash(treeSeed, index, 13) > 0.45
        ? foliageMaterial
        : foliageHighlight,
    );
    crown.position.set(
      x + Math.cos(angle) * radius,
      trunkHeight + (0.02 + hash(treeSeed, index, 14) * 0.2) * scale,
      z + Math.sin(angle) * radius,
    );
    crown.scale.set(
      0.88 + hash(treeSeed, index, 15) * 0.3,
      0.9 + hash(treeSeed, index, 16) * 0.38,
      0.88 + hash(treeSeed, index, 17) * 0.3,
    );
    crown.rotation.set(
      hash(treeSeed, index, 18) * 0.35,
      hash(treeSeed, index, 19) * Math.PI,
      hash(treeSeed, index, 20) * 0.35,
    );
    crown.castShadow = true;
    runtime.details.add(crown);
  }
}

function addFinderGardens(runtime: SceneRuntime, matrix: Matrix) {
  const size = matrix.length;
  const ground = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 1 }),
    '#354d39',
    '#2c4533',
  );
  const pathMaterial = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 0.96 }),
    '#bbb5a7',
    '#bbb5a7',
  );

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!isFinderCell(x, y, size) || !matrix[y][x]) continue;
      const worldX = x - size / 2 + 0.5;
      const worldZ = y - size / 2 + 0.5;
      const tile = box(1.018, 0.08, 1.018, ground, worldX, 0.08, worldZ);
      tile.castShadow = false;
      runtime.city.add(tile);

      const density = 1;
      for (let index = 0; index < density; index += 1) {
        const offsetX = (hash(x, y, 60 + index) - 0.5) * 0.38;
        const offsetZ = (hash(y, x, 70 + index) - 0.5) * 0.38;
        addTree(
          runtime,
          worldX + offsetX,
          worldZ + offsetZ,
          0.85 + hash(x, y, 80 + index) * 0.5,
          true,
        );
      }
    }
  }

  const centers = [
    { x: -size / 2 + 3.5, z: -size / 2 + 3.5 },
    { x: size / 2 - 3.5, z: -size / 2 + 3.5 },
    { x: -size / 2 + 3.5, z: size / 2 - 3.5 },
  ];
  centers.forEach((center) => {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.26, 2.38, 64),
      pathMaterial,
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(center.x, 0.135, center.z);
    ring.receiveShadow = true;
    runtime.details.add(ring);
  });
}

function addPerimeterRoad(runtime: SceneRuntime, size: number) {
  const outer = size + QUIET_ZONE * 2 + 3.4;
  const inner = size + QUIET_ZONE * 2 + 0.8;
  const outerRadius = outer / 2;
  const innerRadius = inner / 2;
  const roadShape = new THREE.Shape();
  roadShape.moveTo(-outerRadius, -outerRadius);
  roadShape.lineTo(-outerRadius, outerRadius);
  roadShape.lineTo(outerRadius, outerRadius);
  roadShape.lineTo(outerRadius, -outerRadius);
  roadShape.closePath();

  const island = new THREE.Path();
  island.moveTo(-innerRadius, -innerRadius);
  island.lineTo(innerRadius, -innerRadius);
  island.lineTo(innerRadius, innerRadius);
  island.lineTo(-innerRadius, innerRadius);
  island.closePath();
  roadShape.holes.push(island);

  const roadMaterial = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 0.98, metalness: 0 }),
    '#777b74',
    '#8a8d85',
  );
  const road = new THREE.Mesh(new THREE.ShapeGeometry(roadShape), roadMaterial);
  road.rotation.x = -Math.PI / 2;
  road.position.y = 0.012;
  road.receiveShadow = true;
  road.castShadow = false;
  runtime.details.add(road);
}

// All city meshes are static; combine compatible geometry in group space.
// Keep shadow flags and material identity so lighting and scan colors stay intact.
function batchStaticGroup(group: THREE.Group) {
  group.updateMatrixWorld(true);
  const inverse = group.matrixWorld.clone().invert();
  const batches = new Map<string, THREE.Mesh[]>();
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material))
      return;
    const geometry = object.geometry;
    const key = JSON.stringify([
      object.material.uuid,
      object.castShadow,
      object.receiveShadow,
      Boolean(geometry.index),
      Object.keys(geometry.attributes).sort(),
    ]);
    const batch = batches.get(key) ?? [];
    batch.push(object);
    batches.set(key, batch);
  });
  for (const meshes of batches.values()) {
    if (meshes.length < 2) continue;
    const transformed = meshes.map((mesh) => {
      const geometry = mesh.geometry.clone();
      geometry.applyMatrix4(
        new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld),
      );
      return geometry;
    });
    const geometry = mergeGeometries(transformed, false);
    transformed.forEach((part) => part.dispose());
    if (!geometry) continue;
    const combined = new THREE.Mesh(geometry, meshes[0].material);
    combined.castShadow = meshes[0].castShadow;
    combined.receiveShadow = meshes[0].receiveShadow;
    for (const mesh of meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    group.add(combined);
  }
}

function clearGroup(group: THREE.Group) {
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];
    materials.forEach((material) => material.dispose());
  });
  group.clear();
}

function buildCity(runtime: SceneRuntime, matrix: Matrix) {
  clearGroup(runtime.city);
  clearGroup(runtime.details);
  runtime.colors = [];
  runtime.materialCache.clear();
  runtime.windowLights = [];
  runtime.matrixSize = matrix.length;
  const size = matrix.length;

  const baseMaterial = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 1 }),
    '#d9d4c8',
    '#dedad0',
  );
  const quietMaterial = registerMaterial(
    runtime,
    new THREE.MeshStandardMaterial({ roughness: 1 }),
    '#c6c4b8',
    '#cccabf',
  );
  const base = box(size, 0.13, size, baseMaterial, 0, 0, 0);
  base.castShadow = false;
  runtime.city.add(base);
  const quietBase = box(
    size + QUIET_ZONE * 2,
    0.1,
    size + QUIET_ZONE * 2,
    quietMaterial,
    0,
    -0.08,
    0,
  );
  quietBase.castShadow = false;
  runtime.city.add(quietBase);

  addPerimeterRoad(runtime, size);
  addFinderGardens(runtime, matrix);
  mergeParcels(matrix).forEach((parcel) => addBuilding(runtime, parcel, size));
  if (runtime.batchStatic) {
    batchStaticGroup(runtime.city);
    batchStaticGroup(runtime.details);
  }
}

function HiddenCityScene({
  matrix,
  scanMode,
  timeMinutes,
  resultMode,
  captureRequest,
  onReady,
  onCapture,
  onSceneError,
}: {
  matrix: Matrix;
  scanMode: boolean;
  timeMinutes: number;
  resultMode: boolean;
  captureRequest: number;
  onReady: () => void;
  onCapture: (image: string | null) => void;
  onSceneError: () => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<SceneRuntime | null>(null);
  const scanModeRef = useRef(scanMode);
  const timeMinutesRef = useRef(timeMinutes);
  const captureRequestRef = useRef(captureRequest);
  const onReadyRef = useRef(onReady);
  const onCaptureRef = useRef(onCapture);
  const onSceneErrorRef = useRef(onSceneError);

  useEffect(() => {
    scanModeRef.current = scanMode;
  }, [scanMode]);

  useEffect(() => {
    timeMinutesRef.current = timeMinutes;
  }, [timeMinutes]);

  useEffect(() => {
    captureRequestRef.current = captureRequest;
  }, [captureRequest]);

  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  useEffect(() => {
    onCaptureRef.current = onCapture;
  }, [onCapture]);

  useEffect(() => {
    onSceneErrorRef.current = onSceneError;
  }, [onSceneError]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#cbd0ca');
    const constrainedRendering = isAppleMobileBrowser();

    const defaultCameraTarget =
      resultMode && mount.clientWidth < 640
        ? new THREE.Vector3(0, -2.2, 0)
        : DEFAULT_CAMERA_TARGET.clone();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: constrainedRendering
          ? 'low-power'
          : 'high-performance',
      });
    } catch {
      onSceneErrorRef.current();
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = constrainedRendering
      ? THREE.PCFShadowMap
      : THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    mount.appendChild(renderer.domElement);

    const perspective = new THREE.PerspectiveCamera(
      DEFAULT_CAMERA_FOV,
      1,
      10,
      2200,
    );
    perspective.position.copy(DEFAULT_CAMERA_POSITION);
    perspective.up.copy(DEFAULT_CAMERA_UP);
    perspective.lookAt(defaultCameraTarget);

    const controls = new OrbitControls(perspective, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 24;
    controls.maxDistance = 90;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.target.copy(defaultCameraTarget);

    const hemisphere = new THREE.HemisphereLight('#eef3ec', '#877b68', 2.9);
    scene.add(hemisphere);
    const sun = new THREE.DirectionalLight('#fff5e8', 2.75);
    sun.position.set(-24, 42, 20);
    sun.castShadow = true;
    sun.shadow.intensity = 0.36;
    sun.shadow.bias = -0.00015;
    sun.shadow.normalBias = 0.025;
    sun.shadow.mapSize.set(
      constrainedRendering ? 512 : 1024,
      constrainedRendering ? 512 : 1024,
    );
    sun.shadow.camera.left = -34;
    sun.shadow.camera.right = 34;
    sun.shadow.camera.top = 34;
    sun.shadow.camera.bottom = -34;
    scene.add(sun);

    const city = new THREE.Group();
    const details = new THREE.Group();
    scene.add(city, details);

    const runtime: SceneRuntime = {
      scene,
      renderer,
      perspective,
      controls,
      city,
      details,
      colors: [],
      materialCache: new Map(),
      batchStatic:
        new URLSearchParams(window.location.search).get('scene') !==
        'unbatched',
      windowLights: [],
      frame: 0,
      transitionProgress: 1,
      matrixSize: 0,
      lastTime: performance.now(),
      scanViewHeight: 38,
      transitionStartViewHeight: 38,
      transitionStartSpherical: new THREE.Spherical().setFromVector3(
        perspective.position.clone().sub(controls.target),
      ),
      transitionStartUp: perspective.up.clone(),
      transitionStartTarget: controls.target.clone(),
      wasScanning: false,
      captureRequest,
      pendingCaptureRequest: null,
      frameInterval: constrainedRendering ? 1000 / 30 : 0,
      resize: () => {},
    };
    runtimeRef.current = runtime;

    const resize = () => {
      const width = mount.clientWidth;
      const height = mount.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height);
      perspective.aspect = width / height;
      const aspect = width / height;
      const modelSize = runtime.matrixSize + QUIET_ZONE * 2 + 5;
      const vertical = aspect < 1 ? modelSize / aspect : modelSize;
      runtime.scanViewHeight = vertical;
      const communityFitDistance =
        vertical /
        (2 * Math.tan(THREE.MathUtils.degToRad(DEFAULT_CAMERA_FOV) / 2));
      controls.maxDistance = Math.max(90, communityFitDistance * 1.12);
      perspective.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    runtime.resize = resize;
    observer.observe(mount);
    resize();

    const topPosition = new THREE.Vector3(0, SCAN_CAMERA_HEIGHT, 0.01);
    const topTarget = new THREE.Vector3(0, 0, 0);
    const defaultSpherical = new THREE.Spherical().setFromVector3(
      DEFAULT_CAMERA_POSITION.clone().sub(defaultCameraTarget),
    );
    const topSpherical = new THREE.Spherical().setFromVector3(
      topPosition.clone().sub(topTarget),
    );
    const cameraSpherical = new THREE.Spherical();
    const cameraOffset = new THREE.Vector3();
    const defaultViewHeight =
      2 *
      DEFAULT_CAMERA_POSITION.distanceTo(defaultCameraTarget) *
      Math.tan(THREE.MathUtils.degToRad(DEFAULT_CAMERA_FOV) / 2);
    const daySky = new THREE.Color('#cbd0ca');
    const nightSky = new THREE.Color('#17242d');
    const dayLight = new THREE.Color('#fff5e5');
    const nightLight = new THREE.Color('#a9c2eb');
    const dayHemisphere = new THREE.Color('#eef3ec');
    const nightHemisphere = new THREE.Color('#829ac2');
    const dayGround = new THREE.Color('#877b68');
    const nightGround = new THREE.Color('#172027');
    const dayWindow = new THREE.Color('#b7c8c6');
    const nightWindow = new THREE.Color('#deb36d');
    const lightingColor = new THREE.Color();
    const skyColor = new THREE.Color();
    const groundColor = new THREE.Color();

    let contextLost = false;
    let failed = false;
    const failScene = (error?: unknown) => {
      if (failed) return;
      failed = true;
      cancelAnimationFrame(runtime.frame);
      console.error('[QRscape] 3D rendering stopped', error);
      onSceneErrorRef.current();
    };
    const render = (now: number) => {
      if (failed || contextLost) return;
      if (
        document.hidden ||
        (runtime.frameInterval > 0 &&
          now - runtime.lastTime < runtime.frameInterval)
      ) {
        if (document.hidden) runtime.lastTime = now;
        runtime.frame = requestAnimationFrame(render);
        return;
      }
      const dt = Math.min(0.05, (now - runtime.lastTime) / 1000);
      runtime.lastTime = now;
      const scanning = scanModeRef.current;
      const requestedCapture = captureRequestRef.current;
      const captureRequested = requestedCapture !== runtime.captureRequest;
      if (captureRequested) {
        runtime.captureRequest = requestedCapture;
        runtime.pendingCaptureRequest = scanning ? requestedCapture : null;
      }
      if (!scanning) runtime.pendingCaptureRequest = null;

      if (scanning !== runtime.wasScanning || (scanning && captureRequested)) {
        runtime.transitionStartSpherical.setFromVector3(
          perspective.position.clone().sub(controls.target),
        );
        runtime.transitionStartUp.copy(perspective.up);
        runtime.transitionStartTarget.copy(controls.target);
        runtime.transitionStartViewHeight =
          2 *
          perspective.position.distanceTo(controls.target) *
          Math.tan(THREE.MathUtils.degToRad(perspective.fov) / 2);
        runtime.transitionProgress = 0;
      }
      runtime.wasScanning = scanning;

      if (runtime.transitionProgress < 1) {
        runtime.transitionProgress = Math.min(
          1,
          runtime.transitionProgress + dt / 1.1,
        );
        const cameraEased =
          runtime.transitionProgress < 0.5
            ? 4 * runtime.transitionProgress ** 3
            : 1 - Math.pow(-2 * runtime.transitionProgress + 2, 3) / 2;
        const destinationSpherical = scanning ? topSpherical : defaultSpherical;
        const destinationTarget = scanning ? topTarget : defaultCameraTarget;
        const destinationViewHeight = scanning
          ? runtime.scanViewHeight
          : defaultViewHeight;
        const thetaDelta = Math.atan2(
          Math.sin(
            destinationSpherical.theta - runtime.transitionStartSpherical.theta,
          ),
          Math.cos(
            destinationSpherical.theta - runtime.transitionStartSpherical.theta,
          ),
        );

        controls.enabled = false;
        cameraSpherical.set(
          THREE.MathUtils.lerp(
            runtime.transitionStartSpherical.radius,
            destinationSpherical.radius,
            cameraEased,
          ),
          THREE.MathUtils.lerp(
            runtime.transitionStartSpherical.phi,
            destinationSpherical.phi,
            cameraEased,
          ),
          runtime.transitionStartSpherical.theta + thetaDelta * cameraEased,
        );
        controls.target.lerpVectors(
          runtime.transitionStartTarget,
          destinationTarget,
          cameraEased,
        );
        perspective.position
          .copy(cameraOffset.setFromSpherical(cameraSpherical))
          .add(controls.target);
        perspective.up
          .lerpVectors(
            runtime.transitionStartUp,
            DEFAULT_CAMERA_UP,
            cameraEased,
          )
          .normalize();
        perspective.lookAt(controls.target);
        const viewHeight = THREE.MathUtils.lerp(
          runtime.transitionStartViewHeight,
          destinationViewHeight,
          cameraEased,
        );
        const targetDistance = perspective.position.distanceTo(controls.target);
        perspective.fov = THREE.MathUtils.radToDeg(
          2 * Math.atan(viewHeight / 2 / targetDistance),
        );
        perspective.updateProjectionMatrix();
      } else {
        controls.enabled = true;
        controls.update();
      }

      const hour = timeMinutesRef.current / 60;
      const solarPhase = ((hour - 6) / 12) * Math.PI;
      const solarElevation = Math.sin(solarPhase);
      const daylight = getDaylightLevel(timeMinutesRef.current);
      const windowLight = getWindowLightLevel(daylight);
      const solarAzimuth = ((hour - 6) / 24) * Math.PI * 2;
      const lightAzimuth =
        solarElevation > -0.08 ? solarAzimuth : solarAzimuth + Math.PI;
      const lightElevation = Math.max(0.16, Math.abs(solarElevation));

      sun.position.set(
        Math.cos(lightAzimuth) * 48,
        8 + lightElevation * 48,
        Math.sin(lightAzimuth) * 38,
      );
      sun.color.copy(lightingColor.copy(nightLight).lerp(dayLight, daylight));
      sun.intensity = THREE.MathUtils.lerp(0.34, 2.75, daylight);
      hemisphere.color.copy(
        lightingColor.copy(nightHemisphere).lerp(dayHemisphere, daylight),
      );
      hemisphere.groundColor.copy(
        groundColor.copy(nightGround).lerp(dayGround, daylight),
      );
      hemisphere.intensity = THREE.MathUtils.lerp(1.15, 2.9, daylight);
      if (scene.background instanceof THREE.Color) {
        scene.background.copy(skyColor.copy(nightSky).lerp(daySky, daylight));
      }
      renderer.toneMappingExposure = THREE.MathUtils.lerp(0.76, 1.02, daylight);
      runtime.windowLights.forEach((material) => {
        material.color.copy(dayWindow).lerp(nightWindow, windowLight);
        material.emissiveIntensity = 1.25 * windowLight;
      });

      try {
        renderer.render(scene, perspective);
      } catch (error) {
        failScene(error);
        return;
      }
      if (
        scanning &&
        runtime.transitionProgress >= 1 &&
        runtime.pendingCaptureRequest !== null
      ) {
        runtime.pendingCaptureRequest = null;
        try {
          onCaptureRef.current(captureSquareImage(renderer.domElement));
        } catch {
          onCaptureRef.current(null);
        }
      }
      runtime.frame = requestAnimationFrame(render);
    };

    let contextLostTimer: number | null = null;
    const handleContextLost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      cancelAnimationFrame(runtime.frame);
      if (contextLostTimer !== null) window.clearTimeout(contextLostTimer);
      contextLostTimer = window.setTimeout(() => {
        failScene(new Error('WebGL context was not restored'));
      }, 3000);
    };
    const handleContextRestored = () => {
      contextLost = false;
      if (!failed) {
        runtime.lastTime = performance.now();
        runtime.frame = requestAnimationFrame(render);
      }
      if (contextLostTimer !== null) {
        window.clearTimeout(contextLostTimer);
        contextLostTimer = null;
      }
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener(
      'webglcontextrestored',
      handleContextRestored,
    );
    runtime.frame = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(runtime.frame);
      if (contextLostTimer !== null) window.clearTimeout(contextLostTimer);
      renderer.domElement.removeEventListener(
        'webglcontextlost',
        handleContextLost,
      );
      renderer.domElement.removeEventListener(
        'webglcontextrestored',
        handleContextRestored,
      );
      observer.disconnect();
      controls.dispose();
      clearGroup(city);
      clearGroup(details);
      runtime.materialCache.clear();
      renderer.dispose();
      renderer.domElement.remove();
      runtimeRef.current = null;
    };
  }, [resultMode]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    try {
      buildCity(runtime, matrix);
      runtime.resize();
      runtime.renderer.render(runtime.scene, runtime.perspective);
    } catch (error) {
      console.error('[QRscape] Scene initialization failed', error);
      onSceneErrorRef.current();
      return;
    }
    const readyFrame = requestAnimationFrame(() => onReadyRef.current());

    return () => cancelAnimationFrame(readyFrame);
  }, [matrix]);

  return <div ref={mountRef} className="absolute inset-0" aria-hidden="true" />;
}

type HiddenCityProps = {
  mode?: 'create' | 'result';
  initialContent?: string;
  showResultTitle?: boolean;
};

function HangingResultTitle({ timeMinutes }: { timeMinutes: number }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const signRef = useRef<HTMLDivElement>(null);
  const leftRopeRef = useRef<SVGPathElement>(null);
  const rightRopeRef = useRef<SVGPathElement>(null);
  const leftAnchorRef = useRef<SVGCircleElement>(null);
  const rightAnchorRef = useRef<SVGCircleElement>(null);
  const frameRef = useRef<number | null>(null);
  const positionRef = useRef({ x: 0, y: 0 });
  const velocityRef = useRef({ x: 0, y: 0 });
  const dragRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
    lastTime: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const ropeLength = 30;
  const maxLift = 14;
  const maxSway = 24;

  const daylight = getDaylightLevel(timeMinutes);
  const windowLight = getWindowLightLevel(daylight);
  const titleColor = useMemo(
    () =>
      new THREE.Color('#26372e')
        .lerp(new THREE.Color('#deb36d'), windowLight)
        .getStyle(),
    [windowLight],
  );

  const applyPose = useCallback(
    (requestedX: number, requestedY: number) => {
      const stage = stageRef.current;
      const sign = signRef.current;
      if (!stage || !sign) return;

      const x = THREE.MathUtils.clamp(requestedX, -maxSway, maxSway);
      const tautLift = -(
        ropeLength - Math.sqrt(Math.max(0, ropeLength ** 2 - x ** 2))
      );
      const y = Math.min(
        THREE.MathUtils.clamp(requestedY, -maxLift, 0),
        tautLift,
      );
      positionRef.current = { x, y };

      const angle = THREE.MathUtils.clamp(
        x * 0.23 + velocityRef.current.x * 0.006,
        -7,
        7,
      );
      sign.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${angle}deg)`;

      const width = stage.clientWidth;
      const radians = THREE.MathUtils.degToRad(angle);
      const cosine = Math.cos(radians);
      const sine = Math.sin(radians);
      const anchors = [
        {
          ratio: 0.27,
          path: leftRopeRef.current,
          cap: leftAnchorRef.current,
          bend: -1,
        },
        {
          ratio: 0.73,
          path: rightRopeRef.current,
          cap: rightAnchorRef.current,
          bend: 1,
        },
      ];

      anchors.forEach(({ ratio, path, cap, bend }) => {
        if (!path || !cap) return;
        const anchorX = width * ratio;
        const localX = (ratio - 0.5) * width;
        const endX = width / 2 + x + localX * cosine;
        const endY = ropeLength + y + localX * sine;
        const distance = Math.hypot(endX - anchorX, endY - 2);
        const slack = Math.max(0, ropeLength - distance);
        const controlX = (anchorX + endX) / 2 + bend * slack * 0.32;
        const controlY = (2 + endY) / 2 + slack * 0.78;

        cap.setAttribute('cx', anchorX.toFixed(2));
        path.setAttribute(
          'd',
          `M ${anchorX.toFixed(2)} 2 Q ${controlX.toFixed(2)} ${controlY.toFixed(2)} ${endX.toFixed(2)} ${endY.toFixed(2)}`,
        );
      });
    },
    [maxLift, maxSway, ropeLength],
  );

  const stopSwing = useCallback(() => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
  }, []);

  const startSwing = useCallback(() => {
    stopSwing();
    let previousTime = performance.now();

    const swing = (now: number) => {
      const dt = Math.min(0.032, (now - previousTime) / 1000);
      previousTime = now;
      const position = positionRef.current;
      const velocity = velocityRef.current;
      const accelerationX = -50 * position.x - 8.8 * velocity.x;
      const accelerationY = -84 * position.y - 11.2 * velocity.y;
      velocity.x += accelerationX * dt;
      velocity.y += accelerationY * dt;
      applyPose(position.x + velocity.x * dt, position.y + velocity.y * dt);

      if (
        Math.abs(positionRef.current.x) < 0.03 &&
        Math.abs(positionRef.current.y) < 0.03 &&
        Math.abs(velocity.x) < 0.08 &&
        Math.abs(velocity.y) < 0.08
      ) {
        velocityRef.current = { x: 0, y: 0 };
        applyPose(0, 0);
        frameRef.current = null;
        return;
      }

      frameRef.current = requestAnimationFrame(swing);
    };

    frameRef.current = requestAnimationFrame(swing);
  }, [applyPose, stopSwing]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const resizeObserver = new ResizeObserver(() => {
      applyPose(positionRef.current.x, positionRef.current.y);
    });
    resizeObserver.observe(stage);
    applyPose(0, 0);

    return () => {
      resizeObserver.disconnect();
      stopSwing();
    };
  }, [applyPose, stopSwing]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    stopSwing();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
      lastTime: performance.now(),
    };
    velocityRef.current = { x: 0, y: 0 };
    setDragging(true);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    event.stopPropagation();
    const now = performance.now();
    const dt = Math.max(0.008, (now - drag.lastTime) / 1000);
    const deltaX = event.clientX - drag.lastX;
    const deltaY = event.clientY - drag.lastY;
    velocityRef.current = {
      x: THREE.MathUtils.clamp(deltaX / dt, -280, 280),
      y: THREE.MathUtils.clamp(deltaY / dt, -220, 220),
    };
    applyPose(positionRef.current.x + deltaX, positionRef.current.y + deltaY);
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    drag.lastTime = now;
  };

  const releasePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    event.stopPropagation();
    dragRef.current = null;
    setDragging(false);
    velocityRef.current.x *= 0.5;
    velocityRef.current.y *= 0.35;
    startSwing();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    velocityRef.current = {
      x:
        event.key === 'ArrowLeft'
          ? -110
          : event.key === 'ArrowRight'
            ? 110
            : velocityRef.current.x,
      y: event.key === 'ArrowUp' ? -105 : velocityRef.current.y,
    };
    startSwing();
  };

  return (
    <div className="pointer-events-none absolute left-1/2 top-1.5 z-20 -translate-x-1/2 sm:top-2">
      <div ref={stageRef} className="relative w-[min(92vw,430px)] pt-[30px]">
        <svg
          className="pointer-events-none absolute inset-x-0 top-0 h-16 w-full overflow-visible"
          aria-hidden="true"
        >
          <circle ref={leftAnchorRef} cy="2" r="2.6" fill="#56665d" />
          <circle ref={rightAnchorRef} cy="2" r="2.6" fill="#56665d" />
          <path
            ref={leftRopeRef}
            fill="none"
            stroke="#69776f"
            strokeWidth="2"
            strokeDasharray="2.5 2.1"
            strokeLinecap="round"
          />
          <path
            ref={rightRopeRef}
            fill="none"
            stroke="#69776f"
            strokeWidth="2"
            strokeDasharray="2.5 2.1"
            strokeLinecap="round"
          />
        </svg>
        <div
          ref={signRef}
          className={`hanging-result-sign pointer-events-auto origin-top touch-none select-none rounded-full border border-white/28 bg-white/28 px-5 py-2.5 text-center font-semibold tracking-[0.06em] shadow-[0_8px_28px_rgba(8,18,22,0.16)] outline-none backdrop-blur-2xl backdrop-saturate-150 transition-colors duration-700 ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
          tabIndex={0}
          aria-label={`可左右拨动或向上推动的${siteConfig.sign.chinese}标牌`}
          onKeyDown={handleKeyDown}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={releasePointer}
          onPointerCancel={releasePointer}
          style={{
            WebkitTextSizeAdjust: '100%',
            textSizeAdjust: '100%',
            color: titleColor,
            textShadow:
              windowLight > 0.08
                ? `0 0 ${Math.round(4 + windowLight * 10)}px rgba(222,179,109,${0.18 + windowLight * 0.42})`
                : 'none',
          }}
        >
          <span>{siteConfig.sign.chinese}</span>
          <span className="uppercase tracking-[0.16em]">
            {siteConfig.sign.english}
          </span>
        </div>
      </div>
    </div>
  );
}

export function CityLoading({
  complete = false,
  label = '正在载入社区',
}: {
  complete?: boolean;
  label?: string;
}) {
  return (
    <div
      className={`fixed inset-0 z-50 grid place-items-center bg-[#cbd0ca] transition-[opacity,visibility] duration-700 ease-out ${
        complete
          ? 'pointer-events-none invisible opacity-0'
          : 'visible opacity-100'
      }`}
      role="status"
      aria-live="polite"
      aria-hidden={complete}
    >
      <div className="flex flex-col items-center text-[#2e4137]">
        <div className="city-loader" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
          <span />
        </div>
        <p className="mt-5 text-lg font-semibold tracking-[0.14em]">
          {siteConfig.sign.chinese}
        </p>
        <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-[0.28em] text-[#53675c]">
          {siteConfig.sign.english}
        </p>
        <span className="sr-only">{label}</span>
      </div>
    </div>
  );
}

export function HiddenCity({
  mode = 'create',
  initialContent,
  showResultTitle = false,
}: HiddenCityProps) {
  const resultMode = mode === 'result';
  const fallbackContent = resultMode ? RESULT_DEFAULT_CONTENT : DEFAULT_CONTENT;
  const startingContent = initialContent?.trim() || fallbackContent;
  const [draft, setDraft] = useState(startingContent);
  const [content, setContent] = useState(startingContent);
  const [timeMinutes, setTimeMinutes] = useState(INITIAL_TIME_MINUTES);
  const [scanMode, setScanMode] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const [captureRequest, setCaptureRequest] = useState(0);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureFailed, setCaptureFailed] = useState(false);
  const [captureFlash, setCaptureFlash] = useState(false);
  const [sceneError, setSceneError] = useState(false);
  const loadingStartedAt = useRef(Date.now());
  const readyTimerRef = useRef<number | null>(null);
  const matrix = useMemo(() => {
    try {
      return createMatrix(content);
    } catch {
      return createMatrix(fallbackContent);
    }
  }, [content, fallbackContent]);

  useEffect(() => {
    setTimeMinutes(getCurrentTimeMinutes());
  }, []);

  useEffect(() => {
    if (!resultMode) return;
    setDraft(startingContent);
    setContent(startingContent);
    setScanMode(false);
    setCapturedImage(null);
    setIsCapturing(false);
  }, [resultMode, startingContent]);

  useEffect(() => {
    if (!capturedImage) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCapturedImage(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [capturedImage]);

  useEffect(
    () => () => {
      if (readyTimerRef.current !== null) {
        window.clearTimeout(readyTimerRef.current);
      }
    },
    [],
  );

  const handleSceneReady = useCallback(() => {
    if (readyTimerRef.current !== null) return;

    const remaining = Math.max(
      0,
      650 - (Date.now() - loadingStartedAt.current),
    );
    readyTimerRef.current = window.setTimeout(() => {
      setSceneReady(true);
      readyTimerRef.current = null;
    }, remaining);
  }, []);

  const handleCapture = useCallback((image: string | null) => {
    setIsCapturing(false);
    if (!image) {
      setCaptureFailed(true);
      return;
    }

    setCaptureFailed(false);
    setCaptureFlash(true);
    setCapturedImage(image);
  }, []);

  const handleSceneError = useCallback(() => {
    setIsCapturing(false);
    setSceneReady(true);
    setSceneError(true);
  }, []);

  const saveScanImage = () => {
    setCapturedImage(null);
    setCaptureFailed(false);
    setCaptureFlash(false);
    setIsCapturing(true);
    setCaptureRequest((request) => request + 1);
  };

  const returnToCommunity = () => {
    setScanMode(false);
    setIsCapturing(false);
    setCaptureFailed(false);
  };

  const regenerate = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setContent(draft.trim() || DEFAULT_CONTENT);
    setScanMode(false);
    setLinkCopied(false);
  };

  const generateResultLink = async () => {
    const nextContent = draft.trim() || DEFAULT_CONTENT;
    const resultUrl = new URL('/index.html', window.location.origin);
    resultUrl.searchParams.set('content', nextContent);
    const link = resultUrl.toString();

    setContent(nextContent);
    setScanMode(false);

    try {
      await navigator.clipboard.writeText(link);
      setLinkCopied(true);
    } catch {
      const textArea = document.createElement('textarea');
      textArea.value = link;
      textArea.style.position = 'fixed';
      textArea.style.opacity = '0';
      document.body.appendChild(textArea);
      textArea.select();
      const copied = document.execCommand('copy');
      textArea.remove();
      setLinkCopied(copied);
    }
  };

  return (
    <main
      className="relative min-h-svh overflow-hidden bg-background text-foreground"
      aria-busy={!sceneReady}
    >
      {!sceneError && (
        <HiddenCityScene
          matrix={matrix}
          scanMode={scanMode}
          timeMinutes={timeMinutes}
          resultMode={resultMode}
          captureRequest={captureRequest}
          onReady={handleSceneReady}
          onCapture={handleCapture}
          onSceneError={handleSceneError}
        />
      )}

      <CityLoading
        complete={sceneReady}
        label={resultMode ? '正在载入社区' : '正在生成社区'}
      />

      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(19,28,24,0.16),transparent_28%,transparent_70%,rgba(19,28,24,0.2))]" />

      {resultMode && showResultTitle ? (
        <HangingResultTitle timeMinutes={timeMinutes} />
      ) : null}

      <header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-4 p-4 sm:p-6">
        {!resultMode ? (
          <div className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-white/35 bg-white/72 px-3 py-2 shadow-[0_12px_42px_rgba(29,38,32,0.12)] backdrop-blur-xl">
            <span className="grid size-9 place-items-center rounded-xl bg-[#294235] text-[#f5f1e7]">
              <Trees className="size-4" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#526258]">
                {siteConfig.sign.english}
              </p>
              <h1 className="text-sm font-semibold tracking-[-0.02em] text-[#1d2a22]">
                {siteConfig.sign.chinese}
              </h1>
            </div>
          </div>
        ) : null}

        <div className="hidden items-center gap-2 rounded-full border border-white/30 bg-[#223229]/72 px-3 py-2 text-xs text-white/80 shadow-lg backdrop-blur-xl sm:flex">
          <Camera className="size-3.5" aria-hidden="true" />
          拖拽旋转 · 滚轮缩放
        </div>
      </header>

      {scanMode ? (
        <section
          className={`absolute bottom-3 z-20 flex items-center gap-2 sm:bottom-6 ${
            resultMode
              ? 'inset-x-3 justify-between sm:inset-x-6'
              : 'left-3 sm:left-6'
          }`}
        >
          <Button
            type="button"
            className="h-11 rounded-full border border-white/45 bg-[#f6f3ea]/92 px-4 text-[#314137] shadow-[0_16px_44px_rgba(27,38,31,0.18)] backdrop-blur-xl hover:bg-white"
            onClick={returnToCommunity}
          >
            <ArrowUpRight aria-hidden="true" />
            返回社区
          </Button>
          {resultMode ? (
            <Button
              type="button"
              className="h-11 rounded-full border border-white/30 bg-[#2f4738]/94 px-4 text-[#f7f3e8] shadow-[0_16px_44px_rgba(27,38,31,0.22)] backdrop-blur-xl hover:bg-[#253a2e]"
              onClick={saveScanImage}
              disabled={isCapturing}
              aria-busy={isCapturing}
            >
              {isCapturing ? (
                <RefreshCw className="animate-spin" aria-hidden="true" />
              ) : (
                <Camera aria-hidden="true" />
              )}
              {isCapturing ? '校准中' : captureFailed ? '请重试' : '保存识码'}
            </Button>
          ) : null}
        </section>
      ) : resultMode ? (
        <section className="absolute inset-x-3 bottom-3 z-20 sm:inset-x-auto sm:bottom-6 sm:left-6 sm:w-[390px]">
          <div className="rounded-[22px] border border-white/40 bg-[#f6f3ea]/90 p-3 shadow-[0_20px_60px_rgba(27,38,31,0.18)] backdrop-blur-2xl">
            <div className="px-1">
              <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-[#536158]">
                <span className="flex items-center gap-1.5">
                  <Clock3 className="size-3.5" aria-hidden="true" />
                  光照时间
                </span>
                <span className="tabular-nums">{formatTime(timeMinutes)}</span>
              </div>
              <Slider
                value={[timeMinutes]}
                min={0}
                max={MINUTES_PER_DAY - 1}
                step={15}
                onValueChange={(value) =>
                  setTimeMinutes(
                    typeof value === 'number' ? value : (value[0] ?? 720),
                  )
                }
                aria-label="光照时间"
                className="[&_[data-slot=slider-range]]:bg-[#b78145] [&_[data-slot=slider-thumb]]:border-[#8d6339]"
              />
              <div className="mt-1.5 flex justify-between text-[9px] tabular-nums text-[#899088]">
                <span>00:00</span>
                <span>06:00</span>
                <span>12:00</span>
                <span>18:00</span>
                <span>24:00</span>
              </div>
            </div>
            <div className="mt-2 flex items-center justify-end border-t border-[#d6d8cf]/80 px-1 pt-2">
              <Button
                type="button"
                variant="outline"
                className="h-10 rounded-xl border-[#c4cbc1] bg-white/65 px-3 text-[#314137] hover:bg-white"
                onClick={() => setScanMode(true)}
              >
                <ScanLine aria-hidden="true" />
                俯视扫码
              </Button>
            </div>
          </div>
        </section>
      ) : (
        <section className="absolute inset-x-3 bottom-3 z-20 sm:inset-x-auto sm:bottom-6 sm:left-6 sm:w-[390px]">
          <div className="rounded-[24px] border border-white/40 bg-[#f6f3ea]/90 p-3 shadow-[0_24px_70px_rgba(27,38,31,0.2)] backdrop-blur-2xl sm:p-4">
            <div className="mb-3 flex items-start justify-between gap-4 px-1">
              <div>
                <div className="flex items-center gap-2 text-xs font-medium text-[#556359]">
                  <Leaf className="size-3.5" aria-hidden="true" />
                  真实二维码约束
                </div>
                <p className="mt-1 text-[11px] text-[#6d756f]">
                  {matrix.length} × {matrix.length} 模块 · M 级纠错
                </p>
              </div>
              <span className="rounded-full bg-[#dce4d9] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#35503d]">
                City view
              </span>
            </div>

            <form
              onSubmit={regenerate}
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-2"
            >
              <label className="sr-only" htmlFor="qr-content">
                二维码内容
              </label>
              <Input
                id="qr-content"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setLinkCopied(false);
                }}
                className="h-10 border-[#c9cfc6] bg-white/70 px-3 text-[#253129] shadow-none placeholder:text-[#879088]"
                placeholder="输入短链接或文本"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
              />
              <Button
                type="submit"
                size="icon-lg"
                className="size-10 rounded-xl bg-[#2f4738] text-[#f7f3e8] hover:bg-[#253a2e]"
                aria-label="重新生成社区"
              >
                <RefreshCw aria-hidden="true" />
              </Button>

              <Button
                type="button"
                variant="outline"
                className="col-span-2 h-10 rounded-xl border-[#bfc8bd] bg-white/60 text-[#314137] hover:bg-white"
                onClick={generateResultLink}
              >
                {linkCopied ? (
                  <Check aria-hidden="true" />
                ) : (
                  <Link2 aria-hidden="true" />
                )}
                {linkCopied ? '链接已复制' : '生成链接'}
              </Button>
            </form>

            <div className="mt-3 grid grid-cols-[1fr_auto] items-center gap-4 border-t border-[#d6d8cf] px-1 pt-3">
              <div>
                <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-[#536158]">
                  <span className="flex items-center gap-1.5">
                    <Clock3 className="size-3.5" aria-hidden="true" />
                    光照时间
                  </span>
                  <span className="tabular-nums">
                    {formatTime(timeMinutes)}
                  </span>
                </div>
                <Slider
                  value={[timeMinutes]}
                  min={0}
                  max={MINUTES_PER_DAY - 1}
                  step={15}
                  onValueChange={(value) =>
                    setTimeMinutes(
                      typeof value === 'number' ? value : (value[0] ?? 720),
                    )
                  }
                  aria-label="光照时间"
                  className="[&_[data-slot=slider-range]]:bg-[#b78145] [&_[data-slot=slider-thumb]]:border-[#8d6339]"
                />
                <div className="mt-1.5 flex justify-between text-[9px] tabular-nums text-[#899088]">
                  <span>00:00</span>
                  <span>06:00</span>
                  <span>12:00</span>
                  <span>18:00</span>
                  <span>24:00</span>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                className="h-10 rounded-xl border-[#c4cbc1] bg-white/65 px-3 text-[#314137] hover:bg-white"
                onClick={() => setScanMode(true)}
              >
                <ScanLine aria-hidden="true" />
                俯视扫码
              </Button>
            </div>
          </div>
        </section>
      )}

      {captureFlash ? (
        <div
          className="capture-flash pointer-events-none fixed inset-0 z-50 bg-white"
          aria-hidden="true"
          onAnimationEnd={() => setCaptureFlash(false)}
        />
      ) : null}

      {capturedImage ? (
        <div
          className="fixed inset-0 z-40 grid place-items-center bg-[#102019]/42 p-4 backdrop-blur-sm sm:p-8"
          role="dialog"
          aria-modal="true"
          aria-label="保存识码图片"
          onClick={() => setCapturedImage(null)}
        >
          <div
            className="photo-preview w-full max-w-[min(88vw,680px)] rounded-[26px] border border-white/40 bg-[#f6f3ea]/94 p-3 shadow-[0_28px_90px_rgba(7,18,13,0.38)] backdrop-blur-2xl sm:p-4"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-4 px-1">
              <div>
                <p className="text-sm font-semibold text-[#27382f]">保存识码</p>
                <p className="mt-0.5 text-[11px] text-[#68756d]">
                  在微信中长按下方图片识别二维码
                </p>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="rounded-full text-[#415047] hover:bg-[#dfe4db]"
                aria-label="关闭图片"
                onClick={() => setCapturedImage(null)}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
            <img
              src={capturedImage}
              alt="俯视二维码社区，可长按识别"
              className="mx-auto block aspect-square max-h-[72svh] w-auto max-w-full rounded-2xl bg-[#cbd0ca] shadow-inner"
            />
          </div>
        </div>
      ) : null}

      {sceneError ? (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-[#cbd0ca] p-6"
          role="alert"
        >
          <div className="w-full max-w-sm rounded-[26px] border border-white/45 bg-[#f6f3ea]/92 p-6 text-center shadow-[0_24px_70px_rgba(27,38,31,0.2)] backdrop-blur-xl">
            <span className="mx-auto grid size-11 place-items-center rounded-full bg-[#dce4d9] text-[#385142]">
              <TriangleAlert className="size-5" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-lg font-semibold text-[#26372e]">
              3D 场景暂时无法显示
            </h2>
            <p className="mt-2 text-sm leading-6 text-[#647168]">
              浏览器中断了图形渲染。关闭其他 3D 页面后，可以重新载入此页面。
            </p>
            <Button
              type="button"
              className="mt-5 h-11 rounded-full bg-[#2f4738] px-5 text-[#f7f3e8] hover:bg-[#253a2e]"
              onClick={() => window.location.reload()}
            >
              <RefreshCw aria-hidden="true" />
              重新载入
            </Button>
          </div>
        </div>
      ) : null}

      {!scanMode && !resultMode ? (
        <div className="pointer-events-none absolute bottom-5 right-5 hidden max-w-[240px] rounded-2xl border border-white/25 bg-[#26372e]/68 p-3 text-[11px] leading-relaxed text-white/70 shadow-lg backdrop-blur-xl lg:block">
          俯视扫码只改变相机视角，保留当前时间与光影设置。
        </div>
      ) : null}
    </main>
  );
}
