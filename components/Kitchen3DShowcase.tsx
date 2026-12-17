'use client';

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TomatitoAvatar } from './TomatitoAvatar';

interface Kitchen3DShowcaseProps {
  /** Freshness health score 0..100 influences subtle ambient warmth & motion cadence */
  freshnessScore?: number;
  /** Clicking/tapping the 3D scene triggers a playful spin impulse and optional callback */
  onTap?: () => void;
  className?: string;
}

// Reusable math objects at module scope (zero GC inside animation loop)
const _targetRot = { x: 0.24, y: -0.32 };

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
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

function createCeramicTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#FFF7EA';
    ctx.fillRect(0, 0, 256, 256);
    // Subtle handmade Mediterranean stoneware speckles
    for (let i = 0; i < 650; i++) {
      const x = (i * 73) % 256;
      const y = (i * 137) % 256;
      const r = (i % 3) * 0.45 + 0.4;
      ctx.fillStyle = i % 5 === 0 ? 'rgba(139, 108, 72, 0.14)' : 'rgba(15, 107, 74, 0.05)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Delicate hand-painted green ceramic rim band
    ctx.fillStyle = '#0F6B4A';
    ctx.fillRect(0, 12, 256, 8);
    ctx.fillStyle = '#0B2F50';
    ctx.fillRect(0, 24, 256, 3);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createOliveWoodTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 256, 256);
    grad.addColorStop(0, '#D7B286');
    grad.addColorStop(0.5, '#C49A6C');
    grad.addColorStop(1, '#B38452');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(92, 60, 28, 0.18)';
    ctx.lineWidth = 2;
    for (let y = 8; y < 256; y += 11) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(85, y + Math.sin(y) * 5, 170, y - Math.cos(y) * 5, 256, y);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 18, 128, 128, 122);
    grad.addColorStop(0, 'rgba(11, 47, 80, 0.36)');
    grad.addColorStop(0.55, 'rgba(11, 47, 80, 0.14)');
    grad.addColorStop(1, 'rgba(11, 47, 80, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLeafGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(0.18, 0.08, 0.22, 0.34, 0, 0.5);
  shape.bezierCurveTo(-0.22, 0.34, -0.18, 0.08, 0, 0);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.025,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.014,
    bevelThickness: 0.012,
  });
  geo.center();
  return geo;
}

/**
 * Interactive 3D Mediterranean Kitchen Bowl centerpiece powered by Three.js PBR.
 * Features composite multi-part procedural models:
 * - Handcrafted stoneware bowl + olive-wood board
 * - Glossy heirloom Tomatito (body, 5 beveled sepals, curved tube stem)
 * - Olive-oil glass cruet (bottle, golden oil core, cork, brushed brass spout)
 * - Sculpted fresh lemon & floating beveled basil leaves
 */
