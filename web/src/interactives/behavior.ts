import type { Box3, SkinnedMesh, Vector3 } from "three";
import type { Interactive, Values } from "@/interactives/settings";
import type { Place } from "@/interactives/unreal";

/** Someone standing in the scene, as the capsule of an Unreal character: at is between its feet. */
export type Person = { at: Vector3; velocity: Vector3; radius: number; height: number };

/** A box that solid things bump into, such as a deck's section. */
type Solid = { place: Place; half: Vector3 };

/** An interactive at work in the preview: the plugin's C++ class of the same type, written again for the browser. */
export type Behavior = {
  /** A continuous skin, driven by the behavior's joints. */
  arm?: SkinnedMesh;
  phase?: () => string;
  /** Where each mesh is now, by the setting or slot that chooses the mesh. */
  parts: () => Record<string, Place[]>;
  /** Moves on and says whether anything still moves. person is null when nobody is there. */
  step: (seconds: number, person: Person | null) => boolean;
  /** What a click does, such as open the door. */
  act: (direction: Vector3) => void;
  /** What to start from when a setting changes, so an open door stays open. */
  resume?: () => Values;
  /** Where someone walks to and fro, between feet positions, for what reacts to a person. */
  walk?: [Vector3, Vector3];
  /** Puts someone's feet on it, for what one can stand on. */
  stand?: (at: Vector3) => Vector3;
  /** Simple boxes to stand on or bump into, for what has no mesh of its own that fits. */
  solids?: () => Solid[];
  /** Where a ball starts to fall, for what isn't best hit from above its middle. */
  over?: () => Vector3;
  /** How high the ground is in cm, for what lets things fall through. Else it is right below. */
  ground?: number;
  /** Cloth that is made here rather than of a mesh: its corners in cm, the triangles between them, and its color. */
  cloth?: () => { corners: Vector3[]; triangles: number[]; color: number[] };
};

export type MakeBehavior = (
  thing: Interactive,
  values: Values,
  /** The bounds of the mesh in a slot, in cm. */
  bounds: (slot: string) => Box3,
) => Behavior;
