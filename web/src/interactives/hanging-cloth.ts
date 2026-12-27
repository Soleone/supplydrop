import { Vector3 } from "three";
import type { MakeBehavior } from "@/interactives/behavior";
import { clamp, fit, lying, RandomStream } from "@/interactives/unreal";

const COLUMNS = 8;
const ROWS = 12;

/** AHangingCloth, with what the plugin's cloth material does to it in the wind. A click tears or mends it. */
export const hangingCloth: MakeBehavior = (_thing, values, bounds) => {
  const preset = <T>(name: string) => values[`Kit.${values.Cloth as string}.${name}`] as T;
  const width = preset<number>("Width") * (values.WidthScale as number);
  const scale = values.HeightScale as number;
  const full = preset<number>("Height") * scale;
  const draft = values.DraftStrength as number;
  const wind = preset<number>("WindStrength") + draft;
  const color = (values.bOverrideTint ? values.TintOverride : preset("Tint")) as number[];
  let torn = false;
  let time = 0;

  return {
    parts: () => ({
      RodMesh: preset<boolean>("bShowRod")
        ? [fit(bounds("RodMesh"), new Vector3(0, 0, 2), new Vector3(5, 5, width + 18), lying())]
        : [],
    }),
    cloth: () => {
      const height = torn ? clamp(full * 0.14, 14, 34) : full;
      const notch = torn ? 0 : preset<number>("SwallowtailDepth") * scale;
      const tatter = torn ? height * 0.55 : preset<number>("TatterAmount") * scale;
      const random = new RandomStream(values.Seed as number);
      const hems = Array.from({ length: COLUMNS + 1 }, (_, column) => {
        const middle = 1 - Math.abs((column / COLUMNS) * 2 - 1);
        return Math.max(10, height - notch * middle - (tatter > 0 ? random.range(0, tatter) : 0));
      });
      const corners: Vector3[] = [];
      const triangles: number[] = [];
      for (let row = 0; row <= ROWS; row++)
        for (let column = 0; column <= COLUMNS; column++) {
          const [u, v] = [column / COLUMNS, row / ROWS];
          const pleat = Math.sin(u * Math.PI * 4) * 2 * v;
          const sway = (Math.sin((2 * Math.PI * time) / 2.4) * wind + draft) * 10 * v;
          corners.push(new Vector3(pleat + sway, (u - 0.5) * width, -v * hems[column]));
          if (row === ROWS || column === COLUMNS) continue;
          const at = row * (COLUMNS + 1) + column;
          const below = at + COLUMNS + 1;
          triangles.push(at, below, at + 1, at + 1, below, below + 1);
        }
      return { corners, triangles, color };
    },
    act: () => {
      torn = !torn;
    },
    step: (seconds) => {
      time += seconds;
      return wind > 0;
    },
  };
};
