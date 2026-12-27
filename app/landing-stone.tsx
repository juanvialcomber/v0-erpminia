'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import type * as THREEType from 'three';

// Rock Master v2: sulfuros de cobre (calcosina, bornita, calcopirita) y vetas de cuarzo,
// texturas PBR embebidas en el GLB servido desde Supabase Storage (permitido por connect-src).
const GLB_URL = 'https://ttlptyheuqeotadtcbaw.supabase.co/storage/v1/object/public/public-assets/motil-rock-master-v2.glb';
// MOTIL Rock Master v2 is approved for the landing; explicit 'disabled' remains a fast rollback.
const HERO_3D_ENABLED = process.env.NEXT_PUBLIC_MOTIL_HERO_3D !== 'disabled';
const CAMERA_Z = 4.8;
const CAMERA_FOV = 32;
const BASE_PITCH = 0.16;

/**
 * The mineral's geometry and PBR materials come only from the supplied GLB.
 * The motion rig and studio lighting remain independent of mesh geometry.
 */
interface LandingStoneProps { force3D?: boolean; initialYaw?: number }

export default function LandingStone({ force3D = false, initialYaw = 0 }: LandingStoneProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLSpanElement>(null);
  const enabled = HERO_3D_ENABLED || force3D;
  // Keep the approved still visible until the first 3D frame has rendered.
  const [fallback, setFallback] = useState(true);

  useEffect(() => {
    if (!enabled) return;
    const stage = stageRef.current;
    const mount = mountRef.current;
    if (!stage || !mount) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;

    async function init() {
      if (!stage || !mount) return;
      const THREE = await import('three');
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      if (cancelled) return;

      const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const compact = matchMedia('(max-width: 900px)').matches;
      const lowPower = compact || navigator.hardwareConcurrency <= 4;
      let renderer: THREEType.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'default' });
      } catch {
        setFallback(true);
        return;
      }
      if (cancelled) { renderer.dispose(); return; }

      renderer.setPixelRatio(Math.min(devicePixelRatio, lowPower ? 1.35 : 1.8));
      renderer.setClearColor(0x171715, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.28;

      // Metallic sulfides need a studio environment to reflect; IBL comes from softbox panels, never shaders that repaint albedo.
      const buildStudioEnvironment = () => {
        const envScene = new THREE.Scene();
        envScene.background = new THREE.Color(0x2c2520);
        const created: THREEType.Mesh[] = [];
        const panel = (w: number, h: number, hex: number, intensity: number, pos: [number, number, number]) => {
          const material = new THREE.MeshBasicMaterial({
            color: new THREE.Color(hex).multiplyScalar(intensity),
            side: THREE.DoubleSide,
          });
          const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
          mesh.position.set(...pos);
          mesh.lookAt(0, 0, 0);
          envScene.add(mesh);
          created.push(mesh);
        };
        panel(9, 7, 0xffe8cc, 6.5, [7, 8, 8]);
        panel(8, 8, 0xdce6f0, 2.5, [-8, 4, 6]);
        panel(9, 6, 0xffd6a8, 4.0, [6, 6, -9]);
        panel(10, 10, 0xffd2a6, 2.2, [0, 11, 0]);
        panel(12, 2.5, 0xff8f3d, 5.0, [0, 3, -10]);
        panel(10, 2.2, 0xff9c4a, 4.0, [-9, 2, 2]);
        const pmrem = new THREE.PMREMGenerator(renderer);
        const target = pmrem.fromScene(envScene, 0.03);
        pmrem.dispose();
        created.forEach((mesh) => {
          mesh.geometry.dispose();
          const material = mesh.material;
          if (Array.isArray(material)) material.forEach((item) => item.dispose());
          else material.dispose();
        });
        return target;
      };
      const studioEnvironment = buildStudioEnvironment();

      const scene = new THREE.Scene();
      scene.environment = studioEnvironment.texture;
      scene.environmentIntensity = 1.25;
      const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 100);
      const orbit = new THREE.Group();
      scene.add(orbit);

      // Neutral studio fill lights complement the IBL without recoloring the GLB textures.
      scene.add(new THREE.HemisphereLight(0xf2e6d8, 0x1a1612, 0.5));
      const key = new THREE.DirectionalLight(0xffeedd, 2.5);
      key.position.set(3, 4.5, 5);
      scene.add(key);
      const fill = new THREE.DirectionalLight(0xdde5ee, 0.75);
      fill.position.set(-4, -0.5, 3);
      scene.add(fill);
      const rim = new THREE.DirectionalLight(0xff9c50, 1.8);
      rim.position.set(-1.5, 2.5, -4);
      scene.add(rim);

      let model: THREEType.Group;
      try {
        const gltf = await new GLTFLoader().loadAsync(GLB_URL);
        if (cancelled) {
          studioEnvironment.dispose();
          renderer.dispose();
          return;
        }
        model = gltf.scene;
        // Asset-first: glTF owns its geometry and baked PBR textures.
      } catch {
        studioEnvironment.dispose();
        renderer.dispose();
        if (!cancelled) setFallback(true);
        return;
      }

      // Fit by real silhouette extents (not the enclosing sphere) so the hero rock has presence without cropping.
      const bounds = new THREE.Box3().setFromObject(model);
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      if (![size.x, size.y, size.z].every((v) => Number.isFinite(v) && v > 0)) {
        studioEnvironment.dispose();
        renderer.dispose();
        setFallback(true);
        return;
      }
      model.position.sub(center);
      const normalizer = new THREE.Group();
      normalizer.add(model);
      orbit.add(normalizer);

      const initialYawRad = (initialYaw * Math.PI) / 180;
      camera.position.set(0, 0.05, CAMERA_Z);
      orbit.rotation.set(BASE_PITCH, initialYawRad, 0);
      renderer.domElement.setAttribute('aria-hidden', 'true');
      mount.appendChild(renderer.domElement);

      let contextLost = false;
      const resize = () => {
        const w = Math.max(1, mount.clientWidth);
        const h = Math.max(1, mount.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        const visibleH = 2 * CAMERA_Z * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
        const visibleW = visibleH * camera.aspect;
        const fitScale = Math.min((0.82 * visibleW) / size.x, (0.82 * visibleH) / size.y);
        normalizer.scale.setScalar(fitScale);
        renderer.setSize(w, h, false);
        renderer.domElement.style.width = '100%';
        renderer.domElement.style.height = '100%';
        if (!contextLost) {
          renderer.render(scene, camera);
          if (!cancelled) setFallback(false);
        }
      };
      const resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(mount);
      resize();

      let visible = true;
      let active = document.visibilityState === 'visible';
      let requestId = 0;
      let last = performance.now();
      let elapsed = 0;
      let pointerX = 0;
      let pointerY = 0;
      let rotationX = 0;
      let rotationY = 0;
      let dragYaw = 0;
      let dragPitch = 0;
      let draggingId: number | null = null;
      let dragX = 0;
      let dragY = 0;

      const draw = (now: number) => {
        requestId = 0;
        if (!visible || !active || reducedMotion || contextLost) return;
        const delta = Math.min(0.05, (now - last) / 1000);
        last = now;
        if (draggingId === null) elapsed += delta;
        const ease = 1 - Math.exp(-4.2 * delta);
        rotationX += (pointerY * -0.11 - rotationX) * ease;
        rotationY += (pointerX * 0.16 - rotationY) * ease;
        // Bounded sway keeps the hero angle on screen instead of drifting away on an endless spin.
        const sway = Math.sin(elapsed * 0.38) * 0.28;
        orbit.rotation.set(BASE_PITCH + rotationX + dragPitch, initialYawRad + rotationY + dragYaw + sway, 0);
        orbit.position.y = Math.sin(elapsed * 0.8) * 0.035;
        renderer.render(scene, camera);
        requestId = requestAnimationFrame(draw);
      };
      const renderStaticFrame = () => {
        if (contextLost) return;
        orbit.rotation.set(BASE_PITCH + dragPitch, initialYawRad + dragYaw, 0);
        renderer.render(scene, camera);
      };
      const start = () => {
        if (requestId || !visible || !active || reducedMotion || contextLost) return;
        last = performance.now();
        requestId = requestAnimationFrame(draw);
      };
      const onDown = (event: PointerEvent) => {
        if (contextLost || event.button !== 0 || !event.isPrimary) return;
        draggingId = event.pointerId;
        dragX = event.clientX;
        dragY = event.clientY;
        stage.setPointerCapture(event.pointerId);
      };
      const onMove = (event: PointerEvent) => {
        const rect = stage.getBoundingClientRect();
        if (draggingId === event.pointerId) {
          // One stage-width of movement corresponds to a complete 360-degree turn.
          dragYaw += ((event.clientX - dragX) / Math.max(1, rect.width)) * Math.PI * 2;
          dragPitch = Math.max(-0.35, Math.min(0.35,
            dragPitch + ((event.clientY - dragY) / Math.max(1, rect.height)) * 0.9));
          dragX = event.clientX;
          dragY = event.clientY;
          if (reducedMotion) renderStaticFrame();
          return;
        }
        pointerX = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        pointerY = ((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
      };
      const onUp = (event: PointerEvent) => {
        if (draggingId !== event.pointerId) return;
        draggingId = null;
        if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
      };
      const onLeave = () => { pointerX = 0; pointerY = 0; };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'ArrowLeft') dragYaw -= 0.16;
        else if (event.key === 'ArrowRight') dragYaw += 0.16;
        else if (event.key === 'ArrowUp') dragPitch = Math.max(-0.35, dragPitch - 0.08);
        else if (event.key === 'ArrowDown') dragPitch = Math.min(0.35, dragPitch + 0.08);
        else if (event.key === 'Home' || event.key === '0') { dragYaw = 0; dragPitch = 0; }
        else return;
        event.preventDefault();
        if (reducedMotion) renderStaticFrame();
        else start();
      };
      const onContextLost = (event: Event) => {
        event.preventDefault();
        contextLost = true;
        cancelAnimationFrame(requestId);
        requestId = 0;
        if (!cancelled) setFallback(true);
      };
      const onVisibility = () => {
        active = document.visibilityState === 'visible';
        if (active) start();
        else { cancelAnimationFrame(requestId); requestId = 0; }
      };
      const observer = new IntersectionObserver(([entry]) => {
        visible = entry?.isIntersecting ?? true;
        if (visible) start();
        else { cancelAnimationFrame(requestId); requestId = 0; }
      }, { rootMargin: '100px' });
      observer.observe(stage);
      document.addEventListener('visibilitychange', onVisibility);
      renderer.domElement.addEventListener('webglcontextlost', onContextLost);
      stage.tabIndex = 0;
      stage.addEventListener('keydown', onKeyDown);
      stage.addEventListener('pointerdown', onDown);
      stage.addEventListener('pointermove', onMove, { passive: true });
      stage.addEventListener('pointerup', onUp);
      stage.addEventListener('pointercancel', onUp);
      stage.addEventListener('pointerleave', onLeave);
      if (reducedMotion) renderStaticFrame();
      else start();
      cleanup = () => {
        cancelAnimationFrame(requestId);
        resizeObserver.disconnect();
        observer.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
        stage.removeEventListener('keydown', onKeyDown);
        stage.removeAttribute('tabindex');
        stage.removeEventListener('pointerdown', onDown);
        stage.removeEventListener('pointermove', onMove);
        stage.removeEventListener('pointerup', onUp);
        stage.removeEventListener('pointercancel', onUp);
        stage.removeEventListener('pointerleave', onLeave);
        scene.environment = null;
        studioEnvironment.dispose();
        model.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            object.geometry.dispose();
            const materials = Array.isArray(object.material) ? object.material : [object.material];
            materials.forEach((material) => {
              Object.values(material).forEach((value) => {
                if (value && typeof value === 'object' && 'isTexture' in value) {
                  (value as THREEType.Texture).dispose();
                }
              });
              material.dispose();
            });
          }
        });
        renderer.dispose();
        renderer.domElement.remove();
      };
    }

    void init().catch(() => { if (!cancelled) setFallback(true); });
    return () => { cancelled = true; cleanup?.(); };
  }, [enabled, initialYaw]);

  return (
    <div
      ref={stageRef}
      role="img"
      aria-label="Roca mineral tridimensional de MOTIL. Arrastra o usa las flechas del teclado para rotar."
      className={`ld-stone-stage${enabled ? ' ld-stone-interactive' : ''}${enabled && !fallback ? ' ld-stone-ready' : ''}`}
      style={enabled ? { touchAction: 'pan-y' } : undefined}
    >
      <span ref={mountRef} className="ld-stone-tilt">
        {fallback ? <Image src="/brand/hero-stone.png" alt="" width={1024} height={1024} className="ld-stone" priority /> : null}
      </span>
    </div>
  );
}
