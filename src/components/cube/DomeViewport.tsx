import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CellImpactResult } from '../../lib/cubeAnalysisEngine';
import {
  impactColorRgb,
  impactDiscOpacity,
  impactDiscScale,
  impactColorScaleExtents,
} from '../../lib/cubeAnalysisEngine';
import { CUBE_M, DOME_RADIUS_M } from '../../lib/cubeAnalysisConstants';
import type { EPWMetadata } from '../../lib/epwParser';
import {
  buildDetailedDomeSunPathSegments,
  domePatchSelection,
  type DomePatchSelection,
} from '../../lib/domePatchGeometry';
import { DomePanelDetail } from './DomePanelDetail';

interface DomeViewportProps {
  cells: CellImpactResult[];
  metadata?: EPWMetadata;
  showSunPath: boolean;
  selection: DomePatchSelection | null;
  onSelectionChange: (sel: DomePatchSelection | null) => void;
}

type Tri3 = [[number, number, number], [number, number, number], [number, number, number]];

function scaledTriangleVerts(cell: CellImpactResult, scale: number): Tri3 {
  const cx = cell.x;
  const cy = cell.y;
  const cz = cell.z;
  return cell.tri.map(([x, y, z]) => [
    cx + scale * (x - cx),
    cy + scale * (y - cy),
    cz + scale * (z - cz),
  ]) as Tri3;
}

function triangleMesh(
  cell: CellImpactResult,
  maxPositive: number,
  maxNegative: number,
): THREE.Mesh {
  const scale = impactDiscScale(cell.impact, maxPositive, maxNegative);
  const opacity = impactDiscOpacity(cell.impact, maxPositive, maxNegative);
  const [r, g, bCol] = impactColorRgb(cell.impact, maxPositive, maxNegative);
  const [va, vb, vc] = scaledTriangleVerts(cell, scale);

  const verts = new Float32Array([...va, ...vb, ...vc]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex([0, 1, 2]);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(r / 255, g / 255, bCol / 255),
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: opacity > 0.85,
    }),
  );
  mesh.userData.cellId = cell.id;
  return mesh;
}

function addTriangleEdges(group: THREE.Group, cell: CellImpactResult, scale: number) {
  const [va, vb, vc] = scaledTriangleVerts(cell, scale);
  const edgePts = [
    new THREE.Vector3(...va),
    new THREE.Vector3(...vb),
    new THREE.Vector3(...vc),
    new THREE.Vector3(...va),
  ];
  group.add(
    new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(edgePts),
      new THREE.LineBasicMaterial({
        color: 0x1a1a1a,
        transparent: true,
        opacity: 0.35,
      }),
    ),
  );
}

function addPanelOutline(
  group: THREE.Group,
  cell: CellImpactResult,
  style: 'selection' | 'hover',
) {
  const [va, vb, vc] = scaledTriangleVerts(cell, 1);
  const pts = [
    new THREE.Vector3(...va),
    new THREE.Vector3(...vb),
    new THREE.Vector3(...vc),
    new THREE.Vector3(...va),
  ];
  group.add(
    new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({
        color: style === 'selection' ? 0x0f172a : 0x2563eb,
        transparent: true,
        opacity: style === 'selection' ? 1 : 0.85,
      }),
    ),
  );
  const fill = new THREE.Mesh(
    (() => {
      const verts = new Float32Array([...va, ...vb, ...vc]);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      geo.setIndex([0, 1, 2]);
      return geo;
    })(),
    new THREE.MeshBasicMaterial({
      color: style === 'selection' ? 0xffffff : 0x93c5fd,
      transparent: true,
      opacity: style === 'selection' ? 0.22 : 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  group.add(fill);

  if (style === 'selection') {
    const sensorLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.02, 0),
        new THREE.Vector3(cell.x, cell.y, cell.z),
      ]),
      new THREE.LineDashedMaterial({
        color: 0x0f172a,
        dashSize: 0.06,
        gapSize: 0.04,
        transparent: true,
        opacity: 0.75,
      }),
    );
    sensorLine.computeLineDistances();
    group.add(sensorLine);
  }
}

