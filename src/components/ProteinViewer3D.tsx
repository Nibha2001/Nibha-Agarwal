import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  RotateCcw,
} from 'lucide-react';
import type {
  CameraPreset,
  DockingRun,
  LigandCompound,
  ResidueCoord,
  ViewerColorScheme,
  ViewerRepresentation,
} from '../types/biodock.ts';
import { AA_THREE_LETTER, KYTE_DOOLITTLE } from '../utils/bioinformatics.ts';

// Module-scoped reusable math helpers (Zero GC in render loop)
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecDir = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _mat4 = new THREE.Matrix4();
const _scaleVec = new THREE.Vector3();
const _color = new THREE.Color();

interface ProteinViewer3DProps {
  residues: ResidueCoord[];
  ligand: LigandCompound;
  selectedResidueIndex: number | null;
  onSelectResidue: (index: number | null) => void;
  latestRun: DockingRun | null;
  pocketSeparation: number;
  onPocketSeparationChange: (val: number) => void;
  bindingCenter: [number, number, number];
  isDockingAnimating: boolean;
  mutationPositions?: number[];
}

function getResidueColorHex(
  res: ResidueCoord,
  scheme: ViewerColorScheme,
  isSelected: boolean,
  isMutated: boolean
): number {
  if (isSelected) return 0x22d3ee; // Bright laser cyan highlight
  if (isMutated) return 0xf43f5e; // Rose alert for mutated position
  if (scheme === 'secondary') {
    if (res.isActiveSite) return 0xf59e0b; // Amber catalytic pocket
    if (res.ss === 'H') return 0x0ea5e9; // Sky blue alpha-helix
    if (res.ss === 'E') return 0x10b981; // Emerald beta-sheet
    return 0x64748b; // Cool slate coil
  }
  if (scheme === 'hydrophobicity') {
    const kd = KYTE_DOOLITTLE[res.aa] ?? 0;
    if (kd >= 2.0) return 0xf97316; // Hydrophobic core orange
    if (kd >= 0) return 0xfbbf24;
    if (kd <= -2.5) return 0x06b6d4; // Hydrophilic polar cyan
    return 0x94a3b8;
  }
  if (scheme === 'electrostatic') {
    if (res.aa === 'K' || res.aa === 'R' || res.aa === 'H') return 0x3b82f6; // Positive basic
    if (res.aa === 'D' || res.aa === 'E') return 0xef4444; // Negative acidic
    if (['S', 'T', 'N', 'Q', 'Y', 'C'].includes(res.aa)) return 0x14b8a6; // Polar neutral
    return 0x475569; // Non-polar
  }
  // chain
  return res.isActiveSite ? 0xf59e0b : 0x38bdf8;
}

const ELEMENT_COLORS: Record<string, number> = {
  C: 0xe2e8f0,
  N: 0x3b82f6,
  O: 0xef4444,
  S: 0xfacc15,
  F: 0x22c55e,
  Cl: 0x16a34a,
  P: 0xf97316,
};

const ELEMENT_RADII: Record<string, number> = {
  C: 0.24,
  N: 0.25,
  O: 0.24,
  S: 0.30,
  F: 0.22,
  Cl: 0.28,
  P: 0.29,
};