export function Kitchen3DShowcase({
  freshnessScore = 85,
  onTap,
  className = '',
}: Kitchen3DShowcaseProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onTapRef = useRef(onTap);
  const scoreRef = useRef(freshnessScore);

  useEffect(() => {
    onTapRef.current = onTap;
  }, [onTap]);

  useEffect(() => {
    scoreRef.current = freshnessScore;
  }, [freshnessScore]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let frameId = 0;
    const isSoftwareGl = detectSoftwareWebGL();
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const width = Math.max(160, container.clientWidth || 260);
    const height = Math.max(160, container.clientHeight || 220);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xfff6e6); // Official Mi Casa Warm Cream
    scene.fog = new THREE.Fog(0xfff6e6, 9, 18);

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 2.35, 5.2);
    camera.lookAt(0, 0.35, 0);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.position = 'absolute';
    renderer.domElement.style.inset = '0';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'pan-y';
    container.appendChild(renderer.domElement);

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    // Studio reflection environment (RoomEnvironment + PMREM)
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    // 3-Point Warm/Cool Studio Rig
    const hemiLight = new THREE.HemisphereLight(0xeef8f2, 0xb8966e, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.85);
    keyLight.position.set(3.8, 5.6, 4.2);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 16;
      keyLight.shadow.camera.left = -3.2;
      keyLight.shadow.camera.right = 3.2;
      keyLight.shadow.camera.top = 3.2;
      keyLight.shadow.camera.bottom = -3.2;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xdff3e6, 0.7);
    rimLight.position.set(-4.2, 3.0, -3.5);
    scene.add(rimLight);

    // Track disposable resources
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };
    const trackTex = <T extends THREE.Texture>(t: T): T => {
      textures.push(t);
      return t;
    };

    const ceramicTex = trackTex(createCeramicTexture(maxAnisotropy));
    const woodTex = trackTex(createOliveWoodTexture(maxAnisotropy));
    const shadowTex = trackTex(createContactShadowTexture());

    // Root turntable group (pivoted cleanly at bottom-center y=0)
    const kitchenGroup = new THREE.Group();
    scene.add(kitchenGroup);

    // Soft grounded contact shadow plane
    const shadowGeo = trackGeo(new THREE.PlaneGeometry(4.2, 4.2));
    const shadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.55,
      })
    );
    const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.005;
    kitchenGroup.add(contactShadow);

    // 1. Olive-wood serving board (LatheGeometry with beveled edge)
    const boardPts = [
      new THREE.Vector2(0.0, 0.01),
      new THREE.Vector2(1.48, 0.01),
      new THREE.Vector2(1.62, 0.06),
      new THREE.Vector2(1.64, 0.12),
      new THREE.Vector2(1.56, 0.16),
      new THREE.Vector2(0.0, 0.16),
    ];
    const boardGeo = trackGeo(new THREE.LatheGeometry(boardPts, 48));
    const boardMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: woodTex,
        roughness: 0.72,
        metalness: 0.02,
      })
    );
    const boardMesh = new THREE.Mesh(boardGeo, boardMat);
    boardMesh.receiveShadow = !isSoftwareGl;
    boardMesh.castShadow = !isSoftwareGl;
    kitchenGroup.add(boardMesh);

    // 2. Handcrafted Mediterranean ceramic bowl (LatheGeometry with rim)
    const bowlPts = [
      new THREE.Vector2(0.0, 0.165),
      new THREE.Vector2(0.68, 0.165),
      new THREE.Vector2(0.95, 0.3),
      new THREE.Vector2(1.16, 0.62),
      new THREE.Vector2(1.22, 0.84),
      new THREE.Vector2(1.15, 0.87),
      new THREE.Vector2(1.08, 0.82),
      new THREE.Vector2(0.96, 0.52),
      new THREE.Vector2(0.64, 0.28),
      new THREE.Vector2(0.0, 0.25),
    ];
    const bowlGeo = trackGeo(new THREE.LatheGeometry(bowlPts, 48));
    const bowlMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        map: ceramicTex,
        roughness: 0.3,
        metalness: 0.02,
        clearcoat: 0.55,
        clearcoatRoughness: 0.18,
      })
    );
    const bowlMesh = new THREE.Mesh(bowlGeo, bowlMat);
    bowlMesh.position.set(-0.22, 0, 0.06);
    bowlMesh.castShadow = !isSoftwareGl;
    bowlMesh.receiveShadow = !isSoftwareGl;
    kitchenGroup.add(bowlMesh);

    // 3. Composite 3D Hero "Tomatito" nestled in the ceramic bowl
    const tomatoGroup = new THREE.Group();
    tomatoGroup.position.set(-0.22, 0.78, 0.18);
    kitchenGroup.add(tomatoGroup);

    // Sculpted organically ribbed heirloom tomato body
    const tomatoGeo = trackGeo(new THREE.SphereGeometry(0.56, 36, 28));
    const posAttr = tomatoGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      const angle = Math.atan2(z, x);
      const rib = 1 + 0.048 * Math.cos(angle * 6) * (1 - Math.abs(y / 0.56));
      // Slight dimple at the top crown
      const dimple = y > 0.3 ? -0.09 * Math.pow((y - 0.3) / 0.26, 2) : 0;
      posAttr.setXYZ(i, x * rib * 1.07, y * 0.86 + dimple, z * rib * 1.07);
    }
    tomatoGeo.computeVertexNormals();

    const tomatoMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xd93829,
        roughness: 0.22,
        metalness: 0.0,
        clearcoat: 0.78,
        clearcoatRoughness: 0.14,
      })
    );
    const tomatoBody = new THREE.Mesh(tomatoGeo, tomatoMat);
    tomatoBody.castShadow = !isSoftwareGl;
    tomatoBody.receiveShadow = !isSoftwareGl;
    tomatoGroup.add(tomatoBody);

    // 5 Beveled green calyx sepals around crown
    const sepalGeo = trackGeo(createLeafGeometry());
    const sepalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x0f6b4a,
        roughness: 0.62,
        metalness: 0.0,
      })
    );
    for (let s = 0; s < 5; s++) {
      const sepal = new THREE.Mesh(sepalGeo, sepalMat);
      const ang = (s / 5) * Math.PI * 2;
      sepal.scale.set(0.46, 0.62, 0.65);
      sepal.position.set(Math.cos(ang) * 0.14, 0.42, Math.sin(ang) * 0.14);
      sepal.rotation.set(Math.PI / 2.3, -ang + Math.PI / 2, 0);
      tomatoGroup.add(sepal);
    }

    // Curved organic stem (TubeGeometry)
    const stemCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.4, 0),
      new THREE.Vector3(0.03, 0.56, 0.02),
      new THREE.Vector3(0.11, 0.68, -0.04),
    ]);
    const stemGeo = trackGeo(new THREE.TubeGeometry(stemCurve, 14, 0.036, 8, false));
    const stemMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e5c3a,
        roughness: 0.78,
      })
    );
    const stemMesh = new THREE.Mesh(stemGeo, stemMat);
    tomatoGroup.add(stemMesh);

    // 4. Composite Mediterranean Lemon beside Tomatito
    const lemonGroup = new THREE.Group();
    lemonGroup.position.set(-0.74, 0.72, -0.18);
    lemonGroup.rotation.set(0.32, 0.5, -0.45);
    kitchenGroup.add(lemonGroup);

    const lemonPts = [
      new THREE.Vector2(0.0, -0.34),
      new THREE.Vector2(0.07, -0.29),
      new THREE.Vector2(0.22, -0.16),
      new THREE.Vector2(0.27, 0.0),
      new THREE.Vector2(0.22, 0.16),
      new THREE.Vector2(0.07, 0.29),
      new THREE.Vector2(0.0, 0.34),
    ];
    const lemonGeo = trackGeo(new THREE.LatheGeometry(lemonPts, 28));
    const lemonMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xf4c430,
        roughness: 0.48,
        metalness: 0.0,
        clearcoat: 0.18,
      })
    );
    const lemonMesh = new THREE.Mesh(lemonGeo, lemonMat);
    lemonMesh.castShadow = !isSoftwareGl;
    lemonGroup.add(lemonMesh);

    // 5. Composite Extra-Virgin Olive Oil Glass Cruet on right side of olive-wood board
    const cruetGroup = new THREE.Group();
    cruetGroup.position.set(0.95, 0.165, -0.22);
    kitchenGroup.add(cruetGroup);

    // Inner golden olive oil volume (renderOrder 1)
    const oilPts = [
      new THREE.Vector2(0.0, 0.04),
      new THREE.Vector2(0.29, 0.04),
      new THREE.Vector2(0.32, 0.42),
      new THREE.Vector2(0.26, 0.68),
      new THREE.Vector2(0.0, 0.68),
    ];
    const oilGeo = trackGeo(new THREE.LatheGeometry(oilPts, 32));
    const oilMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xc9a31e,
        roughness: 0.12,
        metalness: 0.05,
        clearcoat: 0.6,
      })
    );
    const oilMesh = new THREE.Mesh(oilGeo, oilMat);
    oilMesh.renderOrder = 1;
    cruetGroup.add(oilMesh);

    // Outer optical glass cruet body (renderOrder 2, depthWrite: false)
    const bottlePts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.34, 0.0),
      new THREE.Vector2(0.38, 0.45),
      new THREE.Vector2(0.3, 0.8),
      new THREE.Vector2(0.14, 1.02),
      new THREE.Vector2(0.13, 1.24),
      new THREE.Vector2(0.16, 1.28),
    ];
    const bottleGeo = trackGeo(new THREE.LatheGeometry(bottlePts, 36));
    const glassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xf4fbf6,
        roughness: 0.08,
        metalness: 0.0,
        transmission: isSoftwareGl ? 0 : 0.88,
        transparent: true,
        opacity: isSoftwareGl ? 0.34 : 1.0,
        ior: 1.52,
        thickness: 0.45,
        clearcoat: 1.0,
        depthWrite: false,
      })
    );
    const bottleMesh = new THREE.Mesh(bottleGeo, glassMat);
    bottleMesh.renderOrder = 2;
    bottleMesh.castShadow = !isSoftwareGl;
    cruetGroup.add(bottleMesh);

    // Matte natural cork stopper
    const corkGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.095, 0.2, 20));
    const corkMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb98b58,
        roughness: 0.92,
        metalness: 0.0,
      })
    );
    const corkMesh = new THREE.Mesh(corkGeo, corkMat);
    corkMesh.position.y = 1.32;
    cruetGroup.add(corkMesh);

    // Brushed brass spout tip
    const spoutCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 1.38, 0),
      new THREE.Vector3(0.05, 1.52, 0.02),
      new THREE.Vector3(0.16, 1.58, 0.04),
    ]);
    const spoutGeo = trackGeo(new THREE.TubeGeometry(spoutCurve, 12, 0.026, 10, false));
    const brassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xd4af37,
        metalness: 0.92,
        roughness: 0.2,
        clearcoat: 0.4,
      })
    );
    const spoutMesh = new THREE.Mesh(spoutGeo, brassMat);
    cruetGroup.add(spoutMesh);

    // 6. Floating fresh basil leaves (ambient gentle orbital bob)
    const basilGroup = new THREE.Group();
    kitchenGroup.add(basilGroup);
    const basilMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x168058,
        roughness: 0.56,
        metalness: 0.0,
      })
    );
    const basilSpecs = [
      { pos: [0.35, 1.32, 0.42], rot: [0.6, 0.5, -0.4], scale: 0.75 },
      { pos: [-0.88, 1.18, 0.46], rot: [-0.4, 1.2, 0.5], scale: 0.65 },
      { pos: [0.58, 0.96, -0.68], rot: [0.8, -0.7, 0.3], scale: 0.58 },
    ] as const;
    const basilLeaves: Array<{ mesh: THREE.Mesh; baseY: number; phase: number }> = [];
    basilSpecs.forEach((spec, idx) => {
      const leaf = new THREE.Mesh(sepalGeo, basilMat);
      leaf.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
      leaf.rotation.set(spec.rot[0], spec.rot[1], spec.rot[2]);
      leaf.scale.setScalar(spec.scale);
      leaf.castShadow = !isSoftwareGl;
      basilGroup.add(leaf);
      basilLeaves.push({ mesh: leaf, baseY: spec.pos[1], phase: idx * 2.1 });
    });

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Interactive pointer tilt + swipe spin
    let pointerDown = false;
    let pointerMoved = false;
    let lastX = 0;
    let spinVelocity = 0;
    let currentRotX = _targetRot.x;
    let currentRotY = _targetRot.y;
    let targetTiltX = _targetRot.x;
    let targetTiltY = _targetRot.y;

    const handlePointerDown = (e: PointerEvent) => {
      pointerDown = true;
      pointerMoved = false;
      lastX = e.clientX;
    };
    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
      if (pointerDown) {
        const dx = e.clientX - lastX;
        if (Math.abs(dx) > 3) pointerMoved = true;
        lastX = e.clientX;
        targetTiltY += dx * 0.012;
      } else {
        targetTiltX = 0.22 + ny * 0.14;
        targetTiltY = -0.32 + nx * 0.32;
      }
    };
    const handlePointerUp = () => {
      if (pointerDown && !pointerMoved) {
        spinVelocity = 2.6;
        onTapRef.current?.();
      }
      pointerDown = false;
    };
    const handlePointerLeave = () => {
      pointerDown = false;
      targetTiltX = _targetRot.x;
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
    };

    const domEl = renderer.domElement;
    domEl.addEventListener('pointerdown', handlePointerDown);
    domEl.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    domEl.addEventListener('pointerleave', handlePointerLeave);
    domEl.addEventListener('webglcontextlost', handleContextLost, false);

    // ResizeObserver keeps aspect ratio crisp without layout shift
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || disposed) return;
      const nextW = Math.max(120, Math.floor(entry.contentRect.width));
      const nextH = Math.max(120, Math.floor(entry.contentRect.height));
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH, false);
    });
    ro.observe(container);

    // Software-WebGL GPU-fence pacing helper (WebGL2 fenceSync with safe WebGL1 fallback)
    const afterDraw = (cb: () => void) => {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext | WebGLRenderingContext | null;
      if (!gl || typeof (gl as WebGL2RenderingContext).fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const gl2 = gl as WebGL2RenderingContext;
      const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl2.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl2.deleteSync(sync);
          return;
        }
        const state = sync && gl2.getSyncParameter(sync, gl2.SYNC_STATUS);
        if (state === gl2.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl2.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const clock = new THREE.Clock();

    const renderFrame = () => {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.getElapsedTime();

      if (!prefersReducedMotion) {
        // Gentle idle showcase sway + smooth tap spin decay
        if (Math.abs(spinVelocity) > 0.01) {
          targetTiltY += spinVelocity * dt;
          spinVelocity = THREE.MathUtils.damp(spinVelocity, 0, 3.8, dt);
        } else if (!pointerDown) {
          targetTiltY += dt * 0.16;
        }

        currentRotX = THREE.MathUtils.damp(currentRotX, targetTiltX, 6, dt);
        currentRotY = THREE.MathUtils.damp(currentRotY, targetTiltY, 6, dt);

        kitchenGroup.rotation.x = currentRotX - 0.22;
        kitchenGroup.rotation.y = currentRotY;

        // Subtle organic breath on Tomatito & floating basil leaves
        const healthBounce = scoreRef.current >= 70 ? 0.025 : 0.015;
        tomatoGroup.position.y = 0.78 + Math.sin(elapsed * 2.0) * healthBounce;
        tomatoGroup.rotation.z = Math.sin(elapsed * 1.3) * 0.04;

        for (const item of basilLeaves) {
          item.mesh.position.y = item.baseY + Math.sin(elapsed * 1.8 + item.phase) * 0.055;
          item.mesh.rotation.y += dt * 0.45;
        }
      }

      renderer.render(scene, camera);

      if (prefersReducedMotion) return;

      if (isSoftwareGl) {
        afterDraw(renderFrame);
      } else {
        frameId = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      ro.disconnect();
      domEl.removeEventListener('pointerdown', handlePointerDown);
      domEl.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      domEl.removeEventListener('pointerleave', handlePointerLeave);
      domEl.removeEventListener('webglcontextlost', handleContextLost, false);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      envRT.dispose();
      renderer.dispose();
      if (domEl.parentNode === container) {
        container.removeChild(domEl);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      aria-label="Escena interactiva en 3D de tu cocina mediterránea con Tomatito"
      role="img"
      className={`relative w-full h-full select-none cursor-grab active:cursor-grabbing bg-cream overflow-hidden ${className}`}
    >
      {/* Graceful visual fallback displayed only if WebGL cannot initialize */}
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 pointer-events-none">
        <TomatitoAvatar size={88} />
        <span className="font-display text-xs font-extrabold text-brand-ink">Tomatito</span>
      </div>
    </div>
  );
}
