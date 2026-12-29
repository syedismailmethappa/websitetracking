import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Activity, ChevronDown, ChevronUp, Pause, Play, RotateCcw } from 'lucide-react';
import type { PulseCheckResult, PulseStatus } from '../../lib/pulseCheck';
import { getPulseStatusLabel } from '../../lib/pulseCheck';

interface Pulse3DSceneProps {
  status: PulseStatus;
  latencyMs: number | null;
  activeHost: string;
  history: PulseCheckResult[];
  pulseSeq: number;
  isDark: boolean;
  onQuickCheck?: () => void;
  checking?: boolean;
}

const STATUS_COLORS: Record<PulseStatus, number> = {
  idle: 0x38bdf8,
  checking: 0x38bdf8,
  reachable: 0x10b981,
  slow: 0xf59e0b,
  unreachable: 0xef4444,
};

const _tmpObj = new THREE.Object3D();
const _tmpColor = new THREE.Color();
const _camTargetPos = new THREE.Vector3(0, 3.6, 8.2);
const _camTargetLook = new THREE.Vector3(0, 1.35, 0);

function detectSoftwareGl(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createDialTexture(isDark: boolean): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;
    const scale = 0.5;

    const grad = ctx.createRadialGradient(cx, cy, 40 * scale, cx, cy, size * 0.49);
    if (isDark) {
      grad.addColorStop(0, '#13202a');
      grad.addColorStop(0.65, '#0d161d');
      grad.addColorStop(1, '#080e13');
    } else {
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.68, '#edf3f1');
      grad.addColorStop(1, '#d7e3df');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Concentric range rings
    const ringColor = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(16, 36, 29, 0.14)';
    [140, 230, 320, 410, 468].forEach((r, idx) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r * scale, 0, Math.PI * 2);
      ctx.strokeStyle = idx === 3 ? (isDark ? 'rgba(16, 185, 129, 0.25)' : 'rgba(4, 120, 87, 0.22)') : ringColor;
      ctx.lineWidth = (idx === 4 ? 3 : 1.5) * scale;
      ctx.stroke();
    });

    // Crosshairs
    ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.1)' : 'rgba(16, 36, 29, 0.08)';
    ctx.lineWidth = 1.5 * scale;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 90 * scale, cy + Math.sin(a) * 90 * scale);
      ctx.lineTo(cx + Math.cos(a) * 468 * scale, cy + Math.sin(a) * 468 * scale);
      ctx.stroke();
    }

    // Precision degree ticks around perimeter
    for (let i = 0; i < 72; i++) {
      const angle = (i / 72) * Math.PI * 2;
      const major = i % 6 === 0;
      const rInner = (major ? 430 : 446) * scale;
      const rOuter = 466 * scale;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * rInner, cy + Math.sin(angle) * rInner);
      ctx.lineTo(cx + Math.cos(angle) * rOuter, cy + Math.sin(angle) * rOuter);
      ctx.strokeStyle = major
        ? isDark
          ? 'rgba(56, 189, 248, 0.48)'
          : 'rgba(2, 132, 199, 0.45)'
        : isDark
          ? 'rgba(148, 163, 184, 0.24)'
          : 'rgba(16, 36, 29, 0.22)';
      ctx.lineWidth = (major ? 3 : 1.5) * scale;
      ctx.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
    grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.22)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function ecgSpike(phase: number): number {
  // Normalized phase in [0, 1): classic clean P-QRS-T heartbeat waveform
  let y = 0;
  // P wave
  const p = (phase - 0.14) / 0.045;
  y += 0.16 * Math.exp(-p * p);
  // Q dip
  const q = (phase - 0.26) / 0.018;
  y -= 0.22 * Math.exp(-q * q);
  // R sharp peak
  const r = (phase - 0.295) / 0.016;
  y += 1.0 * Math.exp(-r * r);
  // S dip
  const s = (phase - 0.332) / 0.02;
  y -= 0.36 * Math.exp(-s * s);
  // T wave
  const t = (phase - 0.48) / 0.06;
  y += 0.28 * Math.exp(-t * t);
  return y;
}

