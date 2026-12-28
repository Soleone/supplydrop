import { Line3, Vector3 } from "three";
import type { MakeBehavior, Person } from "@/interactives/behavior";
import {
  between,
  lerp,
  type Place,
  RandomStream,
  turnAround,
  UP,
  vector,
} from "@/interactives/unreal";

const STEP = 1 / 120;
const PASSES = 12;
const REST_SPEED = 2;
const DOWN = new Vector3(0, 0, -1);

/**
 * AHangingStrand: points on a line that fall and are pulled back to their distance from each other. Without the walls and
 * floors it slides along in a level.
 */
export const hangingStrand: MakeBehavior = (_thing, values, bounds) => {
  const kind = values.Strand as string;
  const preset = <T>(name: string) => values[`Kit.${kind}.${name}`] as T;
  const tied = values.bTied as boolean;
  const loaded = !tied && Boolean(values.LoadMesh);
  const tail = tied
    ? vector(values.End as number[])
    : new Vector3(0, 0, -(values.Length as number));
  const span = tail.length();
  const long = Math.max(values.Length as number, span);
  const sag = Math.sqrt((3 * span * (long - span)) / 8);
  const count = Math.max(1, Math.round(long / preset<number>("Spacing")));
  const spacing = long / count;
  const seed = (values.Seed as number) || 17;
  const laid = (index: number) => {
    const along = index / count;
    return tail
      .clone()
      .multiplyScalar(along)
      .addScaledVector(DOWN, 4 * sag * along * (1 - along));
  };
  const points = [new Vector3()];
  for (let index = 1; index <= count; index++) {
    const way = laid(index)
      .sub(laid(index - 1))
      .normalize();
    points.push(points[index - 1].clone().addScaledVector(way, spacing));
  }
  let previous = points.map((point) => point.clone());

  const move = (keep: number, wind: Vector3) => {
    const fall = new Vector3(0, 0, -980 * STEP * STEP);
    for (let i = 1; i <= count; i++) {
      const moving = points[i].clone().sub(previous[i]).multiplyScalar(keep);
      previous[i].copy(points[i]);
      points[i]
        .add(moving)
        .add(fall)
        .addScaledVector(wind, (STEP * STEP * i) / count);
    }
    points[0].set(0, 0, 0);
    previous[0].set(0, 0, 0);
    if (tied) {
      points[count].copy(tail);
      previous[count].copy(tail);
    }
    const tip = tied ? 0 : loaded ? 1 / (values.LoadWeight as number) : 1;
    for (let pass = 0; pass < PASSES; pass++)
      for (let i = 0; i < count; i++) {
        const upper = i ? 1 : 0;
        const lower = i + 1 === count ? tip : 1;
        const gap = points[i + 1].clone().sub(points[i]);
        const distance = gap.length();
        if (upper + lower === 0 || distance < 1e-4) continue;
        gap.multiplyScalar((distance - spacing) / (distance * (upper + lower)));
        points[i].addScaledVector(gap, upper);
        points[i + 1].addScaledVector(gap, -lower);
      }
  };
  const fastest = () => Math.max(...points.map((point, i) => point.distanceTo(previous[i]))) / STEP;

  if (tied) {
    for (let step = 1; step <= 1200; step++) {
      move(0.94, new Vector3());
      if (step % 6 === 0 && fastest() < REST_SPEED) break;
    }
    previous = points.map((point) => point.clone());
  }

  const leaves: { segment: number; roll: number }[] = [];
  const chance = preset<number>("AttachmentChance");
  if (preset<string>("AttachmentMesh") && chance > 0) {
    const random = new RandomStream(seed + 91);
    for (let segment = 0; segment < count; segment++)
      if (random.fraction() < chance) leaves.push({ segment, roll: random.range(0, 360) });
  }

  const push = (person: Person) => {
    const body = new Line3(
      person.at.clone().addScaledVector(UP, person.radius),
      person.at.clone().addScaledVector(UP, person.height - person.radius),
    );
    const load = loaded ? bounds("LoadMesh") : null;
    for (let i = 1; i <= count; i++) {
      if (tied && i === count) continue;
      const last = i === count && load;
      const center = points[i].clone();
      let reach = preset<number>("Thickness");
      if (last) {
        const size = load.getSize(new Vector3()).multiplyScalar(0.5);
        reach = Math.max(size.x, size.y, size.z);
        center.addScaledVector(UP, -size.z);
      }
      const away = center.sub(body.closestPointToPoint(center, true, new Vector3()));
      const distance = away.length();
      if (distance >= person.radius + reach) continue;
      const out = distance > 1e-4 ? away.divideScalar(distance) : new Vector3(1, 0, 0);
      const by = person.radius + reach - distance;
      points[i].addScaledVector(out, by);
      previous[i].addScaledVector(out, by * (1 - preset<number>("Push")));
    }
  };

  let unstepped = 0;
  let clock = 0;
  let still = 0;
  const phase = (Math.abs(seed % 1000) * 0.031) % (2 * Math.PI);

  // Past its lowest point, so it brushes the shoulders of someone 1.8 m tall.
  const low = Math.min(...points.map(({ z }) => z));
  const halfway = tied ? tail.clone().multiplyScalar(0.5) : new Vector3();
  const across = tied ? new Vector3(-tail.y, tail.x, 0).normalize() : new Vector3(1, 0, 0);
  const side = across.lengthSq() ? across : new Vector3(1, 0, 0);
  const feet = halfway.setZ(low - 60);

  return {
    walk: [feet.clone().addScaledVector(side, -220), feet.clone().addScaledVector(side, 220)],
    parts: () => {
      const random = new RandomStream(seed);
      const scale = vector(preset<number[]>("PieceScale"));
      const taper = (i: number) =>
        lerp(1, preset<number>("TipScale"), count > 1 ? i / (count - 1) : 0);
      const middle = (i: number) =>
        points[i]
          .clone()
          .add(points[i + 1])
          .multiplyScalar(0.5);
      const hang = (i: number) => between(DOWN, points[i + 1].clone().sub(points[i]).normalize());
      const jitter = preset<number>("ScaleJitter");
      const rolls = preset<number>("RollJitter");
      const pieces: Place[] = [];
      const wavePhase = random.range(0, 2 * Math.PI);
      for (let i = 0; i < count; i++) {
        const thick =
          taper(i) * (jitter > 0 ? 1 + jitter * 0.6 * Math.sin(i * 0.85 + wavePhase) : 1);
        const roll = rolls > 0 ? random.range(-rolls, rolls) : 0;
        pieces.push({
          at: middle(i),
          turn: hang(i).multiply(turnAround(UP, preset<number>("Twist") * i + roll)),
          scale: new Vector3(scale.x * thick, scale.y * thick, scale.z),
        });
      }
      const load: Place[] = [];
      if (loaded) {
        const turn = between(UP, points[count - 1].clone().sub(points[count]).normalize());
        load.push({
          at: vector(values.LoadOffset as number[])
            .addScaledVector(UP, -bounds("LoadMesh").max.z)
            .applyQuaternion(turn)
            .add(points[count]),
          turn,
          scale: new Vector3(1, 1, 1),
        });
      }
      return {
        [`Kit.${kind}.Piece`]: pieces,
        [`Kit.${kind}.AttachmentMesh`]: leaves.map(({ segment, roll }) => ({
          at: middle(segment),
          turn: hang(segment).multiply(turnAround(UP, roll)),
          scale: vector(preset<number[]>("AttachmentScale")).multiplyScalar(taper(segment)),
        })),
        LoadMesh: load,
      };
    },
    act: (direction) => {
      for (let i = 1; i <= count; i++)
        if (!tied || i < count) previous[i].addScaledVector(direction, (-STEP * i) / count);
      still = 0;
    },
    step: (seconds, person) => {
      const sway = preset<number>("AmbientSway");
      if (!sway && !person && still > 1) return false;
      clock += seconds;
      const time = clock * preset<number>("AmbientSwaySpeed") + phase;
      const wind = new Vector3(Math.sin(time), Math.cos(time * 0.73) * 0.6, 0).multiplyScalar(sway);
      const keep = Math.pow(1 - preset<number>("Drag"), STEP);
      unstepped = Math.min(unstepped + seconds, 0.05);
      for (; unstepped >= STEP; unstepped -= STEP) {
        move(keep, wind);
        if (person) push(person);
      }
      still = fastest() < REST_SPEED ? still + seconds : 0;
      return true;
    },
  };
};
