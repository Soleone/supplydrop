import { behaviors as shared, type Kind, type Setting } from "@soleone/interactives";
import { makeSnare } from "@/interactives/tentacle-snare";

/** By Unreal class: how it behaves here. The snare is drawn with the Target room's arm, so it stays in this app. */
export const behaviors: Record<string, Kind> = {
  ...shared,
  TentacleSnare: {
    make: (_, values) => makeSnare(values),
    unseen: ["bCheckObstacles", "bWatchPlayer"],
    verb: "Attack now",
    walk: true,
  },
};

/** Sounds, materials and what only matters in a level can't be seen in the preview. */
export const unseen = (type: string, setting: Setting) =>
  setting.type === "asset" || Boolean(behaviors[type]?.unseen.includes(setting.name));