function addNorthCompass(group: THREE.Group) {
  const compass = new THREE.Group();
  const r = DOME_RADIUS_M * 0.1;
  const se = new THREE.Vector3(1, 0, 1).normalize();
  const clearance = DOME_RADIUS_M * 0.24;
  compass.position.set(se.x * (DOME_RADIUS_M + clearance), 0.034, se.z * (DOME_RADIUS_M + clearance));

  const ringPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 40; i++) {
    const t = (i / 40) * Math.PI * 2;
    ringPts.push(new THREE.Vector3(Math.cos(t) * r, 0, Math.sin(t) * r));
  }
  compass.add(
    new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(ringPts),
      new THREE.LineBasicMaterial({ color: 0x334155 }),
    ),
  );

  const shaftLen = r * 0.78;
  const shaft = new THREE.Mesh(
    new THREE.BoxGeometry(0.014, 0.003, shaftLen),
    new THREE.MeshBasicMaterial({ color: 0x1e293b }),
  );
  shaft.position.set(0, 0.002, -shaftLen / 2);
  compass.add(shaft);

  group.add(compass);
}

const SUN_PATH_COLOR = 0x111111;

function buildSunPathGroup(
  metadata: EPWMetadata,
  width: number,
  height: number,
): { group: THREE.Group; materials: LineMaterial[] } {
  const group = new THREE.Group();
  const materials: LineMaterial[] = [];
  const year = new Date().getFullYear();
  const segments = buildDetailedDomeSunPathSegments(metadata.lat, metadata.lng, year);

  for (const seg of segments) {
    const positions: number[] = [];
    for (const p of seg.points) positions.push(p.x, p.y, p.z);
    const geo = new LineGeometry();
    geo.setPositions(positions);
    const linewidth = seg.emphasis ? 2.2 : seg.kind === 'hourly' ? 1.25 : 1.75;
    const mat = new LineMaterial({
      color: SUN_PATH_COLOR,
      linewidth,
      worldUnits: false,
      transparent: true,
      opacity: 0.88,
      depthTest: false,
    });
    mat.resolution.set(width, height);
    materials.push(mat);
    const line = new Line2(geo, mat);
    line.computeLineDistances();
    line.renderOrder = 10;
    group.add(line);
  }

  return { group, materials };
}

function clearGroup(group: THREE.Group) {
  while (group.children.length) {
    const ch = group.children[0]!;
    group.remove(ch);
    if ('geometry' in ch && ch.geometry) (ch.geometry as THREE.BufferGeometry).dispose();
    if ('material' in ch && ch.material) {
      const m = ch.material;
      if (Array.isArray(m)) m.forEach(x => x.dispose());
      else (m as THREE.Material).dispose();
    }
  }
}

