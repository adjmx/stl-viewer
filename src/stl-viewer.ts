import { LitElement, css, html } from "lit";
import { customElement } from "lit/decorators.js";
import { createRef, ref, type Ref } from "lit/directives/ref.js";
import {
  AmbientLight,
  BufferGeometry,
  Color,
  DirectionalLight,
  Fog,
  GridHelper,
  HemisphereLight,
  Mesh,
  MeshPhongMaterial,
  type NormalBufferAttributes,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three-stdlib";
import { STLLoader } from "three-stdlib";

export interface ModelInfo {
  triangles: number;
  /** Bounding box in the file's own units, Z up. */
  size: { x: number; y: number; z: number };
}

interface STLWorld {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  object: Mesh;
  grid: GridHelper;
  floor: Mesh;
  dirLight: DirectionalLight;
  ambientLight: AmbientLight;
  hemiLight: HemisphereLight;
  controls: OrbitControls;
  animate: () => void;
  resize: (width: number, height: number) => void;
  setSTLGeometry: (geometry: BufferGeometry<NormalBufferAttributes>) => void;
}

function createSTLWorld(canvas: HTMLCanvasElement): STLWorld {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    preserveDrawingBuffer: true,
    alpha: true,
  });
  renderer.shadowMap.enabled = true;

  const scene = new Scene();
  scene.background = new Color(0xa0a0a0);
  scene.fog = new Fog(0xa0a0a0, 4, 20);

  const camera = new PerspectiveCamera(
    75,
    canvas.width / canvas.height,
    0.1,
    1000,
  );
  camera.position.set(-2, 2, -2.5);
  scene.add(camera);

  const hemiLight = new HemisphereLight(0xffffff, 0x444444, 3);
  hemiLight.position.set(0, 20, 0);
  scene.add(hemiLight);

  const ambientLight = new AmbientLight(0xffffff, 0.5);
  scene.add(ambientLight);

  const dirLight = new DirectionalLight(0xffffff);
  dirLight.position.set(-5, 15, 10);
  dirLight.castShadow = true;
  scene.add(dirLight);

  const floor = new Mesh(
    new PlaneGeometry(40, 40),
    new MeshPhongMaterial({ color: 0xbbbbbb, depthWrite: false }),
  );
  floor.rotation.set(-Math.PI / 2, 0, 0);
  floor.receiveShadow = true;
  scene.add(floor);

  const grid = new GridHelper(40, 40, 0x000000, 0x000000);
  grid.material.transparent = true;
  grid.material.opacity = 0.2;
  scene.add(grid);

  const object = new Mesh(
    new BufferGeometry(),
    new MeshPhongMaterial({
      color: 0x1a5fb4,
      shininess: 60,
      flatShading: true,
    }),
  );
  object.castShadow = true;
  object.receiveShadow = true;
  scene.add(object);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.update();

  controls.enableDamping = true;
  controls.enablePan = true;
  controls.enableRotate = true;
  controls.enableZoom = true;

  function setSTLGeometry(geometry: BufferGeometry<NormalBufferAttributes>) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();

    const objectScale = 2 / geometry.boundingSphere!.radius;
    const bb = geometry.boundingBox!;
    const center = bb.getCenter(new Vector3()).multiplyScalar(objectScale);

    // update object
    object.geometry.dispose();
    object.geometry = geometry;
    object.scale.set(objectScale, objectScale, objectScale);
    object.rotation.set(Math.PI * -0.5, 0, 0);
    object.position.set(-center.x, -center.z, center.y);

    // update floor
    grid.position.set(0, ((bb.min.z - bb.max.z) / 2) * objectScale, 0);
    floor.position.set(0, ((bb.min.z - bb.max.z) / 2) * objectScale, 0);
  }

  function resize(width: number, height: number) {
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function animate() {
    controls.update();
    renderer.render(scene, camera);
  }

  return {
    renderer,
    scene,
    camera,
    object,
    grid,
    floor,
    dirLight,
    ambientLight,
    hemiLight,
    controls,
    animate,
    resize,
    setSTLGeometry,
  };
}

/**
 * Shows one STL model, filling its container.
 *
 * Adapted from hzrd149's simple-stl-viewer (MIT, see LICENSE).
 */
@customElement("stl-viewer")
export class STLViewer extends LitElement {
  private canvasRef: Ref<HTMLCanvasElement> = createRef();
  private world?: STLWorld;
  private animationFrameId = 0;
  private resizeObserver?: ResizeObserver;

  render() {
    return html`<canvas ${ref(this.canvasRef)}></canvas>`;
  }

  protected firstUpdated(): void {
    const world = createSTLWorld(this.canvasRef.value!);
    this.world = world;

    this.resizeObserver = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        world.resize(Math.floor(width), Math.floor(height));
      }
    });
    this.resizeObserver.observe(this);

    const animate = () => {
      world.animate();
      this.animationFrameId = requestAnimationFrame(animate);
    };
    animate();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    cancelAnimationFrame(this.animationFrameId);
    this.resizeObserver?.disconnect();
    this.world?.renderer.dispose();
  }

  /** Show an STL already in memory. Throws if it holds no usable geometry. */
  showBuffer(buffer: ArrayBuffer): ModelInfo {
    if (!this.world) throw new Error("The viewer is not ready.");

    let geometry: BufferGeometry<NormalBufferAttributes>;
    try {
      geometry = new STLLoader().parse(buffer);
    } catch (error) {
      console.error("STL parse failed:", error);
      throw new Error("This is not a readable STL file.");
    }
    const triangles = (geometry.getAttribute("position")?.count ?? 0) / 3;
    geometry.computeBoundingBox();
    const size = geometry.boundingBox!.getSize(new Vector3());
    if (!triangles || !(size.length() > 0) || !isFinite(size.length())) {
      throw new Error("This file has no valid geometry in it.");
    }

    this.world.setSTLGeometry(geometry);
    return { triangles, size: { x: size.x, y: size.y, z: size.z } };
  }

  /** Remove the current model. */
  clear(): void {
    if (!this.world) return;
    this.world.object.geometry.dispose();
    this.world.object.geometry = new BufferGeometry();
  }

  /** Put the camera back where it started. */
  resetView(): void {
    this.world?.controls.reset();
  }

  static styles = css`
    :host {
      display: block;
      width: 100%;
      height: 100%;
    }

    canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
  `;
}
