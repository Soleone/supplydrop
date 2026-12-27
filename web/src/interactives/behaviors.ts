import type { MakeBehavior } from "@/interactives/behavior";
import { counterweightGate } from "@/interactives/counterweight-gate";
import { crumbleFloor } from "@/interactives/crumble-floor";
import { elevator } from "@/interactives/elevator";
import { hangingBridge } from "@/interactives/hanging-bridge";
import { hangingCloth } from "@/interactives/hanging-cloth";
import { hangingStrand } from "@/interactives/hanging-strand";
import { movingPart } from "@/interactives/moving-part";
import type { Setting } from "@/interactives/settings";
import { makeSnare } from "@/interactives/tentacle-snare";
import { surfaceSpline } from "@/interactives/surface-spline";

type Kind = {
  make: MakeBehavior;
  /** Which of its settings make no difference to it here. */
  unseen: string[];
  /** What a click on it does. */
  verb?: string;
  /** Someone can walk through it, or balls can fall on it. */
  walk?: boolean;
  balls?: boolean;
};

/** By Unreal class: how it behaves here. */
export const behaviors: Record<string, Kind> = {
  TentacleSnare: {
    make: (_, values) => makeSnare(values),
    unseen: ["bCheckObstacles", "bWatchPlayer"],
    verb: "Attack now",
    walk: true,
  },
  MovingPart: { make: movingPart, unseen: [], verb: "Open or close", balls: true },
  HangingBridge: {
    make: hangingBridge,
    unseen: ["CreakVolume", "CreakGap"],
    verb: "Shake",
    walk: true,
    balls: true,
  },
  HangingStrand: {
    make: hangingStrand,
    unseen: ["Volume", "LoudSpeed", "SoundGap"],
    verb: "Push",
    walk: true,
  },
  SurfaceSpline: {
    make: surfaceSpline,
    unseen: ["SnapSearchRadius", "SurfaceOffset", "bRooted"],
  },
  Elevator: {
    make: elevator,
    unseen: ["PlateDelay", "bRestores", "bLockedFromBottom", "bLockedFromTop"],
    verb: "Ride",
    balls: true,
  },
  CounterweightGate: {
    make: counterweightGate,
    unseen: ["bOneShot", "bRestores"],
    verb: "Open or close",
    balls: true,
  },
  CrumbleFloor: { make: crumbleFloor, unseen: [], verb: "Step on it", balls: true },
  HangingCloth: { make: hangingCloth, unseen: ["bTearable"], verb: "Tear or mend" },
};

/** Sounds, materials and what only matters in a level can't be seen in the preview. */
export const unseen = (type: string, setting: Setting) =>
  setting.type === "asset" || Boolean(behaviors[type]?.unseen.includes(setting.name));