export function ProteinViewer3D({
  residues,
  ligand,
  selectedResidueIndex,
  onSelectResidue,
  latestRun,
  pocketSeparation,
  onPocketSeparationChange,
  bindingCenter,
  isDockingAnimating,
  mutationPositions = [],
}: ProteinViewer3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [representation, setRepresentation] = useState<ViewerRepresentation>('ribbon');
  const [colorScheme, setColorScheme] = useState<ViewerColorScheme>('secondary');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('overview');
  const [showLigand, setShowLigand] = useState(true);
  const [autoSpin, setAutoSpin] = useState(false);
  const [controlsCollapsed, setControlsCollapsed] = useState(false);
  const [hoveredResidue, setHoveredResidue] = useState<ResidueCoord | null>(null);

  // Refs synced to latest React props/state without recreating WebGLRenderer
  const onSelectResidueRef = useRef(onSelectResidue);
  onSelectResidueRef.current = onSelectResidue;
  const residuesRef = useRef(residues);
  residuesRef.current = residues;
  const pocketSepRef = useRef(pocketSeparation);
  pocketSepRef.current = pocketSeparation;
  const autoSpinRef = useRef(autoSpin);
  autoSpinRef.current = autoSpin;
  const isDockingAnimRef = useRef(isDockingAnimating);
  isDockingAnimRef.current = isDockingAnimating;

  // Imperative scene handles
  const sceneHandlesRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    renderer: THREE.WebGLRenderer;
    isSoftwareGl: boolean;
    proteinGroup: THREE.Group;
    ligandGroup: THREE.Group;
    hBondGroup: THREE.Group;
    pocketMesh: THREE.Mesh | null;
    atomInstancedMesh: THREE.InstancedMesh | null;
    targetCamPos: THREE.Vector3 | null;
    targetControlsLook: THREE.Vector3 | null;
    currentSeparation: number;
    dockingProgress: number;
    requestRender: () => void;
    rebuildGeometry: () => void;
    applyCameraPreset: (preset: CameraPreset) => void;
  } | null>(null);

  // Keyboard shortcut H to toggle HUD controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' || e.key === 'H') {
        setControlsCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Initialize Three.js WebGLRenderer once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 540;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1120);
    scene.fog = new THREE.FogExp2(0x0b1120, 0.016);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 200);
    camera.position.set(16, 10, 20);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    // Studio Environment Reflection (RoomEnvironment)
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    // 3-Point Warm/Cool Scientific Studio Lighting
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.75);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.8);
    keyLight.position.set(14, 18, 14);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.left = -16;
    keyLight.shadow.camera.right = 16;
    keyLight.shadow.camera.top = 16;
    keyLight.shadow.camera.bottom = -16;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
    rimLight.position.set(-14, 8, -12);
    scene.add(rimLight);

    // Calibrated Instrument Pedestal & Contact Shadow Floor
    const floorGroup = new THREE.Group();
    floorGroup.position.y = -11.5;

    const ringGeo = new THREE.RingGeometry(9.8, 10.0, 72);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x1e293b,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const outerRing = new THREE.Mesh(ringGeo, ringMat);
    floorGroup.add(outerRing);

    const innerRingGeo = new THREE.RingGeometry(5.8, 5.9, 64);
    innerRingGeo.rotateX(-Math.PI / 2);
    const innerRing = new THREE.Mesh(innerRingGeo, ringMat);
    innerRing.position.y = 0.02;
    floorGroup.add(innerRing);

    // Radial contact shadow disc
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sCtx = shadowCanvas.getContext('2d');
    if (sCtx) {
      const grad = sCtx.createRadialGradient(64, 64, 4, 64, 64, 64);
      grad.addColorStop(0, 'rgba(2, 6, 23, 0.72)');
      grad.addColorStop(0.65, 'rgba(2, 6, 23, 0.28)');
      grad.addColorStop(1, 'rgba(2, 6, 23, 0)');
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, 128, 128);
    }
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    shadowTex.colorSpace = THREE.SRGBColorSpace;
    const contactPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.65,
      })
    );
    contactPlane.rotation.x = -Math.PI / 2;
    contactPlane.position.y = -0.02;
    floorGroup.add(contactPlane);
    scene.add(floorGroup);

    const proteinGroup = new THREE.Group();
    const ligandGroup = new THREE.Group();
    const hBondGroup = new THREE.Group();
    scene.add(proteinGroup);
    scene.add(ligandGroup);
    scene.add(hBondGroup);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 4;
    controls.maxDistance = 48;

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const delta = Math.min(0.1, clock.getDelta());
        const handles = sceneHandlesRef.current;
        let needsFollowUp = false;

        if (handles) {
          // Smooth camera preset exponential damping
          if (handles.targetCamPos && handles.targetControlsLook) {
            camera.position.x = THREE.MathUtils.damp(
              camera.position.x,
              handles.targetCamPos.x,
              6.5,
              delta
            );
            camera.position.y = THREE.MathUtils.damp(
              camera.position.y,
              handles.targetCamPos.y,
              6.5,
              delta
            );
            camera.position.z = THREE.MathUtils.damp(
              camera.position.z,
              handles.targetCamPos.z,
              6.5,
              delta
            );
            controls.target.x = THREE.MathUtils.damp(
              controls.target.x,
              handles.targetControlsLook.x,
              6.5,
              delta
            );
            controls.target.y = THREE.MathUtils.damp(
              controls.target.y,
              handles.targetControlsLook.y,
              6.5,
              delta
            );
            controls.target.z = THREE.MathUtils.damp(
              controls.target.z,
              handles.targetControlsLook.z,
              6.5,
              delta
            );

            if (
              camera.position.distanceTo(handles.targetCamPos) < 0.05 &&
              controls.target.distanceTo(handles.targetControlsLook) < 0.05
            ) {
              handles.targetCamPos = null;
              handles.targetControlsLook = null;
            } else {
              needsFollowUp = true;
            }
          }

          // Smooth exploded pocket separation damping
          const targetSep = pocketSepRef.current;
          if (Math.abs(handles.currentSeparation - targetSep) > 0.002) {
            handles.currentSeparation = THREE.MathUtils.damp(
              handles.currentSeparation,
              targetSep,
              8.0,
              delta
            );
            needsFollowUp = true;
          } else {
            handles.currentSeparation = targetSep;
          }

          // Apply docking slide / separation displacement cleanly
          const sepOffset = handles.currentSeparation * 4.5;
          const dockOffset = isDockingAnimRef.current ? Math.sin(performance.now() * 0.008) * 0.45 : 0;
          ligandGroup.userData.animOffsetY = sepOffset + dockOffset;
          if (ligandGroup.userData.basePos) {
            const bp = ligandGroup.userData.basePos as THREE.Vector3;
            ligandGroup.position.set(bp.x, bp.y + sepOffset + dockOffset, bp.z);
          }

          if (autoSpinRef.current) {
            proteinGroup.rotation.y += delta * 0.35;
            ligandGroup.rotation.y += delta * 0.35;
            hBondGroup.rotation.y += delta * 0.35;
            needsFollowUp = true;
          } else if (isDockingAnimRef.current) {
            needsFollowUp = true;
          }
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsFollowUp) {
            requestRender();
          }
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    // Cancel scripted camera presets if user interacts manually
    controls.addEventListener('start', () => {
      if (sceneHandlesRef.current) {
        sceneHandlesRef.current.targetCamPos = null;
        sceneHandlesRef.current.targetControlsLook = null;
      }
    });
    controls.addEventListener('change', () => {
      requestRender();
    });

    // Raycasting for residue hover & click selection
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let lastHoverTime = 0;

    const updateMouse = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverTime < 50) return;
      lastHoverTime = now;

      const handles = sceneHandlesRef.current;
      if (!handles?.atomInstancedMesh) return;
      updateMouse(e);
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObject(handles.atomInstancedMesh, false);
      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        const res = residuesRef.current[hits[0].instanceId];
        if (res) {
          setHoveredResidue(res);
          renderer.domElement.style.cursor = 'pointer';
          return;
        }
      }
      setHoveredResidue(null);
      renderer.domElement.style.cursor = 'grab';
    };

    let pointerDownPos = { x: 0, y: 0 };
    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 6) return; // Ignore drags
      const handles = sceneHandlesRef.current;
      if (!handles?.atomInstancedMesh) return;
      updateMouse(e);
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObject(handles.atomInstancedMesh, false);
      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        const res = residuesRef.current[hits[0].instanceId];
        if (res) {
          onSelectResidueRef.current(res.index);
        }
      }
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // ResizeObserver for responsive container fit
    const resizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 540;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    sceneHandlesRef.current = {
      scene,
      camera,
      controls,
      renderer,
      isSoftwareGl,
      proteinGroup,
      ligandGroup,
      hBondGroup,
      pocketMesh: null,
      atomInstancedMesh: null,
      targetCamPos: null,
      targetControlsLook: null,
      currentSeparation: pocketSepRef.current,
      dockingProgress: 1,
      requestRender,
      rebuildGeometry: () => {},
      applyCameraPreset: () => {},
    };

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      envTexture.dispose();
      shadowTex.dispose();
      ringGeo.dispose();
      innerRingGeo.dispose();
      ringMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneHandlesRef.current = null;
    };
  }, []);

  // Helper to dispose children of a Three.js Group cleanly
  function clearGroup(group: THREE.Group) {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => m.dispose());
          } else {
            mesh.material.dispose();
          }
        }
      });
    }
  }

  // Rebuild 3D protein, pocket, ligand, and H-bond geometries when molecular state changes
  useEffect(() => {
    const handles = sceneHandlesRef.current;
    if (!handles) return;

    const { proteinGroup, ligandGroup, hBondGroup, isSoftwareGl } = handles;
    clearGroup(proteinGroup);
    clearGroup(ligandGroup);
    clearGroup(hBondGroup);
    handles.atomInstancedMesh = null;
    handles.pocketMesh = null;

    if (residues.length === 0) {
      handles.requestRender();
      return;
    }

    const mutationSet = new Set(mutationPositions);

    // 1. Backbone Ribbon Spline (TubeGeometry with per-vertex colors)
    if (representation === 'ribbon' || representation === 'pocket-surface' || representation === 'b-factor') {
      const points = residues.map((r) => new THREE.Vector3(r.x, r.y, r.z));
      if (points.length >= 2) {
        const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.4);
        const tubularSegments = Math.min(residues.length * 3, 900);
        const radius = representation === 'pocket-surface' ? 0.22 : 0.28;
        const tubeGeo = new THREE.TubeGeometry(curve, tubularSegments, radius, 10, false);

        const posAttr = tubeGeo.attributes.position;
        const colorsArray = new Float32Array(posAttr.count * 3);
        const ringVertices = 11; // radialSegments + 1

        for (let seg = 0; seg <= tubularSegments; seg++) {
          const resIdx = Math.min(
            residues.length - 1,
            Math.floor((seg / tubularSegments) * residues.length)
          );
          const res = residues[resIdx];
          if (representation === 'b-factor') {
            const normB = THREE.MathUtils.clamp((res.bFactor - 15) / 30, 0, 1);
            _color.setHSL(0.62 - normB * 0.58, 0.85, 0.55);
          } else {
            _color.setHex(
              getResidueColorHex(
                res,
                colorScheme,
                selectedResidueIndex === res.index,
                mutationSet.has(res.index)
              )
            );
          }
          for (let r = 0; r < ringVertices; r++) {
            const vIdx = seg * ringVertices + r;
            if (vIdx < posAttr.count) {
              colorsArray[vIdx * 3] = _color.r;
              colorsArray[vIdx * 3 + 1] = _color.g;
              colorsArray[vIdx * 3 + 2] = _color.b;
            }
          }
        }
        tubeGeo.setAttribute('color', new THREE.BufferAttribute(colorsArray, 3));

        const tubeMat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.35,
          metalness: 0.15,
        });
        const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
        tubeMesh.castShadow = !isSoftwareGl;
        tubeMesh.receiveShadow = !isSoftwareGl;
        proteinGroup.add(tubeMesh);
      }
    }

    // 2. Instanced Residue Spheres (always present for crisp raycasting + atom mode)
    const sphereDetail = representation === 'backbone-atoms' ? 16 : 10;
    const atomGeo = new THREE.SphereGeometry(1, sphereDetail, sphereDetail);
    const atomMat = new THREE.MeshStandardMaterial({
      roughness: 0.25,
      metalness: 0.25,
    });
    const instancedAtoms = new THREE.InstancedMesh(atomGeo, atomMat, residues.length);
    instancedAtoms.castShadow = !isSoftwareGl;
    instancedAtoms.receiveShadow = !isSoftwareGl;

    for (let i = 0; i < residues.length; i++) {
      const res = residues[i];
      const isSelected = selectedResidueIndex === res.index;
      const isMutated = mutationSet.has(res.index);

      let radius = 0.26;
      if (representation === 'backbone-atoms') {
        radius = res.isActiveSite ? 0.52 : 0.42;
      } else if (res.isActiveSite || isSelected || isMutated) {
        radius = isSelected ? 0.58 : 0.42;
      } else {
        radius = 0.24;
      }

      _vecA.set(res.x, res.y, res.z);
      _scaleVec.setScalar(radius);
      _mat4.compose(_vecA, _quat.identity(), _scaleVec);
      instancedAtoms.setMatrixAt(i, _mat4);

      if (representation === 'b-factor') {
        const normB = THREE.MathUtils.clamp((res.bFactor - 15) / 30, 0, 1);
        _color.setHSL(0.62 - normB * 0.58, 0.88, 0.56);
      } else {
        _color.setHex(getResidueColorHex(res, colorScheme, isSelected, isMutated));
      }
      instancedAtoms.setColorAt(i, _color);
    }

    instancedAtoms.instanceMatrix.needsUpdate = true;
    if (instancedAtoms.instanceColor) instancedAtoms.instanceColor.needsUpdate = true;
    instancedAtoms.computeBoundingSphere();
    proteinGroup.add(instancedAtoms);
    handles.atomInstancedMesh = instancedAtoms;

    // 3. Binding Pocket Envelope (computed around active-site residues)
    const activeResidues = residues.filter((r) => r.isActiveSite);
    let pocketCenterX = bindingCenter[0];
    let pocketCenterY = bindingCenter[1];
    let pocketCenterZ = bindingCenter[2];

    if (activeResidues.length > 0) {
      pocketCenterX =
        activeResidues.reduce((s, r) => s + r.x, 0) / activeResidues.length;
      pocketCenterY =
        activeResidues.reduce((s, r) => s + r.y, 0) / activeResidues.length;
      pocketCenterZ =
        activeResidues.reduce((s, r) => s + r.z, 0) / activeResidues.length;
    }

    if (representation === 'pocket-surface' || activeResidues.length > 0) {
      const pocketGeo = new THREE.IcosahedronGeometry(3.4, 2);
      const pocketMat = new THREE.MeshPhysicalMaterial({
        color: 0x06b6d4,
        roughness: 0.15,
        metalness: 0.05,
        transmission: isSoftwareGl ? 0 : 0.55,
        transparent: true,
        opacity: representation === 'pocket-surface' ? 0.34 : 0.14,
        depthWrite: false,
        wireframe: representation === 'pocket-surface',
      });
      const pocketMesh = new THREE.Mesh(pocketGeo, pocketMat);
      pocketMesh.position.set(pocketCenterX, pocketCenterY, pocketCenterZ);
      pocketMesh.renderOrder = 2;
      proteinGroup.add(pocketMesh);
      handles.pocketMesh = pocketMesh;
    }

    // 4. Small-Molecule Ligand Assembly (Atoms + Bonds)
    if (showLigand && ligand) {
      const offset = latestRun?.ligandId === ligand.id ? latestRun.poseOffset : ligand.preferredPocketOffset;
      const basePos = new THREE.Vector3(
        pocketCenterX + offset[0],
        pocketCenterY + offset[1],
        pocketCenterZ + offset[2]
      );
      ligandGroup.userData.basePos = basePos;
      ligandGroup.position.set(
        basePos.x,
        basePos.y + pocketSeparation * 4.5,
        basePos.z
      );
      ligandGroup.visible = true;

      const scaleFactor = 0.62;
      const atomMeshes: THREE.Vector3[] = [];

      ligand.atoms.forEach((atom) => {
        const r = ELEMENT_RADII[atom.element] ?? 0.24;
        const geo = new THREE.SphereGeometry(r, 18, 18);
        const mat = new THREE.MeshPhysicalMaterial({
          color: ELEMENT_COLORS[atom.element] ?? 0xe2e8f0,
          roughness: 0.18,
          metalness: 0.2,
          clearcoat: 0.8,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(atom.x * scaleFactor, atom.y * scaleFactor, atom.z * scaleFactor);
        mesh.castShadow = !isSoftwareGl;
        ligandGroup.add(mesh);
        atomMeshes.push(mesh.position.clone());
      });

      ligand.bonds.forEach((bond) => {
        const p1 = atomMeshes[bond.from];
        const p2 = atomMeshes[bond.to];
        if (!p1 || !p2) return;
        const dist = p1.distanceTo(p2);
        if (dist < 0.01) return;

        const createBondCylinder = (offsetVec?: THREE.Vector3) => {
          const cylGeo = new THREE.CylinderGeometry(0.08, 0.08, dist, 10);
          const cylMat = new THREE.MeshStandardMaterial({
            color: 0x94a3b8,
            roughness: 0.35,
            metalness: 0.45,
          });
          const cyl = new THREE.Mesh(cylGeo, cylMat);
          cyl.position.copy(p1).add(p2).multiplyScalar(0.5);
          if (offsetVec) cyl.position.add(offsetVec);
          _vecDir.copy(p2).sub(p1).normalize();
          cyl.quaternion.setFromUnitVectors(_upVec, _vecDir);
          ligandGroup.add(cyl);
        };

        if (bond.order === 2) {
          createBondCylinder(_vecA.set(0.07, 0.05, 0));
          createBondCylinder(_vecB.set(-0.07, -0.05, 0));
        } else {
          createBondCylinder();
        }
      });

      // 5. Hydrogen-Bond Dashed Interaction Lines to Catalytic Pocket Residues
      const polarLigandAtoms = ligand.atoms.filter((a) => a.isDonor || a.isAcceptor);
      const targetActive = activeResidues.slice(0, 4);
      targetActive.forEach((res, idx) => {
        const latom = polarLigandAtoms[idx % Math.max(1, polarLigandAtoms.length)];
        if (!latom) return;
        const pStart = new THREE.Vector3(
          basePos.x + latom.x * scaleFactor,
          basePos.y + latom.y * scaleFactor + pocketSeparation * 4.5,
          basePos.z + latom.z * scaleFactor
        );
        const pEnd = new THREE.Vector3(res.x, res.y, res.z);
        const lineGeo = new THREE.BufferGeometry().setFromPoints([pStart, pEnd]);
        const lineMat = new THREE.LineDashedMaterial({
          color: 0xfacc15,
          dashSize: 0.25,
          gapSize: 0.15,
        });
        const line = new THREE.Line(lineGeo, lineMat);
        line.computeLineDistances();
        hBondGroup.add(line);
      });
    } else {
      ligandGroup.visible = false;
    }

    // Selected Residue Focus Halo
    if (selectedResidueIndex !== null) {
      const sel = residues.find((r) => r.index === selectedResidueIndex);
      if (sel) {
        const haloGeo = new THREE.TorusGeometry(0.78, 0.06, 12, 32);
        const haloMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
        const halo = new THREE.Mesh(haloGeo, haloMat);
        halo.position.set(sel.x, sel.y, sel.z);
        halo.lookAt(handles.camera.position);
        proteinGroup.add(halo);
      }
    }

    handles.requestRender();
  }, [
    residues,
    ligand,
    selectedResidueIndex,
    representation,
    colorScheme,
    showLigand,
    latestRun,
    pocketSeparation,
    bindingCenter,
    mutationPositions,
  ]);

  // Trigger render when animation or spin toggles
  useEffect(() => {
    sceneHandlesRef.current?.requestRender();
  }, [autoSpin, isDockingAnimating, pocketSeparation]);

  const handleCameraPreset = (preset: CameraPreset) => {
    setCameraPreset(preset);
    const handles = sceneHandlesRef.current;
    if (!handles) return;

    const activeResidues = residues.filter((r) => r.isActiveSite);
    let cx = bindingCenter[0];
    let cy = bindingCenter[1];
    let cz = bindingCenter[2];
    if (activeResidues.length > 0) {
      cx = activeResidues.reduce((s, r) => s + r.x, 0) / activeResidues.length;
      cy = activeResidues.reduce((s, r) => s + r.y, 0) / activeResidues.length;
      cz = activeResidues.reduce((s, r) => s + r.z, 0) / activeResidues.length;
    }

    if (preset === 'overview') {
      handles.targetCamPos = new THREE.Vector3(16, 10, 20);
      handles.targetControlsLook = new THREE.Vector3(0, 0, 0);
    } else if (preset === 'active-site') {
      handles.targetCamPos = new THREE.Vector3(cx + 8, cy + 5, cz + 9);
      handles.targetControlsLook = new THREE.Vector3(cx, cy, cz);
    } else if (preset === 'ligand') {
      handles.targetCamPos = new THREE.Vector3(cx + 4.5, cy + 2.5, cz + 5.2);
      handles.targetControlsLook = new THREE.Vector3(cx, cy, cz);
    } else if (preset === 'side') {
      handles.targetCamPos = new THREE.Vector3(24, 1, 0);
      handles.targetControlsLook = new THREE.Vector3(0, 0, 0);
    }
    handles.requestRender();
  };

  const selectedResObj =
    selectedResidueIndex !== null
      ? residues.find((r) => r.index === selectedResidueIndex) ?? null
      : null;

  const activeInspectRes = hoveredResidue || selectedResObj;

  return (
    <div className="relative w-full h-full min-h-[480px] rounded-xl overflow-hidden border border-slate-800 bg-[#0B1120] select-none">
      {/* Isolated WebGL Canvas Mount */}
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Minimal Top-Left Residue Probe Readout (Clean text, no pills, no backdrop blur) */}
      <div className="pointer-events-none absolute top-4 left-4 flex flex-col gap-1">
        <div className="text-xs font-mono text-slate-300 bg-slate-950/85 border border-slate-800 px-3 py-1.5 rounded-md">
          {activeInspectRes ? (
            <span>
              {AA_THREE_LETTER[activeInspectRes.aa] ?? activeInspectRes.aa}
              {activeInspectRes.index} · Chain {activeInspectRes.chain} ·{' '}
              {activeInspectRes.ss === 'H'
                ? 'α-Helix'
                : activeInspectRes.ss === 'E'
                ? 'β-Sheet'
                : 'Loop/Coil'}{' '}
              · B-factor {activeInspectRes.bFactor.toFixed(1)}
              {activeInspectRes.isActiveSite ? ' · Active Site' : ''}
            </span>
          ) : (
            <span>
              3D Viewport · {residues.length} residues · Drag to orbit · Click residue to inspect
            </span>
          )}
        </div>
        {latestRun && (
          <div className="text-[11px] font-mono text-cyan-300 bg-slate-950/85 border border-slate-800 px-3 py-1 rounded-md w-fit">
            Pose: {latestRun.ligandName} · ΔG {latestRun.affinityKcalMol.toFixed(2)} kcal/mol · Ki{' '}
            {latestRun.estimatedKiNm} nM
          </div>
        )}
      </div>

      {/* Collapsible Bottom Control Dock (Zero Viewport Occlusion) */}
      <div
        className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[min(860px,94%)] flex flex-col items-center transition-transform duration-200"
        style={{
          transform: controlsCollapsed
            ? 'translate(-50%, calc(100% - 26px))'
            : 'translate(-50%, 0)',
        }}
      >
        <button
          type="button"
          onClick={() => setControlsCollapsed((v) => !v)}
          className="flex items-center gap-1.5 px-3 py-1 rounded-t-md bg-slate-900 border border-b-0 border-slate-700 text-[11px] font-medium text-slate-300 hover:text-white whitespace-nowrap shrink-0"
        >
          {controlsCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              Show 3D Controls (H)
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              Hide Controls (H)
            </>
          )}
        </button>

        <div className="w-full rounded-xl bg-slate-900/95 border border-slate-700/90 px-4 py-3 text-xs text-slate-200 flex flex-wrap items-center justify-between gap-3">
          {/* Representation Switcher */}
          <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
            {(
              [
                ['ribbon', 'Ribbon'],
                ['backbone-atoms', 'Atoms'],
                ['pocket-surface', 'Pocket'],
                ['b-factor', 'B-Factor'],
              ] as Array<[ViewerRepresentation, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setRepresentation(val)}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                  representation === val
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Color Scheme */}
          <div className="flex items-center gap-2">
            <span className="text-slate-400 whitespace-nowrap">Color:</span>
            <select
              aria-label="3D Color Scheme"
              value={colorScheme}
              onChange={(e) => setColorScheme(e.target.value as ViewerColorScheme)}
              className="bg-slate-950 border border-slate-700 rounded-md px-2 py-1 text-slate-100 text-xs focus:outline-none focus:border-cyan-500"
            >
              <option value="secondary">Secondary Structure</option>
              <option value="hydrophobicity">Kyte-Doolittle Hydropathy</option>
              <option value="electrostatic">Electrostatic Charge</option>
              <option value="chain">Chain / Active Pocket</option>
            </select>
          </div>

          {/* Exploded Pocket Slider */}
          <div className="flex items-center gap-2">
            <span className="text-slate-400 whitespace-nowrap">Pocket Offset:</span>
            <input
              type="range"
              aria-label="Exploded Ligand Pocket Offset"
              min={0}
              max={1}
              step={0.05}
              value={pocketSeparation}
              onChange={(e) => onPocketSeparationChange(parseFloat(e.target.value))}
              className="w-20 accent-cyan-500 cursor-pointer"
            />
            <span className="font-mono tabular-nums text-[11px] text-slate-300 w-8">
              {(pocketSeparation * 12).toFixed(1)}Å
            </span>
          </div>

          {/* Camera Presets & Toggles */}
          <div className="flex items-center gap-1.5">
            {(
              [
                ['overview', 'Reset'],
                ['active-site', 'Pocket'],
                ['ligand', 'Ligand'],
              ] as Array<[CameraPreset, string]>
            ).map(([preset, label]) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleCameraPreset(preset)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md border whitespace-nowrap shrink-0 transition-colors ${
                  cameraPreset === preset
                    ? 'border-cyan-500/70 bg-cyan-950/60 text-cyan-200'
                    : 'border-slate-700 bg-slate-950 text-slate-300 hover:text-white'
                }`}
              >
                <Camera className="w-3 h-3" />
                {label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setShowLigand((v) => !v)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md border whitespace-nowrap shrink-0 transition-colors ${
                showLigand
                  ? 'border-amber-500/60 bg-amber-950/40 text-amber-200'
                  : 'border-slate-700 bg-slate-950 text-slate-400'
              }`}
            >
              <Eye className="w-3 h-3" />
              Ligand
            </button>

            <button
              type="button"
              onClick={() => setAutoSpin((v) => !v)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md border whitespace-nowrap shrink-0 transition-colors ${
                autoSpin
                  ? 'border-cyan-500 bg-cyan-950/50 text-cyan-200'
                  : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
              }`}
            >
              <RotateCcw className="w-3 h-3" />
              Spin
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
