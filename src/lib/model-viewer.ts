import {
  AnimationMixer,
  Box3,
  CanvasTexture,
  DirectionalLight,
  Group,
  Material,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Spherical,
  SRGBColorSpace,
  Texture,
  Vector3,
  WebGLRenderer,
  type AnimationAction,
  type Light,
  type Object3D,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import "./model-viewer.css";
import type { ModelView } from "./portfolio";

// Interactive .glb viewer, used by the public full-screen viewer and by /admin.
// Always load this file with import(): three.js is far too big to put on a page
// before someone actually opens a model.

const FOV = 35;
// Framing is chosen at the thumbnail's shape. Narrower screens widen the field
// of view so the same width of the model stays visible.
const REFERENCE_ASPECT = 4 / 3;
const DEFAULT_VIEW: ModelView = [1.62, 0.85, 2.15, 0, 0, 0];

export interface ModelViewer {
  element: HTMLElement;
  triangles: number;
  view(): ModelView;
  /** A 4:3 picture from the current angle. */
  capture(): Promise<Blob>;
  dispose(): void;
}

function makeBackground(): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(128, 110, 0, 128, 128, 190);
  gradient.addColorStop(0, "#d6d6db");
  gradient.addColorStop(1, "#8d8d97");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

async function fetchModel(url: string, onProgress?: (percent: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Model request failed (${res.status})`);
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (total > 0) onProgress?.(Math.min(100, Math.round((loaded / total) * 100)));
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes.buffer;
}

const isMesh = (o: Object3D): o is Mesh => (o as Mesh).isMesh === true;

function countTriangles(root: Object3D): number {
  let count = 0;
  root.traverse((o) => {
    if (!isMesh(o)) return;
    const { index, attributes } = o.geometry;
    count += Math.floor((index ? index.count : (attributes.position?.count ?? 0)) / 3);
  });
  return count;
}

function disposeModel(root: Object3D) {
  root.traverse((o) => {
    if (!isMesh(o)) return;
    o.geometry.dispose();
    for (const material of [o.material].flat() as Material[]) {
      for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
      material.dispose();
    }
  });
}

function controlButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

export async function createModelViewer(
  source: string | ArrayBuffer,
  options: { label: string; view?: ModelView; onProgress?: (percent: number) => void },
): Promise<ModelViewer> {
  const data = typeof source === "string" ? await fetchModel(source, options.onProgress) : source;
  const gltf: GLTF = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, "");
  const model = gltf.scene;

  // Lights exported from Blender are thousands of times too bright here, and
  // the viewer brings its own.
  const lights: Object3D[] = [];
  model.traverse((o) => {
    if ((o as Light).isLight) lights.push(o);
    if (isMesh(o)) o.frustumCulled = false; // animated parts can leave their resting bounds
  });
  for (const light of lights) light.removeFromParent();

  // Every model is centred and scaled to the same size, so a saved camera
  // position means the same thing whatever units it was made in.
  const box = new Box3().setFromObject(model, true);
  const radius = box.getSize(new Vector3()).length() / 2;
  if (!Number.isFinite(radius) || radius === 0) throw new Error("There's nothing to show in this model");
  const pivot = new Group();
  pivot.scale.setScalar(1 / radius);
  pivot.position.copy(box.getCenter(new Vector3())).multiplyScalar(-1 / radius);
  pivot.add(model);

  const renderer = new WebGLRenderer({ antialias: true });
  renderer.toneMapping = NeutralToneMapping; // keeps texture colours as painted
  const pixelRatio = Math.min(window.devicePixelRatio, 2);
  renderer.setPixelRatio(pixelRatio);

  const scene = new Scene();
  scene.background = makeBackground();
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, 0.04);
  room.dispose();
  pmrem.dispose();
  scene.environment = environment.texture;
  const key = new DirectionalLight(0xffffff, 1.4);
  key.position.set(2, 4, 3);
  scene.add(pivot, key);

  const camera = new PerspectiveCamera(FOV, REFERENCE_ASPECT, 0.01, 100);
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `${options.label}. 3D model, use the arrow keys to rotate.`);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.2;
  controls.maxDistance = 10;

  let needsRender = true;
  controls.addEventListener("change", () => (needsRender = true));

  function setView(view: ModelView) {
    camera.position.set(view[0], view[1], view[2]);
    controls.target.set(view[3], view[4], view[5]);
    controls.update();
    needsRender = true;
  }
  const startView = options.view ?? DEFAULT_VIEW;
  setView(startView);

  function setSize(width: number, height: number) {
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const halfTan = Math.tan((FOV * Math.PI) / 360) * Math.max(1, REFERENCE_ASPECT / camera.aspect);
    camera.fov = (Math.atan(halfTan) * 360) / Math.PI;
    camera.updateProjectionMatrix();
  }

  canvas.addEventListener("keydown", (event) => {
    const turn = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!turn) return;
    event.preventDefault();
    event.stopPropagation(); // the full-screen viewer uses these keys to change item
    const offset = camera.position.clone().sub(controls.target);
    const spherical = new Spherical().setFromVector3(offset);
    spherical.theta += turn[0] * 0.15;
    spherical.phi += turn[1] * 0.15;
    spherical.makeSafe();
    camera.position.setFromSpherical(spherical).add(controls.target);
    controls.update();
    needsRender = true;
  });

  // --- Wireframe ---

  const wireMaterial = new MeshBasicMaterial({ color: 0x18181b, wireframe: true, transparent: true, opacity: 0.45 });
  const originals = new Map<Mesh, Material | Material[]>();
  model.traverse((o) => {
    if (isMesh(o)) originals.set(o, o.material);
  });
  let wireframe = false;
  function setWireframe(on: boolean) {
    wireframe = on;
    for (const [mesh, material] of originals) mesh.material = on ? wireMaterial : material;
    needsRender = true;
  }

  // --- Animations ---

  const mixer = new AnimationMixer(model);
  let action: AnimationAction | null = null;
  let playing = false;
  function play(index: number) {
    mixer.stopAllAction();
    action = mixer.clipAction(gltf.animations[index]).play();
  }

  // --- Toolbar ---

  const element = document.createElement("div");
  element.className = "model-viewer";
  const toolbar = document.createElement("div");
  toolbar.className = "model-viewer__toolbar";
  const triangles = countTriangles(model);

  if (gltf.animations.length > 0) {
    playing = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    play(0);
    const toggle = controlButton(playing ? "Pause" : "Play", () => {
      playing = !playing;
      toggle.textContent = playing ? "Pause" : "Play";
    });
    toolbar.append(toggle);
    if (gltf.animations.length > 1) {
      const select = document.createElement("select");
      select.setAttribute("aria-label", "Animation");
      gltf.animations.forEach((clip, i) => select.add(new Option(clip.name || `Animation ${i + 1}`, String(i))));
      select.addEventListener("change", () => {
        play(Number(select.value));
        playing = true;
        toggle.textContent = "Pause";
      });
      toolbar.append(select);
    }
  }
  const wireButton = controlButton("Wireframe", () => {
    setWireframe(!wireframe);
    wireButton.setAttribute("aria-pressed", String(wireframe));
  });
  wireButton.setAttribute("aria-pressed", "false");
  const count = document.createElement("span");
  count.textContent = `${triangles.toLocaleString()} triangle${triangles === 1 ? "" : "s"}`;
  toolbar.append(wireButton, controlButton("Reset view", () => setView(startView)), count);
  element.append(canvas, toolbar);

  // --- Drawing: only when something moved, so an open model doesn't drain a phone ---

  const observer = new ResizeObserver(() => {
    if (element.clientWidth === 0 || element.clientHeight === 0) return;
    setSize(element.clientWidth, element.clientHeight);
    renderer.render(scene, camera); // straight away: resizing clears the canvas
  });
  observer.observe(element);

  let last = performance.now();
  let frame = requestAnimationFrame(function draw(now) {
    frame = requestAnimationFrame(draw);
    const delta = Math.min(0.1, (now - last) / 1000);
    last = now;
    controls.update();
    if (playing && action) {
      mixer.update(delta);
      needsRender = true;
    }
    if (!needsRender) return;
    needsRender = false;
    renderer.render(scene, camera);
  });

  return {
    element,
    triangles,
    view: () => [...camera.position.toArray(), ...controls.target.toArray()].map((n) => Number(n.toFixed(4))) as ModelView,
    async capture() {
      const wasWireframe = wireframe;
      setWireframe(false);
      renderer.setPixelRatio(1);
      setSize(1440, 1080);
      renderer.render(scene, camera);
      const picture = new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      renderer.setPixelRatio(pixelRatio);
      setSize(Math.max(1, element.clientWidth), Math.max(1, element.clientHeight));
      setWireframe(wasWireframe);
      const blob = await picture;
      if (!blob) throw new Error("couldn't be turned into a thumbnail");
      return blob;
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      setWireframe(false);
      disposeModel(model);
      wireMaterial.dispose();
      environment.dispose();
      (scene.background as Texture).dispose();
      renderer.dispose();
      renderer.forceContextLoss(); // browsers only allow a handful of live 3D canvases
      element.remove();
    },
  };
}
