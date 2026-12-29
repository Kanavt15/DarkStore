import { findCells, type Cell, type StorePlan, type Walk } from '@darkstore/contracts';
import {
  AmbientLight,
  BoxGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  OrthographicCamera,
  PCFShadowMap,
  Scene,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import type { Walker } from './store-plan';
import { isWalking, walkPosition } from './walk-position';

/*
 * The store floor as a small model, seen from above at an angle. This file is loaded
 * only when the 3D view is shown, and draws only when something has changed.
 */

export interface SceneData {
  flagged: ReadonlySet<string>;
  selected: string | undefined;
  walkers: Walker[];
}

export interface StoreScene {
  update: (data: SceneData) => void;
  /** Turns the model, in radians. */
  turn: (by: number) => void;
  dispose: () => void;
}

const RACK_HEIGHT = 1.7;
const WALL_HEIGHT = 0.9;
/** How high the camera looks down from, in radians above the floor. */
const TILT = 0.82;
const FIRST_ANGLE = -0.5;

/** Colours are the page's own, so the model and the flat plan always match. */
function readColours(element: HTMLElement) {
  const style = getComputedStyle(element);
  const read = (name: string) => new Color(style.getPropertyValue(`--color-${name}`).trim());
  return {
    floor: read('floor'),
    panel: read('panel'),
    line: read('line'),
    rack: read('rack'),
    ink: read('ink'),
    steel: read('steel'),
    petrol: read('petrol'),
    tape: read('tape'),
  };
}

/** A name that stays the same size and readable while the model turns under it. */
function addLabel(layer: HTMLElement, text: string, className: string, at: Vector3) {
  const element = document.createElement('span');
  element.textContent = text;
  element.className = `absolute top-0 left-0 whitespace-nowrap leading-none ${className}`;
  layer.append(element);
  return { element, at };
}
type Label = ReturnType<typeof addLabel>;

/** Throws if the browser cannot draw in 3D; callers then show the flat plan. */
export function createStoreScene(
  container: HTMLElement,
  plan: StorePlan,
  options: { reduceMotion: boolean; onLost: () => void },
): StoreScene {
  const { rows } = plan.layout;
  const [width, depth] = [rows[0]!.length, rows.length];
  const colours = readColours(container);
  /** The middle of a cell. The model is centred, so it turns around its own middle. */
  const place = ({ x, y }: Cell, height = 0) =>
    new Vector3(x + 0.5 - width / 2, height, y + 0.5 - depth / 2);

  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const canvas = renderer.domElement;
  canvas.className = 'block size-full';
  const labels = document.createElement('div');
  labels.className = 'pointer-events-none absolute inset-0 overflow-hidden';
  container.append(canvas, labels);

  const scene = new Scene();
  const box = new BoxGeometry(1, 1, 1);
  const materials: Material[] = [];
  const paint = (color: Color) => {
    const material = new MeshLambertMaterial({ color });
    materials.push(material);
    return material;
  };

  // Together they show the top of the floor in very nearly its own colour.
  scene.add(new AmbientLight(0xffffff, 1.7));
  const sun = new DirectionalLight(0xffffff, 1.8);
  sun.position.set(-width * 0.35, 22, depth * 0.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const reach = width * 0.62;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach });
  scene.add(sun);

  /** Many boxes of one material, drawn together. */
  function addBoxes(
    material: Material,
    boxes: { at: Vector3; size: [number, number, number] }[],
  ): InstancedMesh {
    const mesh = new InstancedMesh(box, material, boxes.length);
    boxes.forEach(({ at, size }, index) => {
      mesh.setMatrixAt(index, new Matrix4().makeScale(...size).setPosition(at));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }

  addBoxes(paint(colours.floor), [
    { at: new Vector3(0, -0.15, 0), size: [width, 0.3, depth] },
  ]).castShadow = false;
  addBoxes(
    paint(colours.line),
    rows.flatMap((row, y) =>
      [...row].flatMap((cell, x) =>
        cell === '#'
          ? [
              {
                at: place({ x, y }, WALL_HEIGHT / 2),
                size: [1, WALL_HEIGHT, 1] as [number, number, number],
              },
            ]
          : [],
      ),
    ),
  );
  addBoxes(
    paint(colours.petrol),
    findCells(plan.layout, 'P').map((cell) => ({ at: place(cell, 0.45), size: [1, 0.9, 0.8] })),
  );

  // Each bay has goods on three boards, under a lid. Low stock colours the goods and the
  // lid, so it can be seen from every side. One box per bay and height, bay by bay.
  const perBay = (heights: number[], size: [number, number, number]) =>
    plan.shelves.flatMap((shelf) => heights.map((height) => ({ at: place(shelf, height), size })));
  const LEVELS = [0.32, 0.85, 1.38];
  const white = paint(new Color(0xffffff));
  addBoxes(paint(colours.steel), perBay([0.06, 0.6, 1.13], [0.96, 0.06, 0.98]));
  const goods = addBoxes(white, perBay(LEVELS, [0.84, 0.4, 0.86]));
  const lids = addBoxes(white, perBay([RACK_HEIGHT], [0.96, 0.08, 0.96]));

  const marker = new Mesh(box, paint(colours.ink));
  marker.scale.set(1.12, RACK_HEIGHT + 0.12, 1.12);
  marker.castShadow = true;
  marker.visible = false;
  scene.add(marker);
  const markerLabel = addLabel(
    labels,
    '',
    'rounded-sm bg-ink px-2 pt-1.5 pb-1 font-bold text-panel',
    new Vector3(),
  );

  const fixedLabels: Label[] = [];
  const racks = new Map<string, Cell>();
  for (const { code, x, y } of plan.shelves) {
    const letter = code.split('-')[0]!;
    if (y < (racks.get(letter)?.y ?? Infinity)) racks.set(letter, { x, y });
  }
  for (const [letter, { x, y }] of racks) {
    const at = place({ x, y: y - 0.9 }, 0.9);
    const look = 'rounded-sm bg-panel px-1 pt-0.5 text-xs font-bold text-ink';
    fixedLabels.push(addLabel(labels, letter, look, at));
  }
  const [desk] = findCells(plan.layout, 'P');
  if (desk) {
    const at = place({ x: desk.x + 0.5, y: desk.y + 1.4 }, 1);
    const look = 'rounded-sm bg-panel px-1 pt-0.5 text-xs font-bold text-petrol';
    fixedLabels.push(addLabel(labels, 'Packing', look, at));
  }

  // People, and the routes they follow.
  const bodyShape = new CapsuleGeometry(0.34, 0.75, 6, 16);
  const baseShape = new CylinderGeometry(0.62, 0.62, 0.08, 24);
  const bodyPaint = paint(colours.petrol);
  const basePaint = paint(colours.panel);
  const routePaint = new MeshBasicMaterial({ color: colours.petrol });
  materials.push(routePaint);
  const people = new Map<
    string,
    { figure: Group; label: Label; walk: Walk; at: Cell; route: InstancedMesh | undefined }
  >();

  function addPerson(walker: Walker) {
    const figure = new Group();
    const body = new Mesh(bodyShape, bodyPaint);
    body.position.y = 0.85;
    body.castShadow = true;
    const base = new Mesh(baseShape, basePaint);
    base.position.y = 0.06;
    figure.add(body, base);
    scene.add(figure);
    const look = 'rounded-sm bg-petrol px-1.5 pt-1 pb-0.5 text-xs font-bold text-panel';
    return {
      figure,
      label: addLabel(labels, walker.name, look, new Vector3()),
      walk: walker.walk,
      at: positionNow(walker.walk),
      route: undefined,
    };
  }

  /** A line to the next shelf, then dots for the rest of the trip. */
  function drawRoute({ path, nextStop }: Walk): InstancedMesh {
    const boxes = path.slice(1).map((cell, index) => {
      const from = place(path[index]!, 0.05);
      const to = place(cell, 0.05);
      const isNext = index < nextStop;
      const size: [number, number, number] = !isNext
        ? [0.2, 0.04, 0.2]
        : from.x === to.x
          ? [0.24, 0.05, 1.24]
          : [1.24, 0.05, 0.24];
      return { at: isNext ? from.add(to).multiplyScalar(0.5) : to, size };
    });
    const mesh = addBoxes(routePaint, boxes);
    mesh.castShadow = false;
    return mesh;
  }

  // Someone who asked for less motion sees people at the shelf they are heading for.
  const positionNow = (walk: Walk) =>
    walkPosition(walk, options.reduceMotion ? Infinity : Date.now());

  const camera = new OrthographicCamera();
  let angle = FIRST_ANGLE;

  function aimCamera() {
    const distance = 60;
    camera.position.set(
      Math.sin(angle) * Math.cos(TILT) * distance,
      Math.sin(TILT) * distance,
      Math.cos(angle) * Math.cos(TILT) * distance,
    );
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    // Zoom so that the whole floor fits, whichever way it is turned.
    let [across, up] = [0, 0];
    for (const x of [-width / 2, width / 2]) {
      for (const z of [-depth / 2, depth / 2]) {
        for (const y of [0, RACK_HEIGHT]) {
          const corner = new Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse);
          across = Math.max(across, Math.abs(corner.x));
          up = Math.max(up, Math.abs(corner.y));
        }
      }
    }
    const shape = container.clientWidth / Math.max(1, container.clientHeight);
    const half = Math.max(up, across / shape) * 1.05;
    Object.assign(camera, { left: -half * shape, right: half * shape, top: half, bottom: -half });
    Object.assign(camera, { near: 1, far: 120 });
    camera.updateProjectionMatrix();
  }

  function moveLabel({ element, at }: Label) {
    const point = at.clone().project(camera);
    const x = ((point.x + 1) / 2) * container.clientWidth;
    const y = ((1 - point.y) / 2) * container.clientHeight;
    element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
  }

  let frame = 0;
  let lastDrawn = 0;
  function draw(time: number) {
    frame = 0;
    const seconds = Math.min(0.1, (time - lastDrawn) / 1000);
    lastDrawn = time;
    let isMoving = false;
    for (const person of people.values()) {
      const target = positionNow(person.walk);
      const gap = Math.hypot(target.x - person.at.x, target.y - person.at.y);
      // A picker who was quicker than the simulation glides to catch up.
      const step = options.reduceMotion || gap < 0.02 ? 1 : 1 - Math.exp(-seconds * 6);
      person.at = {
        x: person.at.x + (target.x - person.at.x) * step,
        y: person.at.y + (target.y - person.at.y) * step,
      };
      person.figure.position.copy(place(person.at));
      person.label.at = place(person.at, 2.3);
      moveLabel(person.label);
      isMoving ||= step < 1 || (!options.reduceMotion && isWalking(person.walk, Date.now()));
    }
    fixedLabels.forEach(moveLabel);
    moveLabel(markerLabel);
    renderer.render(scene, camera);
    if (isMoving) requestDraw();
  }
  function requestDraw() {
    frame ||= requestAnimationFrame(draw);
  }

  const resizing = new ResizeObserver(() => {
    renderer.setSize(container.clientWidth, container.clientHeight, false);
    aimCamera();
    // Drawn at once, because resizing clears the canvas and would let it flash.
    cancelAnimationFrame(frame);
    draw(performance.now());
  });
  resizing.observe(container);

  function turn(by: number) {
    angle += by;
    aimCamera();
    requestDraw();
  }

  // Dragging sideways turns the model. Up and down still scrolls the page on a phone.
  canvas.style.touchAction = 'pan-y';
  canvas.style.cursor = 'grab';
  let grabbedAt: number | undefined;
  canvas.addEventListener('pointerdown', (event) => {
    grabbedAt = event.clientX;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (grabbedAt === undefined) return;
    turn((grabbedAt - event.clientX) * 0.008);
    grabbedAt = event.clientX;
  });
  for (const name of ['pointerup', 'pointercancel'] as const) {
    canvas.addEventListener(name, () => (grabbedAt = undefined));
  }
  canvas.addEventListener('webglcontextlost', options.onLost);

  return {
    update({ flagged, selected, walkers }) {
      const chosen = plan.shelves.find((shelf) => shelf.code === selected);
      plan.shelves.forEach(({ code }, index) => {
        const isFlagged = flagged.has(code);
        lids.setColorAt(index, isFlagged ? colours.tape : colours.steel);
        LEVELS.forEach((_, level) =>
          goods.setColorAt(index * LEVELS.length + level, isFlagged ? colours.tape : colours.panel),
        );
      });
      goods.instanceColor!.needsUpdate = true;
      lids.instanceColor!.needsUpdate = true;

      marker.visible = Boolean(chosen);
      markerLabel.element.hidden = !chosen;
      if (chosen) {
        marker.position.copy(place(chosen, RACK_HEIGHT / 2));
        markerLabel.element.textContent = chosen.code;
        markerLabel.at = place(chosen, RACK_HEIGHT + 1.9);
      }

      const present = new Set(walkers.map((walker) => walker.id));
      for (const [id, person] of people) {
        if (present.has(id)) continue;
        scene.remove(person.figure);
        person.route?.removeFromParent().dispose();
        person.label.element.remove();
        people.delete(id);
      }
      for (const walker of walkers) {
        const person = people.get(walker.id) ?? addPerson(walker);
        if (person.walk !== walker.walk || !person.route) {
          person.route?.removeFromParent().dispose();
          person.route = drawRoute(walker.walk);
        }
        person.walk = walker.walk;
        people.set(walker.id, person);
      }
      requestDraw();
    },
    turn,
    dispose() {
      cancelAnimationFrame(frame);
      resizing.disconnect();
      canvas.removeEventListener('webglcontextlost', options.onLost);
      scene.traverse((object) => {
        if (object instanceof InstancedMesh) object.dispose();
      });
      for (const shape of [box, bodyShape, baseShape]) shape.dispose();
      for (const material of materials) material.dispose();
      sun.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      labels.remove();
    },
  };
}
