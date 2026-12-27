import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { mounts, posts, type Trial } from "./pursuit";
import { makeRig } from "./pursuit-rig";

function dispose(group: T.Object3D) {
  group.traverse((object) => {
    if (object instanceof T.Mesh) {
      object.geometry.dispose();
      object.material.dispose();
      if (object instanceof T.SkinnedMesh) object.skeleton.dispose();
    }
  });
  group.removeFromParent();
}

function chamber(trial: Trial) {
  const chase = trial.mode === "Chase";
  const group = new T.Group();
  const steel = new T.MeshStandardMaterial({ color: 0x304558, roughness: 0.56, metalness: 0.5 });
  const floor = new T.MeshStandardMaterial({ color: 0x182735, roughness: 0.92, metalness: 0.25 });
  const dark = new T.MeshStandardMaterial({ color: 0x0c1722, roughness: 0.41 });
  const light = new T.MeshBasicMaterial({ color: 0x97dcea });
  const amber = new T.MeshBasicMaterial({ color: 0xff8438 });
  function part(geo: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number) {
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }
  function hoop(r: number, y: number, x: number, mat: T.Material, z = 0) {
    const ring = part(new T.TorusGeometry(r, 0.018, 6, 64), mat, x, y, z);
    ring.rotation.x = Math.PI / 2;
  }
  const w = chase ? 8 : 5,
    d = chase ? 5 : 4;
  part(new T.BoxGeometry(90, 0.1, 90), new T.MeshBasicMaterial({ color: 0x09141f }), 0, -0.175, 0);
  part(new T.BoxGeometry(2 * w, 0.2, 2 * d), floor, 0, -0.1, 0);
  for (let x = -w; x <= w; x++) part(new T.BoxGeometry(0.024, 0.012, d * 2), dark, x, 0, 0);
  for (let z = -d; z <= d; z++) part(new T.BoxGeometry(w * 2, 0.012, 0.024), dark, 0, 0, z);
  for (const sign of [-1, 1]) {
    for (let i = -w; i < w; i++) {
      part(new T.BoxGeometry(0.97, 0.16, 0.23), steel, i + 0.5, 0.035, d * sign);
      if (i % 2 === 0) part(new T.BoxGeometry(0.68, 0.018, 0.045), light, i + 0.5, 0.12, d * sign);
    }
    part(new T.BoxGeometry(0.18, 0.16, d * 2), steel, sign * w, 0.035, 0);
  }
  if (chase)
    for (const x of posts) {
      for (const y of [0.15, 2.96]) {
        part(new T.CylinderGeometry(0.68, 0.68, 0.28, 12), steel, x, y, 0);
        hoop(0.686, y, x, light);
      }
      part(new T.CylinderGeometry(0.54, 0.54, 2.8, 12), dark, x, 1.52, 0).castShadow = true;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        part(
          new T.BoxGeometry(0.19, 2.4, 0.08),
          steel,
          x + 0.54 * Math.sin(a),
          1.55,
          0.54 * Math.cos(a),
        ).rotation.y = a;
      }
      part(new T.CylinderGeometry(0.45, 0.45, 0.03, 24), dark, x, 3.11, 0);
      hoop(0.35, 3.13, x, light);
    }
  const sockets =
    trial.mode !== "Ambush"
      ? [new T.Vector3(chase ? -6 : -3.4, 0, 0)]
      : trial.arms === "All"
        ? Object.values(mounts)
        : [mounts[trial.arms]];
  for (const { x, z } of sockets) {
    part(new T.CylinderGeometry(0.56, 0.72, 0.25, 16), steel, x, 0.1, z);
    part(new T.CylinderGeometry(0.43, 0.43, 0.02, 32), dark, x, 0.23, z);
    hoop(0.48, 0.235, x, amber, z);
    hoop(0.88, 0.011, x, amber, z);
    const glow = new T.PointLight(0xff5418, 2.6, 2);
    glow.position.set(x, 0.55, z);
    group.add(glow);
  }
  return group;
}