export function DomeViewport({
  cells,
  metadata,
  showSunPath,
  selection,
  onSelectionChange,
}: DomeViewportProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef(selection);
  const onSelectionChangeRef = useRef(onSelectionChange);
  const sceneApiRef = useRef<{ syncSelection: (sel: DomePatchSelection | null) => void } | null>(null);
  selectionRef.current = selection;
  onSelectionChangeRef.current = onSelectionChange;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !cells.length) return;

    const w = mount.clientWidth || 640;
    const h = mount.clientHeight || 480;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf8fafc);

    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 100);
    camera.position.set(DOME_RADIUS_M * 2.6, DOME_RADIUS_M * 1.4, DOME_RADIUS_M * 2.2);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    mount.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, DOME_RADIUS_M * 0.35, 0);

    scene.add(new THREE.AmbientLight(0xffffff, 0.95));

    const domeGroup = new THREE.Group();
    const panelGroup = new THREE.Group();
    const edgeGroup = new THREE.Group();
    const pickMeshes: THREE.Mesh[] = [];
    const cellById = new Map(cells.map(c => [c.id, c]));
    const { maxPositive, maxNegative } = impactColorScaleExtents(cells);

    for (const cell of cells) {
      const mesh = triangleMesh(cell, maxPositive, maxNegative);
      panelGroup.add(mesh);
      pickMeshes.push(mesh);
      addTriangleEdges(edgeGroup, cell, impactDiscScale(cell.impact, maxPositive, maxNegative));
    }

    const selectionGroup = new THREE.Group();
    const hoverGroup = new THREE.Group();
    let hoveredId: string | null = null;

    const sunPath =
      metadata && Number.isFinite(metadata.lat) && Number.isFinite(metadata.lng)
        ? buildSunPathGroup(metadata, w, h)
        : { group: new THREE.Group(), materials: [] as LineMaterial[] };
    sunPath.group.visible = showSunPath;

    const deck = new THREE.Mesh(
      new THREE.CircleGeometry(CUBE_M / 2, 48),
      new THREE.MeshBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
      }),
    );
    deck.rotation.x = -Math.PI / 2;
    deck.position.y = 0.002;

    const sensor = new THREE.Mesh(
      new THREE.SphereGeometry(DOME_RADIUS_M * 0.04, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x1d4ed8 }),
    );
    sensor.position.set(0, 0.02, 0);

    domeGroup.add(panelGroup, edgeGroup, hoverGroup, selectionGroup, sunPath.group, deck, sensor);
    addNorthCompass(domeGroup);
    scene.add(domeGroup);

    const syncSelection = (sel: DomePatchSelection | null) => {
      clearGroup(selectionGroup);
      if (sel) {
        const cell = cellById.get(sel.cell.id);
        if (cell) addPanelOutline(selectionGroup, cell, 'selection');
      }
    };

    const syncHover = (id: string | null) => {
      clearGroup(hoverGroup);
      if (!id || id === selectionRef.current?.cell.id) return;
      const cell = cellById.get(id);
      if (cell) addPanelOutline(hoverGroup, cell, 'hover');
    };

    sceneApiRef.current = { syncSelection };
    syncSelection(selectionRef.current);
    if (selectionRef.current) hoveredId = null;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    const pickCell = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(pickMeshes, false);
      if (!hits.length) return null;
      const id = hits[0]!.object.userData.cellId as string;
      return cellById.get(id) ?? null;
    };

    const onPointerMove = (e: PointerEvent) => {
      const cell = pickCell(e.clientX, e.clientY);
      const nextId = cell?.id ?? null;
      if (nextId === hoveredId) return;
      hoveredId = nextId;
      syncHover(hoveredId);
      renderer.domElement.style.cursor = nextId ? 'pointer' : 'grab';
    };

    const onPointerDown = (e: PointerEvent) => {
      const cell = pickCell(e.clientX, e.clientY);
      if (cell) {
        const sel = domePatchSelection(cell);
        onSelectionChangeRef.current(sel);
        syncSelection(sel);
        syncHover(null);
        hoveredId = null;
        return;
      }
      onSelectionChangeRef.current(null);
      syncSelection(null);
    };

    const onPointerLeave = () => {
      hoveredId = null;
      syncHover(null);
      renderer.domElement.style.cursor = 'grab';
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.style.cursor = 'grab';

    let frame = 0;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const onResize = () => {
      const nw = mount.clientWidth;
      const nh = mount.clientHeight;
      if (!nw || !nh) return;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
      for (const mat of sunPath.materials) mat.resolution.set(nw, nh);
    };
    window.addEventListener('resize', onResize);

    return () => {
      sceneApiRef.current = null;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      controls.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
  }, [cells, metadata, showSunPath]);

  useEffect(() => {
    sceneApiRef.current?.syncSelection(selection);
  }, [selection]);

  return (
    <div className="analysis-dome-viewport relative flex h-full min-h-0 w-full flex-1 flex-col">
      <div ref={mountRef} className="analysis-dome-canvas h-full min-h-0 w-full flex-1" />

      <div className="analysis-dome-hud pointer-events-none absolute inset-0 flex flex-col justify-end p-4 md:p-5">
        {selection ? (
          <DomePanelDetail selection={selection} />
        ) : (
          <p className="analysis-dome-selection-hint pointer-events-none">
            Hover a panel to preview · click to inspect solar &amp; wind scores
          </p>
        )}
      </div>
    </div>
  );
}
