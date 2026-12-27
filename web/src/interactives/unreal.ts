import { Box3, Matrix4, Quaternion, Vector3 } from "three";

// Unreal's math on three.js types, in Unreal's axes (X forward, Y right, Z up) and cm, so what is ported here reads like
// the C++ it comes from. toViewer turns the result into the viewer's axes and meters.

/** Where one mesh is, and how it is turned and scaled. */
export type Place = { at: Vector3; turn: Quaternion; scale: Vector3 };

export const UP = new Vector3(0, 0, 1);
export const vector = ([x, y, z]: readonly number[]) => new Vector3(x, y, z);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
export const radians = (degrees: number) => (degrees * Math.PI) / 180;
export const turnAround = (axis: Vector3, degrees: number) =>
  new Quaternion().setFromAxisAngle(axis, radians(degrees));

export function smoothStep(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
export const easeOut = (alpha: number, power: number) => 1 - Math.pow(1 - alpha, power);

/** Roll, pitch and yaw in degrees, as FRotator::Quaternion. */
export function rotator([roll, pitch, yaw]: readonly number[]) {
  const [r, p, y] = [roll, pitch, yaw].map((angle) => radians(angle) / 2);
  const [sr, cr, sp, cp, sy, cy] = [r, p, y].flatMap((half) => [Math.sin(half), Math.cos(half)]);
  return new Quaternion(
    cr * sp * sy - sr * cp * cy,
    -cr * sp * cy - sr * cp * sy,
    cr * cp * sy - sr * sp * cy,
    cr * cp * cy + sr * sp * sy,
  );
}

/** The shortest turn from one direction to another, as FQuat::FindBetweenNormals. */
export function between(a: Vector3, b: Vector3) {
  const w = 1 + a.dot(b);
  if (w >= 1e-6) {
    const axis = a.clone().cross(b);
    return new Quaternion(axis.x, axis.y, axis.z, w).normalize();
  }
  const [x, y, z] = [a.x, a.y, a.z].map(Math.abs);
  const basis = x > y && x > z ? new Vector3(0, 1, 0) : new Vector3(-1, 0, 0);
  const axis = a.clone().cross(basis);
  return new Quaternion(axis.x, axis.y, axis.z, 0).normalize();
}

/** A turn with its X along forward and its Y as close to right as that allows, as FRotationMatrix::MakeFromXY. */
export function facing(forward: Vector3, right: Vector3) {
  const x = forward.clone().normalize();
  const z = x.clone().cross(right.clone().normalize()).normalize();
  const y = z.clone().cross(x);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
}

/** The same numbers in the same order as Unreal's FRandomStream, so a seed gives the same vine in both. */
export class RandomStream {
  private seed: number;
  private bits = new DataView(new ArrayBuffer(4));
  constructor(seed: number) {
    this.seed = seed | 0;
  }
  fraction() {
    this.seed = (Math.imul(this.seed, 196314165) + 907633515) | 0;
    this.bits.setUint32(0, (0x3f800000 | (this.seed >>> 9)) >>> 0);
    return this.bits.getFloat32(0) - 1;
  }
  range(low: number, high: number) {
    return low + (high - low) * this.fraction();
  }
}

/** Fills a box of size around center with a mesh of these bounds, as FitMesh in the plugin. */
export function fit(bounds: Box3, center: Vector3, size: Vector3, turn = new Quaternion()): Place {
  const scale = size.clone().divide(bounds.getSize(new Vector3()).max(new Vector3(0.1, 0.1, 0.1)));
  const middle = bounds.getCenter(new Vector3()).multiply(scale).applyQuaternion(turn);
  return { at: center.clone().sub(middle), turn, scale };
}

/** Stretches a mesh that stands along Z from a to b, as FitLine in the plugin. */
export function fitLine(bounds: Box3, a: Vector3, b: Vector3, thick: number) {
  const along = b.clone().sub(a);
  return fit(
    bounds,
    a.clone().add(b).multiplyScalar(0.5),
    new Vector3(thick, thick, along.length() + 2),
    between(UP, along.normalize()),
  );
}

/** Links of a chain hooked into each other from a to b, as AddLinks in the plugin. */
export function links(bounds: Box3, a: Vector3, b: Vector3, thick: number): Place[] {
  const size = bounds.getSize(new Vector3());
  size.multiplyScalar(thick / Math.max(size.x, size.y, 0.1));
  const step = Math.max(size.z * 0.7, 1);
  const axis = b.clone().sub(a).normalize();
  const along = between(UP, axis);
  return Array.from({ length: Math.ceil(a.distanceTo(b) / step) }, (_, i) =>
    fit(
      bounds,
      a.clone().addScaledVector(axis, step * (i + 0.5)),
      size,
      along.clone().multiply(turnAround(UP, i % 2 ? 90 : 0)),
    ),
  );
}

/** Goes from one number toward another by at most step, as FInterpConstantTo. */
export const toward = (from: number, to: number, step: number) =>
  from + clamp(to - from, -step, step);

/** Lays down along Y what stands along Z. */
export const lying = () => between(UP, new Vector3(0, 1, 0));

/** What a slot without a mesh is measured as: Unreal's cube of 1 m. */
export const CUBE = new Box3(new Vector3(-50, -50, -50), new Vector3(50, 50, 50));

/** The matrix that puts a glTF model in the viewer where Unreal has the mesh. */
export const toViewer = ({ at, turn, scale }: Place, into = new Matrix4()) =>
  into.compose(
    new Vector3(at.x, at.z, at.y).multiplyScalar(0.01),
    new Quaternion(-turn.x, -turn.z, -turn.y, turn.w),
    new Vector3(scale.x, scale.z, scale.y),
  );

/** A point in the viewer, in Unreal's axes and cm; pointToViewer is the way back. */
export const fromViewer = ({ x, y, z }: Vector3) => new Vector3(x, z, y).multiplyScalar(100);
export const pointToViewer = ({ x, y, z }: Vector3) => new Vector3(x, z, y).multiplyScalar(0.01);

/** The bounds in Unreal's axes and cm of what the viewer drew. */
export const boundsFromViewer = (box: Box3) => new Box3(fromViewer(box.min), fromViewer(box.max));