export function room(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene();
  scene.background = new T.Color(0x0a131d);
  scene.fog = new T.FogExp2(0x091525, 0.012);
  const camera = new T.PerspectiveCamera(36, 1, 0.05, 100);
  const controls = new OrbitControls(camera, canvas);
  controls.mouseButtons = { LEFT: null, MIDDLE: T.MOUSE.DOLLY, RIGHT: T.MOUSE.ROTATE };
  controls.touches = { ONE: null, TWO: T.TOUCH.DOLLY_ROTATE };
  controls.enablePan = false;
  controls.minDistance = 3;
  controls.maxDistance = 36;
  controls.maxPolarAngle = Math.PI * 0.47;
  const sun = new T.DirectionalLight(0xffe5cb, 3.3);
  sun.position.set(4, 9, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 8, bottom: -8 });
  sun.shadow.normalBias = 0.018;
  const rim = new T.DirectionalLight(0x82ccff, 2.6);
  rim.position.set(-3, 3, -6);
  const glow = new T.PointLight(0x21ffef, 4.6, 3.5);
  const marker = new T.Mesh(
    new T.RingGeometry(0.97, 1, 64),
    new T.MeshBasicMaterial({ color: 0x6cfff6 }),
  );
  marker.rotation.x = -Math.PI / 2;
  scene.add(sun, rim, glow, marker, new T.HemisphereLight(0xcde7ff, 0xbf7c90, 0.95));
  let rig: ReturnType<typeof makeRig>, stage: T.Group, previous: Trial | undefined;
  const render = () => renderer.render(scene, camera);
  function resetView() {
    const chase = previous?.mode === "Chase";
    controls.target.set(0, chase ? 0.9 : 1.45, 0);
    camera.position.set(chase ? 0 : 0.8, chase ? 13 : 5.85, chase ? 14 : 9.7);
    if (previous?.mode === "Strike" || previous?.mode === "Track") {
      controls.target.set(-0.45, 1.7, 0);
      camera.position.set(-3.5, 5.7, 7.25);
    }
    if (previous?.mode === "Ambush") {
      controls.target.set(0, 1.85, 0);
      camera.position.set(0, 6.65, 9.85);
      if (previous.arms === "Grab") {
        controls.target.set(-0.9, 1.42, -0.5);
        camera.position.set(2.7, 5.1, 5.9);
      } else if (previous.arms === "Spike") {
        controls.target.set(-0.82, 1.3, 0.75);
        camera.position.set(0, 4.45, 8.45);
      } else if (previous.arms === "Axe") {
        controls.target.set(1.45, 2.15, 0.45);
        camera.position.set(0.45, 4.3, 9);
      }
    }
    camera.position
      .sub(controls.target)
      .multiplyScalar(Math.max(1, 1.49 / camera.aspect))
      .add(controls.target);
    controls.update();
    render();
  }
  const resize = new ResizeObserver(() => {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
    resetView();
  });
  resize.observe(canvas);
  controls.addEventListener("change", render);
  return {
    resetView,
    point(clientX: number, clientY: number, vertical: boolean) {
      const rect = canvas.getBoundingClientRect();
      const cursor = new T.Vector2(
        (2 * (clientX - rect.left)) / rect.width - 1,
        1 - (2 * (clientY - rect.top)) / rect.height,
      );
      const ray = new T.Raycaster();
      ray.setFromCamera(cursor, camera);
      const normal = vertical
        ? camera.position.clone().sub(rig.target.position).setY(0).normalize()
        : new T.Vector3(0, 1, 0);
      return ray.ray.intersectPlane(
        new T.Plane().setFromNormalAndCoplanarPoint(normal, rig.target.position),
        new T.Vector3(),
      );
    },
    draw(trial: Trial, path: T.Vector3[], frame: number) {
      const changed = previous?.mode !== trial.mode || previous?.arms !== trial.arms;
      if (changed) {
        if (stage) dispose(stage);
        stage = chamber(trial);
        scene.add(stage);
      }
      if (
        !previous ||
        previous.shape !== trial.shape ||
        previous.radius !== trial.radius ||
        previous.turns !== trial.turns ||
        changed
      ) {
        if (rig) dispose(rig.group);
        rig = makeRig(trial);
        scene.add(rig.group);
        previous = trial;
      }
      const length = rig.pose(path, frame, trial);
      glow.position.copy(path[frame]);
      marker.position.set(path[frame].x, 0.015, path[frame].z);
      marker.scale.setScalar(trial.radius + 0.15);
      if (changed) resetView();
      else render();
      return length;
    },
    dispose() {
      resize.disconnect();
      controls.dispose();
      sun.shadow.dispose();
      dispose(scene);
      renderer.dispose();
    },
  };
}
