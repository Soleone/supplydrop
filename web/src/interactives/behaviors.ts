import type { MakeBehavior } from "@/interactives/behavior";
import { hangingBridge } from "@/interactives/hanging-bridge";
import { hangingStrand } from "@/interactives/hanging-strand";
import { movingPart } from "@/interactives/moving-part";
import type { Setting } from "@/interactives/settings";
import { makeSnare } from "@/interactives/tentacle-snare";
import { surfaceSpline } from "@/interactives/surface-spline";

/** By Unreal class: how it behaves here, and which of its settings make no difference to it here. */
export const behaviors: Record<string, { make: MakeBehavior; unseen: string[] }> = {
  TentacleSnare: {
    make: (_, values) => makeSnare(values),
    unseen: ["bCheckObstacles", "bWatchPlayer"],
  },
  MovingPart: { make: movingPart, unseen: [] },
  HangingBridge: { make: hangingBridge, unseen: ["CreakVolume", "CreakGap"] },
  HangingStrand: { make: hangingStrand, unseen: ["Volume", "LoudSpeed", "SoundGap"] },
  SurfaceSpline: {
    make: surfaceSpline,
    unseen: ["SnapSearchRadius", "SurfaceOffset", "bRooted"],
  },
};

/** Sounds, materials and what only matters in a level can't be seen in the preview. */
export const unseen = (type: string, setting: Setting) =>
  setting.type === "asset" || Boolean(behaviors[type]?.unseen.includes(setting.name));