export function Pulse3DScene({
  status,
  latencyMs,
  activeHost,
  history,
  pulseSeq,
  isDark,
  onQuickCheck,
  checking = false,
}: Pulse3DSceneProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [contextLost, setContextLost] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(true);
  const [autoRotate, setAutoRotate] = useState(true);

  const stateRef = useRef({
    status,
    latencyMs,
    history,
    pulseSeq,
    isDark,
    autoRotate,
    resetRequested: false,
  });

  useEffect(() => {
    stateRef.current.status = status;
    stateRef.current.latencyMs = latencyMs;
    stateRef.current.history = history;
    stateRef.current.pulseSeq = pulseSeq;
    stateRef.current.isDark = isDark;
    stateRef.current.autoRotate = autoRotate;
  }, [status, latencyMs, history, pulseSeq, isDark, autoRotate]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const isSoftwareGl = detectSoftwareGl();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 460;
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    const initialBg = stateRef.current.isDark ? 0x080d12 : 0xeef3f1;
    scene.background = new THREE.Color(initialBg);
    scene.fog = new THREE.FogExp2(initialBg, 0.045);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 80);
    camera.position.copy(_camTargetPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(_camTargetLook);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 4.5;
    controls.maxDistance = 14;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minPolarAngle = 0.25;
    controls.autoRotate = !isSoftwareGl && stateRef.current.autoRotate && !prefersReducedMotion;
    controls.autoRotateSpeed = 0.55;
    controls.update();

    const onControlStart = () => {
      stateRef.current.resetRequested = false;
    };
    controls.addEventListener('start', onControlStart);

    // 3-point balanced studio lighting + cool sky / warm ground bounce
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1f2937, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.0);
    keyLight.position.set(5.5, 9, 6);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 25;
    keyLight.shadow.camera.left = -5;
    keyLight.shadow.camera.right = 5;
    keyLight.shadow.camera.top = 5;
    keyLight.shadow.camera.bottom = -5;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 1.15);
    rimLight.position.set(-6, 5, -5.5);
    scene.add(rimLight);

    const coreLight = new THREE.PointLight(STATUS_COLORS[stateRef.current.status], 4.5, 11, 1.6);
    coreLight.position.set(0, 1.75, 0);
    scene.add(coreLight);

    // Ground plane + soft radial contact shadow
    const floorMat = new THREE.MeshStandardMaterial({
      color: stateRef.current.isDark ? 0x0b1218 : 0xe3ebe8,
      roughness: 0.92,
      metalness: 0.08,
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(28, 64), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    floor.receiveShadow = true;
    scene.add(floor);

    const contactShadowTex = createContactShadowTexture();
    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(8.5, 8.5),
      new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.55,
      })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.006;
    scene.add(contactShadow);

    // Hero composite assembly (pedestal + globe + gimbal + waveform + probes)
    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    // 1. Machined LatheGeometry Pedestal (bottom flush at y=0)
    const lathePoints = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(3.22, 0.0),
      new THREE.Vector2(3.26, 0.06),
      new THREE.Vector2(3.16, 0.2),
      new THREE.Vector2(2.98, 0.31),
      new THREE.Vector2(2.88, 0.34),
      new THREE.Vector2(0.0, 0.34),
    ];
    const pedestalGeo = new THREE.LatheGeometry(lathePoints, 72);
    const pedestalMat = new THREE.MeshStandardMaterial({
      color: stateRef.current.isDark ? 0x16222c : 0xd0ddd8,
      roughness: 0.38,
      metalness: 0.78,
    });
    const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat);
    pedestal.castShadow = !isSoftwareGl;
    pedestal.receiveShadow = true;
    rootGroup.add(pedestal);

    // 2. Dial Top Surface (procedural texture, created lazily per theme, polygonOffset prevents Z-fighting)
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    let dialTexDark: THREE.CanvasTexture | null = null;
    let dialTexLight: THREE.CanvasTexture | null = null;
    const getDialTexture = (dark: boolean): THREE.CanvasTexture => {
      if (dark) {
        if (!dialTexDark) {
          dialTexDark = createDialTexture(true);
          dialTexDark.anisotropy = maxAniso;
        }
        return dialTexDark;
      }
      if (!dialTexLight) {
        dialTexLight = createDialTexture(false);
        dialTexLight.anisotropy = maxAniso;
      }
      return dialTexLight;
    };

    const dialMat = new THREE.MeshStandardMaterial({
      map: getDialTexture(stateRef.current.isDark),
      roughness: 0.52,
      metalness: 0.32,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const dialPlate = new THREE.Mesh(new THREE.CircleGeometry(2.84, 72), dialMat);
    dialPlate.rotation.x = -Math.PI / 2;
    dialPlate.position.y = 0.352;
    dialPlate.receiveShadow = true;
    rootGroup.add(dialPlate);

    // 3. Outer Brushed Metal Bezel Ring
    const bezelMat = new THREE.MeshStandardMaterial({
      color: stateRef.current.isDark ? 0x64748b : 0x475569,
      roughness: 0.22,
      metalness: 0.92,
    });
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(2.89, 0.055, 16, 84), bezelMat);
    bezel.rotation.x = Math.PI / 2;
    bezel.position.y = 0.345;
    bezel.castShadow = !isSoftwareGl;
    rootGroup.add(bezel);

    // Inner status glow ring seated on the dial
    const accentColor = new THREE.Color(STATUS_COLORS[stateRef.current.status]);
    const innerGlowRingMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 1.4,
      roughness: 0.25,
      metalness: 0.1,
    });
    const innerGlowRing = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.025, 12, 64), innerGlowRingMat);
    innerGlowRing.rotation.x = Math.PI / 2;
    innerGlowRing.position.y = 0.37;
    rootGroup.add(innerGlowRing);

    // Small pedestal neck supporting the floating pulse field
    const hubMat = new THREE.MeshStandardMaterial({
      color: stateRef.current.isDark ? 0x1e2d39 : 0x94a3b8,
      roughness: 0.28,
      metalness: 0.85,
    });
    const hubBase = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.68, 0.22, 32), hubMat);
    hubBase.position.y = 0.45;
    hubBase.castShadow = !isSoftwareGl;
    rootGroup.add(hubBase);

    // 4. Instanced Radial Telemetry Bars (48 bars reacting to real check latency & pulse wave)
    const BAR_COUNT = 48;
    const barGeo = new THREE.BoxGeometry(0.065, 1.0, 0.14);
    barGeo.translate(0, 0.5, 0); // pivot at bottom
    const barMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.55,
      emissive: accentColor,
      emissiveIntensity: 0.28,
    });
    const barsMesh = new THREE.InstancedMesh(barGeo, barMat, BAR_COUNT);
    barsMesh.frustumCulled = false;
    barsMesh.castShadow = !isSoftwareGl;
    rootGroup.add(barsMesh);
    const barHeights = new Float32Array(BAR_COUNT);
    barHeights.fill(0.18);

    // 5. Central Website Globe Core Assembly (hovering smoothly above hub)
    const globeGroup = new THREE.Group();
    globeGroup.position.y = 1.72;
    rootGroup.add(globeGroup);

    const coreSphereMat = new THREE.MeshPhysicalMaterial({
      color: stateRef.current.isDark ? 0x0f1f29 : 0x1f3a34,
      emissive: accentColor,
      emissiveIntensity: 0.42,
      roughness: 0.28,
      metalness: 0.45,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
    });
    const coreSphere = new THREE.Mesh(new THREE.SphereGeometry(0.68, 40, 32), coreSphereMat);
    coreSphere.castShadow = !isSoftwareGl;
    globeGroup.add(coreSphere);

    // Globe longitude & latitude wireframe rings (unmistakable URL/web globe icon in 3D)
    const cageGroup = new THREE.Group();
    globeGroup.add(cageGroup);
    const cageMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.65,
    });
    // 3 meridian rings
    for (let i = 0; i < 3; i++) {
      const mRing = new THREE.Mesh(new THREE.TorusGeometry(0.79, 0.014, 10, 64), cageMat);
      mRing.rotation.y = (i * Math.PI) / 3;
      cageGroup.add(mRing);
    }
    // Equator + 2 latitude rings
    const latConfigs = [
      { y: 0, r: 0.79 },
      { y: 0.36, r: 0.70 },
      { y: -0.36, r: 0.70 },
    ];
    for (const cfg of latConfigs) {
      const lRing = new THREE.Mesh(new THREE.TorusGeometry(cfg.r, 0.012, 10, 64), cageMat);
      lRing.rotation.x = Math.PI / 2;
      lRing.position.y = cfg.y;
      cageGroup.add(lRing);
    }

    // Outer optical crystal shell (single-pass physical glass avoids full-scene transmission double render)
    const glassShellMat = new THREE.MeshPhysicalMaterial({
      color: 0xe0f2fe,
      metalness: 0.1,
      roughness: 0.06,
      transparent: true,
      opacity: 0.24,
      ior: 1.48,
      reflectivity: 0.9,
      envMapIntensity: 1.6,
      depthWrite: false,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
    });
    const glassShell = new THREE.Mesh(new THREE.SphereGeometry(0.92, 40, 32), glassShellMat);
    glassShell.renderOrder = 3;
    globeGroup.add(glassShell);

    // 6. Dual Precision Gimbal Rings
    const gimbalOuterGroup = new THREE.Group();
    gimbalOuterGroup.position.y = 1.72;
    rootGroup.add(gimbalOuterGroup);

    const gimbalMat = new THREE.MeshStandardMaterial({
      color: stateRef.current.isDark ? 0x94a3b8 : 0x475569,
      metalness: 0.92,
      roughness: 0.2,
    });
    const outerGimbal = new THREE.Mesh(new THREE.TorusGeometry(1.36, 0.032, 14, 96), gimbalMat);
    outerGimbal.rotation.x = Math.PI * 0.38;
    outerGimbal.rotation.y = Math.PI * 0.14;
    outerGimbal.castShadow = !isSoftwareGl;
    gimbalOuterGroup.add(outerGimbal);

    const innerGimbal = new THREE.Mesh(new THREE.TorusGeometry(1.16, 0.02, 12, 84), cageMat);
    innerGimbal.rotation.x = -Math.PI * 0.28;
    innerGimbal.rotation.z = Math.PI * 0.22;
    gimbalOuterGroup.add(innerGimbal);

    // 7. Orbiting URL Signal Probe Beacons (3 multi-part satellites)
    const probeCount = 3;
    const probeGroup = new THREE.Group();
    probeGroup.position.y = 1.72;
    rootGroup.add(probeGroup);
    const probes: Array<{ group: THREE.Group; radius: number; speed: number; phase: number; tilt: number }> = [];
    const probeBodyMat = new THREE.MeshStandardMaterial({
      color: stateRef.current.isDark ? 0xcbd5e1 : 0x334155,
      metalness: 0.88,
      roughness: 0.25,
    });
    for (let i = 0; i < probeCount; i++) {
      const p = new THREE.Group();
      const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), probeBodyMat);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.014, 8, 24), cageMat);
      collar.rotation.x = Math.PI / 2;
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 12), innerGlowRingMat);
      tip.position.y = 0.095;
      p.add(body, collar, tip);
      probeGroup.add(p);
      probes.push({
        group: p,
        radius: 1.5 + i * 0.34,
        speed: 0.65 - i * 0.14,
        phase: (i * Math.PI * 2) / probeCount,
        tilt: (i - 1) * 0.36,
      });
    }

    // 8. Live 3D Circular ECG / Heartbeat Pulse Ribbon (zero allocations per frame)
    const WAVE_SEGMENTS = 120;
    const waveRadius = 1.88;
    const wavePositions = new Float32Array((WAVE_SEGMENTS + 1) * 3);
    const waveGeo = new THREE.BufferGeometry();
    waveGeo.setAttribute('position', new THREE.BufferAttribute(wavePositions, 3));
    const waveMat = new THREE.LineBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.96,
    });
    const waveLine = new THREE.Line(waveGeo, waveMat);
    waveLine.position.y = 1.05;
    rootGroup.add(waveLine);

    // Subtle secondary glow echo ribbon directly beneath
    const waveEchoPositions = new Float32Array((WAVE_SEGMENTS + 1) * 3);
    const waveEchoGeo = new THREE.BufferGeometry();
    waveEchoGeo.setAttribute('position', new THREE.BufferAttribute(waveEchoPositions, 3));
    const waveEchoMat = new THREE.LineBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.38,
    });
    const waveEchoLine = new THREE.Line(waveEchoGeo, waveEchoMat);
    waveEchoLine.position.y = 0.92;
    rootGroup.add(waveEchoLine);

    // Vertical holographic pulse curtain connecting waveform down toward pedestal
    const curtainPositions = new Float32Array((WAVE_SEGMENTS + 1) * 2 * 3);
    const curtainIndices: number[] = [];
    for (let i = 0; i < WAVE_SEGMENTS; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      curtainIndices.push(a, b, c, b, d, c);
    }
    const curtainGeo = new THREE.BufferGeometry();
    curtainGeo.setAttribute('position', new THREE.BufferAttribute(curtainPositions, 3));
    curtainGeo.setIndex(curtainIndices);
    const curtainMat = new THREE.MeshBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const curtainMesh = new THREE.Mesh(curtainGeo, curtainMat);
    curtainMesh.position.y = 0.36;
    curtainMesh.renderOrder = 2;
    rootGroup.add(curtainMesh);

    // 9. Pooled Expanding Pulse Wavefront Rings (ripple across pedestal on every real check)
    const POOL_SIZE = 3;
    const pulseRings = Array.from({ length: POOL_SIZE }, () => {
      const mat = new THREE.MeshBasicMaterial({
        color: accentColor.clone(),
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.028, 10, 72), mat);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = 0.42;
      rootGroup.add(mesh);
      return { mesh, mat, age: 99, active: false };
    });
    let lastPulseSeq = stateRef.current.pulseSeq;
    let ringCursor = 0;

    function triggerWaveRing(colorHex: number) {
      const ring = pulseRings[ringCursor % POOL_SIZE];
      ringCursor += 1;
      ring.age = 0;
      ring.active = true;
      ring.mat.color.setHex(colorHex);
      ring.mesh.scale.set(1, 1, 1);
      ring.mat.opacity = 0.9;
    }

    // Trigger an initial calm welcome ripple
    triggerWaveRing(STATUS_COLORS[stateRef.current.status]);

    // Pre-warm shaders once on GPU devices
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Responsive resize observer
    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    // Animation loop with software WebGL afterDraw pacing
    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let elapsed = 0;
    const currentAccent = new THREE.Color(STATUS_COLORS[stateRef.current.status]);
    const targetAccent = new THREE.Color(STATUS_COLORS[stateRef.current.status]);
    const currentBg = new THREE.Color(initialBg);
    const targetBg = new THREE.Color(initialBg);
    let lastDark = stateRef.current.isDark;
    let autoPingTimer = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function updateScene(dt: number) {
      const s = stateRef.current;
      const motionScale = prefersReducedMotion ? 0.2 : 1.0;
      elapsed += dt * motionScale;

      // Handle theme switching smoothly without destroying WebGL context
      if (s.isDark !== lastDark) {
        lastDark = s.isDark;
        dialMat.map = getDialTexture(s.isDark);
        dialMat.needsUpdate = true;
        pedestalMat.color.setHex(s.isDark ? 0x16222c : 0xd0ddd8);
        floorMat.color.setHex(s.isDark ? 0x0b1218 : 0xe3ebe8);
        bezelMat.color.setHex(s.isDark ? 0x64748b : 0x475569);
        gimbalMat.color.setHex(s.isDark ? 0x94a3b8 : 0x475569);
        hubMat.color.setHex(s.isDark ? 0x1e2d39 : 0x94a3b8);
        coreSphereMat.color.setHex(s.isDark ? 0x0f1f29 : 0x1f3a34);
        probeBodyMat.color.setHex(s.isDark ? 0xcbd5e1 : 0x334155);
      }

      targetBg.setHex(s.isDark ? 0x080d12 : 0xeef3f1);
      currentBg.lerp(targetBg, 1 - Math.exp(-6 * dt));
      (scene.background as THREE.Color).copy(currentBg);
      if (scene.fog) {
        scene.fog.color.copy(currentBg);
      }

      // Smooth semantic accent transition
      targetAccent.setHex(STATUS_COLORS[s.status]);
      currentAccent.lerp(targetAccent, 1 - Math.exp(-5 * dt));

      innerGlowRingMat.color.copy(currentAccent);
      innerGlowRingMat.emissive.copy(currentAccent);
      cageMat.color.copy(currentAccent);
      cageMat.emissive.copy(currentAccent);
      coreSphereMat.emissive.copy(currentAccent);
      coreLight.color.copy(currentAccent);
      waveMat.color.copy(currentAccent);
      waveEchoMat.color.copy(currentAccent);
      curtainMat.color.copy(currentAccent);
      barMat.emissive.copy(currentAccent);

      // Fire wave rings on real check completion
      if (s.pulseSeq !== lastPulseSeq) {
        lastPulseSeq = s.pulseSeq;
        triggerWaveRing(STATUS_COLORS[s.status]);
      }

      // Subtle periodic heartbeat ring reflecting real status rhythm
      const beatInterval =
        s.status === 'checking'
          ? 0.9
          : s.status === 'reachable'
            ? THREE.MathUtils.clamp((s.latencyMs ?? 180) / 110 + 1.4, 1.8, 3.2)
            : s.status === 'slow'
              ? 3.4
              : s.status === 'unreachable'
                ? 4.2
                : 2.8;
      autoPingTimer += dt;
      if (autoPingTimer >= beatInterval) {
        autoPingTimer = 0;
        triggerWaveRing(STATUS_COLORS[s.status]);
      }

      // Update expanding wavefront rings
      for (const ring of pulseRings) {
        if (!ring.active) continue;
        ring.age += dt;
        const progress = ring.age / 2.2;
        if (progress >= 1) {
          ring.active = false;
          ring.mat.opacity = 0;
        } else {
          const eased = 1 - Math.pow(1 - progress, 3);
          const scale = 0.9 + eased * 2.5;
          ring.mesh.scale.set(scale, scale, 1);
          ring.mat.opacity = (1 - progress) * 0.72;
        }
      }

      // Globe hover & rotation
      const heartbeatBoost =
        s.status === 'checking'
          ? Math.sin(elapsed * 7) * 0.04
          : s.status === 'unreachable'
            ? 0
            : Math.pow(Math.max(0, Math.sin(elapsed * (Math.PI / beatInterval))), 12) * 0.05;

      globeGroup.position.y = 1.72 + Math.sin(elapsed * 1.1) * 0.08;
      globeGroup.scale.setScalar(1 + heartbeatBoost);
      cageGroup.rotation.y += dt * (s.status === 'checking' ? 1.15 : 0.24) * motionScale;
      coreLight.intensity = 3.8 + heartbeatBoost * 24;

      // Gimbal rings rotate gracefully
      gimbalOuterGroup.position.y = globeGroup.position.y;
      outerGimbal.rotation.z += dt * 0.28 * motionScale;
      innerGimbal.rotation.y -= dt * 0.42 * motionScale;

      // Orbiting URL probes
      probeGroup.position.y = globeGroup.position.y;
      for (const pr of probes) {
        const angle = elapsed * pr.speed * (s.status === 'checking' ? 2.4 : 1.0) + pr.phase;
        const x = Math.cos(angle) * pr.radius;
        const z = Math.sin(angle) * pr.radius;
        const y = Math.sin(angle) * pr.tilt;
        pr.group.position.set(x, y, z);
        pr.group.rotation.y = -angle;
      }

      // Live 3D circular ECG waveform driven by status & real measured latency
      const waveSpeed = s.status === 'checking' ? 0.52 : s.status === 'slow' ? 0.16 : 0.28;
      const amp =
        s.status === 'unreachable'
          ? 0.08
          : s.status === 'checking'
            ? 0.42
            : s.status === 'slow'
              ? 0.52
              : s.status === 'reachable'
                ? THREE.MathUtils.clamp(0.75 - ((s.latencyMs ?? 150) / 1400) * 0.28, 0.45, 0.78)
                : 0.46;

      for (let i = 0; i <= WAVE_SEGMENTS; i++) {
        const u = i / WAVE_SEGMENTS;
        const angle = u * Math.PI * 2;
        const phase1 = (u + elapsed * waveSpeed) % 1;
        const phase2 = (u + elapsed * waveSpeed + 0.5) % 1;

        let h: number;
        if (s.status === 'checking') {
          h = Math.sin(angle * 6 - elapsed * 6.5) * 0.22 + Math.cos(angle * 3 + elapsed * 3.5) * 0.12;
        } else if (s.status === 'unreachable') {
          h = Math.sin(angle * 18 + elapsed * 2.5) * 0.04;
        } else {
          h = (ecgSpike(phase1) + ecgSpike(phase2) * 0.65) * amp;
        }

        const x = Math.cos(angle) * waveRadius;
        const z = Math.sin(angle) * waveRadius;
        const idx = i * 3;
        wavePositions[idx] = x;
        wavePositions[idx + 1] = h;
        wavePositions[idx + 2] = z;

        waveEchoPositions[idx] = x * 1.03;
        waveEchoPositions[idx + 1] = h * 0.55;
        waveEchoPositions[idx + 2] = z * 1.03;

        const cIdx = i * 6;
        curtainPositions[cIdx] = x;
        curtainPositions[cIdx + 1] = 0.0;
        curtainPositions[cIdx + 2] = z;
        curtainPositions[cIdx + 3] = x;
        curtainPositions[cIdx + 4] = Math.max(0.05, 0.69 + h);
        curtainPositions[cIdx + 5] = z;
      }
      waveGeo.attributes.position.needsUpdate = true;
      waveEchoGeo.attributes.position.needsUpdate = true;
      curtainGeo.attributes.position.needsUpdate = true;

      // Update 48 instanced radial telemetry columns
      const recent = s.history;
      for (let i = 0; i < BAR_COUNT; i++) {
        const angle = (i / BAR_COUNT) * Math.PI * 2;
        let targetH = 0.14;
        if (s.status === 'checking') {
          targetH = 0.22 + Math.abs(Math.sin(angle * 3 - elapsed * 5)) * 0.45;
        } else if (s.status === 'unreachable') {
          targetH = 0.08 + Math.abs(Math.sin(angle * 2 + elapsed * 1.5)) * 0.08;
        } else if (recent.length > 0) {
          const item = recent[i % recent.length];
          const lat = item.latencyMs ?? 900;
          const norm = THREE.MathUtils.clamp(1 - lat / 1400, 0.18, 0.92);
          targetH = norm * 0.58 + Math.max(0, Math.sin(angle * 2 - elapsed * 2.2)) * 0.14;
          _tmpColor.setHex(STATUS_COLORS[item.status]);
        } else {
          targetH = 0.16 + Math.abs(Math.sin(angle * 4 - elapsed * 1.4)) * 0.24;
          _tmpColor.copy(currentAccent);
        }
        if (recent.length === 0 || s.status === 'checking' || s.status === 'unreachable') {
          _tmpColor.copy(currentAccent);
        }

        barHeights[i] = THREE.MathUtils.damp(barHeights[i], targetH, 6, dt);

        const radius = 2.44;
        _tmpObj.position.set(Math.cos(angle) * radius, 0.355, Math.sin(angle) * radius);
        _tmpObj.rotation.set(0, -angle + Math.PI / 2, 0);
        _tmpObj.scale.set(1, barHeights[i], 1);
        _tmpObj.updateMatrix();
        barsMesh.setMatrixAt(i, _tmpObj.matrix);
        barsMesh.setColorAt(i, _tmpColor);
      }
      barsMesh.instanceMatrix.needsUpdate = true;
      if (barsMesh.instanceColor) barsMesh.instanceColor.needsUpdate = true;

      // Smooth camera reset damping
      if (s.resetRequested) {
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camTargetPos.x, 5, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camTargetPos.y, 5, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camTargetPos.z, 5, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _camTargetLook.x, 5, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _camTargetLook.y, 5, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _camTargetLook.z, 5, dt);
        if (camera.position.distanceTo(_camTargetPos) < 0.04) {
          s.resetRequested = false;
        }
      }

      controls.autoRotate = !isSoftwareGl && s.autoRotate && !prefersReducedMotion;
      controls.update();
    }

    let pausedByVisibility = document.hidden;
    const scheduleNext = () => {
      if (disposed || pausedByVisibility) return;
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    function tick() {
      if (disposed || pausedByVisibility) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      updateScene(dt);
      renderer.render(scene, camera);

      scheduleNext();
    }

    const onVisibilityChange = () => {
      pausedByVisibility = document.hidden;
      if (pausedByVisibility) {
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
      } else {
        lastTime = performance.now();
        scheduleNext();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    if (!pausedByVisibility) {
      tick();
    } else {
      updateScene(0);
      renderer.render(scene, camera);
    }

    // Wire reset helper onto container element dataset via ref callback pattern
    const handleResetEvent = () => {
      stateRef.current.resetRequested = true;
    };
    container.addEventListener('pw-reset-camera', handleResetEvent);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      container.removeEventListener('pw-reset-camera', handleResetEvent);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) {
          (obj as THREE.Mesh).geometry.dispose();
        }
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      dialTexDark?.dispose();
      dialTexLight?.dispose();
      contactShadowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const handleResetView = () => {
    mountRef.current?.dispatchEvent(new Event('pw-reset-camera'));
  };

  const statusTextColor =
    status === 'reachable'
      ? 'text-[#047857] dark:text-[#10B981]'
      : status === 'slow'
        ? 'text-amber-700 dark:text-[#F59E0B]'
        : status === 'unreachable'
          ? 'text-red-600 dark:text-[#EF4444]'
          : 'text-sky-700 dark:text-[#38BDF8]';

  return (
    <div className="relative w-full h-[380px] sm:h-[440px] lg:h-[480px] rounded-xl overflow-hidden border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#EEF3F1] dark:bg-[#080D12]">
      {/* Isolated WebGL mount container */}
      <div
        ref={mountRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        aria-label="Interactive 3D website pulse visualization"
      />

      {(webglUnavailable || contextLost) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#EEF3F1] dark:bg-[#080D12]">
          <Activity className={`w-10 h-10 mb-3 ${statusTextColor}`} aria-hidden="true" />
          <p className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            3D view unavailable in this browser
          </p>
          <p className="mt-1 text-xs text-[#52645D] dark:text-[#94A3B8] max-w-sm">
            Website pulse checks still run normally above. Enable hardware acceleration to inspect the 3D signal globe.
          </p>
        </div>
      )}

      {/* Minimal top-left semantic readout (no pills, no backdrop-filter over WebGL) */}
      <div className="pointer-events-none absolute top-4 left-4 z-10 px-3 py-2 rounded-lg bg-white/90 dark:bg-[#0B1218]/90 border border-[#DDE7E3] dark:border-[#1D2B35]">
        <div className="text-[11px] font-medium text-[#52645D] dark:text-[#94A3B8] truncate max-w-[220px]">
          {activeHost || 'Interactive 3D Globe'}
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-xs font-semibold tabular-nums">
          <span className={statusTextColor}>{getPulseStatusLabel(status)}</span>
          {latencyMs !== null && (
            <>
              <span className="text-[#64748B]" aria-hidden="true">·</span>
              <span className="font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">{latencyMs} ms</span>
            </>
          )}
        </div>
      </div>

      {/* Collapsible bottom control dock (solid/rgba surface — no backdrop-filter over WebGL) */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-1.5 max-w-[94%]">
        <button
          type="button"
          onClick={() => setControlsOpen((prev) => !prev)}
          aria-expanded={controlsOpen}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white/92 dark:bg-[#0B1218]/92 border border-[#DDE7E3] dark:border-[#1D2B35] text-[#52645D] dark:text-[#94A3B8] hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors cursor-pointer whitespace-nowrap"
        >
          {controlsOpen ? (
            <>
              <ChevronDown className="w-3 h-3" aria-hidden="true" />
              Hide Controls
            </>
          ) : (
            <>
              <ChevronUp className="w-3 h-3" aria-hidden="true" />
              Show Controls
            </>
          )}
        </button>

        {controlsOpen && (
          <div className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-white/94 dark:bg-[#0B1218]/94 border border-[#DDE7E3] dark:border-[#1D2B35] shadow-sm">
            {onQuickCheck && (
              <button
                type="button"
                disabled={checking}
                onClick={onQuickCheck}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                {checking ? 'Pinging...' : 'Pulse Now'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setAutoRotate((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-[#10241D] dark:text-[#F8FAFC] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] transition-colors cursor-pointer whitespace-nowrap"
            >
              {autoRotate ? (
                <>
                  <Pause className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
                  Pause Orbit
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
                  Orbit
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleResetView}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-[#10241D] dark:text-[#F8FAFC] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
              Reset View
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
