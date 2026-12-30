import { OrbitControls } from "@react-three/drei";
import { Canvas, type ThreeEvent, useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import { Box3, type Group, LoadingManager, PropertyBinding, Vector3 } from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { creaturePreviews } from "@/BuildPreview";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { FilterSelect } from "@/FilterSelect";
import { Segments } from "@/Segments";
import { anatomy, type Part } from "./anatomy";
import { fitClip, inView } from "./fit-clip";
import { Fit, Studio } from "./ModelView";
import { release } from "./TakeView";
import {
  attach,
  type Growth,
  type Placed,
  performanceFor,
  recordHybrid,
  setSkinRoots,
  replacePart,
} from "./tendril";
import { ViewerErrorBoundary } from "./ViewerErrorBoundary";

const examples = Object.keys(creaturePreviews).map((path) => {
  const value = path.split("/").pop()!.slice(0, -4);
  return { value, label: value[0].toUpperCase() + value.slice(1) };
});

export default function TendrilStudio({ model, motion }: { model?: string; motion?: string }) {
  const [choice, setChoice] = useState("horse");
  const [file, setFile] = useState<File>();
  const input = useRef<HTMLInputElement>(null);
  const source =
    model ??
    (choice === "file" && file ? file : creaturePreviews[`./creature-previews/${choice}.glb`]);
  const [loaded, setLoaded] = useState<{ source: string | File; host?: GLTF; error?: string }>();
  useEffect(() => {
    let closed = false;
    let host: GLTF | undefined;
    const manager = new LoadingManager();
    const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
    async function load() {
      if (typeof source === "string") {
        const body = await loader.loadAsync(source);
        if (motion && !closed) {
          try {
            const file = await loader.loadAsync(motion);
            body.animations = file.animations.map((clip) => {
              const fitted = inView(fitClip(clip, file, body));
              // The source mannequin can have extra corrective joints.
              fitted.tracks = fitted.tracks.filter((track) =>
                PropertyBinding.findNode(
                  body.scene,
                  PropertyBinding.parseTrackName(track.name).nodeName,
                ),
              );
              return fitted;
            });
            release(file.scene);
          } catch (problem) {
            release(body.scene);
            throw problem;
          }
        }
        return body;
      }
      manager.setURLModifier((url) => {
        if (/^(blob:|data:)/.test(url)) return url;
        throw new Error("Choose a GLB with all textures and buffers embedded.");
      });
      return loader.parseAsync(await source.arrayBuffer(), "");
    }
    void load().then(
      (result) => {
        if (closed) return release(result.scene);
        host = result;
        setLoaded({ source, host });
      },
      (error: Error) => {
        if (!closed) setLoaded({ source, error: error.message });
      },
    );
    return () => {
      closed = true;
      if (host) release(host.scene);
    };
  }, [source, motion]);
  return (
    <>
      {!model && (
        <div className="flex flex-wrap items-center gap-2">
          <FilterSelect
            label="Host"
            items={file ? [...examples, { value: "file", label: file.name }] : examples}
            value={choice}
            onChange={setChoice}
          />
          <input
            hidden
            type="file"
            accept=".glb"
            ref={input}
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              if (chosen) {
                setFile(chosen);
                setChoice("file");
              }
              event.target.value = "";
            }}
          />
          <Button variant="outline" onClick={() => input.current?.click()}>
            Open GLB
          </Button>
          <span className="text-xs text-muted-foreground">Changing bodies clears the arms.</span>
        </div>
      )}
      {loaded?.source !== source ? (
        <p>Loading body…</p>
      ) : loaded.host ? (
        <ViewerErrorBoundary resetKey={loaded.host.scene.uuid} label="Could not preview this body">
          <Editor key={loaded.host.scene.uuid} host={loaded.host} />
        </ViewerErrorBoundary>
      ) : (
        <p role="alert">{loaded.error}</p>
      )}
    </>
  );
}

const initial: Growth = {
  motion: "Curl",
  contact: 55,
  distance: 48,
  height: 0,
  length: 48,
  width: 58,
  twist: 0,
  roughness: 0.29,
  metalness: 0.22,
};
const limit = 8;

function Editor({ host: { scene, animations } }: { host: GLTF }) {
  const size = useMemo(() => {
    scene.updateMatrixWorld(true);
    const extent = new Box3().setFromObject(scene, true).getSize(new Vector3());
    return Math.max(extent.x, extent.y, extent.z);
  }, [scene]);
  const parts = useMemo(() => anatomy(scene), [scene]);
  const [index, setIndex] = useState(0);
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [selected, setSelected] = useState(0);
  const current = placed.find((p) => p.tendril.id === selected);
  const pin = useRef<HTMLSpanElement>(null);
  const attacking = current?.growth.motion === "Hit" || current?.growth.motion === "Grab";
  const goals = placed.flatMap(({ tendril, growth }) => {
    const goal = tendril.target(size, growth);
    return goal ? [{ ...goal, id: tendril.id }] : [];
  });
  const aiming = goals.some((goal) => goal.id === selected);
  const clock = useRef(0);
  const [held, setHeld] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const group = useRef<Group>(null);
  const nextId = useRef(1);
  const take = useMemo(() => performanceFor(scene, animations[index]), [scene, animations, index]);
  useEffect(() => take.stop, [take]);
  function add(event: ThreeEvent<MouseEvent>) {
    event.stopPropagation();
    if (event.delta > 4 || event.button !== 0 || placed.length >= limit || saving) return;
    if (event.face?.materialIndex && placed.some((p) => p.tendril.part?.cut?.mesh === event.object))
      return;
    const tendril = attach(event, nextId.current++);
    if (!tendril) return;
    setPlaced([...placed, { tendril, growth: current?.growth ?? initial }]);
    setSelected(tendril.id);
  }
  function replace(part: Part) {
    const present = placed.find((p) => p.tendril.part === part);
    if (present) return setSelected(present.tendril.id);
    const attached = placed.findIndex((p) => p.tendril.anchoredOn?.(part));
    if (attached >= 0) {
      setSelected(placed[attached].tendril.id);
      setError(
        `Arm ${attached + 1} is attached here. Remove it before replacing the ${part.label.toLowerCase()}.`,
      );
      return;
    }
    setError("");
    const tendril = replacePart(part, nextId.current++);
    const tongue = part.label === "Tongue";
    const growth: Growth = tongue
      ? { ...initial, motion: "Burst", length: 62, width: 26 }
      : {
          ...initial,
          width: 80,
          roughness: part.cut?.roughness ?? initial.roughness,
          metalness: part.cut?.metalness ?? initial.metalness,
        };
    setPlaced([...placed, { tendril, growth }]);
    setSelected(tendril.id);
    if (tongue && held !== null) setHeld(0.45);
  }
  function edit(change: Partial<Growth>) {
    setPlaced(
      placed.map((p) => (p === current ? { ...p, growth: { ...p.growth, ...change } } : p)),
    );
  }
  function remove() {
    setError("");
    const other = placed.filter((p) => p !== current);
    setPlaced(other);
    setSelected(other.at(-1)?.tendril.id ?? 0);
  }
  async function download() {
    setSaving(true);
    setError("");
    try {
      const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
      if (!group.current) return;
      const clip = recordHybrid(scene, take, size, placed);
      group.current.updateMatrixWorld(true);
      const exporter = new GLTFExporter();
      exporter.register((writer) => ({
        afterParse: () =>
          setSkinRoots(
            (writer as typeof writer & { json: Parameters<typeof setSkinRoots>[0] }).json,
          ),
      }));
      const data = await exporter.parseAsync(group.current, {
        binary: true,
        animations: [clip],
      });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([data as ArrayBuffer], { type: "model/gltf-binary" }),
      );
      link.download = `Hybrid-${clip.name}.glb`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setSaving(false);
    }
  }
  if (!size) return <p role="alert">This file has no visible mesh.</p>;
  return (
    <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="relative aspect-video overflow-hidden rounded-lg bg-muted md:aspect-[3/2]">
          <Canvas camera={{ fov: 35 }} resize={{ offsetSize: true }}>
            <OrbitControls makeDefault enableDamping={false} />
            <Fit refit={scene.uuid + goals.length}>
              <group ref={group}>
                <primitive object={scene} onClick={add} />
                {placed
                  .filter((p) => !p.tendril.part?.cut)
                  .map(({ tendril }) => (
                    <Arm key={tendril.id} tendril={tendril} />
                  ))}
              </group>
              {goals.map(({ center, radius, id }) => (
                <mesh key={id} position={center}>
                  <sphereGeometry args={[radius, 32, 20]} />
                  <meshStandardMaterial
                    color={id === selected ? "goldenrod" : "lightsteelblue"}
                    roughness={0.3}
                    transparent
                    opacity={0.74}
                  />
                </mesh>
              ))}
            </Fit>
            <Play
              advance={(dt) => {
                if (saving) return;
                clock.current = held ?? (clock.current + dt / take.duration) % 1;
                take.pose(clock.current * take.duration, size, placed);
              }}
            />
            {held !== null && current && <Pin placed={current} marker={pin} />}
            <Studio />
          </Canvas>
          {held !== null && current && (
            <span
              ref={pin}
              className="pointer-events-none absolute left-0 top-0 grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-primary text-xs font-medium text-primary-foreground"
            >
              {placed.indexOf(current) + 1}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => setHeld(held === null ? clock.current : null)}
          >
            {held === null ? "Pause" : "Play"}
          </Button>
          {animations.length > 0 && (
            <FilterSelect
              label="Body animation"
              value={String(index)}
              onChange={(value) => {
                if (!saving) setIndex(Number(value));
              }}
              items={animations.map((clip, i) => ({
                value: String(i),
                label: clip.name || "Clip " + (i + 1),
              }))}
            />
          )}
          {held !== null && attacking ? (
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => edit({ contact: held * 100 })}
            >
              Set contact here
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">Drag to orbit · Scroll to zoom</span>
          )}
        </div>
        {held !== null && (
          <div className="flex items-center gap-3 text-xs tabular-nums">
            <Slider
              aria-label="Time"
              min={0}
              max={1}
              step={0.001}
              largeStep={0.1}
              value={[held]}
              onValueChange={(v) => setHeld([v].flat()[0])}
            />
            <span className="shrink-0">
              {(held * take.duration).toFixed(2)} / {take.duration.toFixed(2)} s
            </span>
          </div>
        )}
      </div>
      <fieldset disabled={saving} className="flex min-w-0 flex-col gap-4">
        {parts.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="font-medium">Replace a body part</h3>
            <div className="flex flex-wrap gap-1.5">
              {parts.map((part) => {
                const used = placed.find((p) => p.tendril.part === part);
                return (
                  <Button
                    key={part.bone.uuid}
                    size="sm"
                    variant={used ? "secondary" : "outline"}
                    disabled={!used && placed.length === limit}
                    onClick={() => replace(part)}
                  >
                    {part.label}
                    {used && " · " + (placed.indexOf(used) + 1)}
                  </Button>
                );
              })}
            </div>
          </div>
        )}
        <p className="text-muted-foreground">
          {placed.length === limit
            ? "All eight arms placed. Remove one to add another."
            : "Click the skin for extra arms. Pause to place and scrub."}
        </p>
        {!!placed.length && (
          <div className="flex flex-wrap gap-1">
            {placed.map(({ tendril }, i) => (
              <Button
                key={tendril.id}
                size="icon-sm"
                aria-label={`Arm ${i + 1}`}
                aria-pressed={selected === tendril.id}
                variant={selected === tendril.id ? "default" : "outline"}
                onClick={() => setSelected(tendril.id)}
              >
                {i + 1}
              </Button>
            ))}
          </div>
        )}
        {current && (
          <>
            {current.tendril.part && current.tendril.part.label !== "Tongue" && (
              <p className="text-xs text-muted-foreground">
                {current.tendril.part.cut
                  ? "Fused into the body mesh."
                  : "Separate attachment. No single usable border found."}
              </p>
            )}
            <Segments
              label={current.tendril.part?.label ?? "Arm motion"}
              value={current.growth.motion}
              items={[
                { value: "Curl", label: "Curl" },
                { value: "Burst", label: "Burst" },
                { value: "Curious", label: "Curious" },
                { value: "Hit", label: "Hit" },
                { value: "Grab", label: "Grab" },
              ]}
              onChange={(motion) => edit({ motion })}
            />
            {aiming && (
              <p className="text-xs text-muted-foreground">
                {current.growth.motion === "Grab"
                  ? "Inspect, coil around the gold target, then release."
                  : current.growth.motion === "Hit"
                    ? "Inspect, draw back and strike the gold target."
                    : "Inspect the gold target."}{" "}
                Targets stay out of the GLB.
              </p>
            )}
            {(
              [
                ["contact", "Contact", 0, 100],
                ["length", "Length", 10, 125],
                ["distance", "Distance", 25, 125],
                ["height", "Target height", -70, 70],
                ["width", "Thickness", 12, 100],
                ["twist", "Turn", -180, 180],
              ] as const
            )
              .filter(([key]) => {
                if (key === "contact") return attacking;
                if (key === "length") return !aiming;
                return (key !== "height" && key !== "distance") || aiming;
              })
              .map(([key, label, min, max]) => (
                <div className="flex flex-col gap-2" key={key}>
                  <div className="flex justify-between">
                    <span>{label}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {key === "contact"
                        ? ((take.duration * current.growth.contact) / 100).toFixed(2) + " s"
                        : current.growth[key] + (key === "twist" ? "°" : "%")}
                    </span>
                  </div>
                  <Slider
                    aria-label={label}
                    min={min}
                    max={max}
                    step={key === "contact" ? 0.1 : 1}
                    value={[current.growth[key]]}
                    onValueChange={(v) => edit({ [key]: [v].flat()[0] })}
                  />
                </div>
              ))}
            <details>
              <summary className="cursor-pointer font-medium">Material</summary>
              <div className="mt-3 grid gap-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2">
                    <input
                      type="color"
                      className="size-7 cursor-pointer"
                      value={
                        current.growth.tint ??
                        "#" + (current.tendril.part?.cut?.tint.getHexString() ?? "c42644")
                      }
                      onChange={(event) => edit({ tint: event.target.value })}
                    />
                    Tint
                  </label>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const host = current.tendril.part?.cut;
                      edit({
                        tint: undefined,
                        roughness: host?.roughness ?? initial.roughness,
                        metalness: host?.metalness ?? initial.metalness,
                      });
                    }}
                  >
                    {current.tendril.part?.cut ? "Match body" : "Reset"}
                  </Button>
                </div>
                {(["roughness", "metalness"] as const).map((key) => (
                  <div key={key} className="grid gap-2">
                    <div className="flex justify-between capitalize">
                      <span>{key}</span>
                      <span className="tabular-nums">{Math.round(current.growth[key] * 100)}%</span>
                    </div>
                    <Slider
                      aria-label={key}
                      min={0}
                      max={100}
                      value={[current.growth[key] * 100]}
                      onValueChange={(v) => edit({ [key]: [v].flat()[0] / 100 })}
                    />
                  </div>
                ))}
              </div>
            </details>
            <Button variant="outline" onClick={remove}>
              {current.tendril.part
                ? "Restore " + current.tendril.part.label.toLowerCase()
                : "Remove arm"}
            </Button>
          </>
        )}
        <Button disabled={!placed.length || saving} onClick={() => void download()}>
          {saving ? "Baking…" : "Download GLB"}
        </Button>
        <p className="text-xs text-muted-foreground">
          Saves the body and arms together with the current animation. Closing discards your edits.
        </p>
        {error && (
          <p role="alert" className="wrap-anywhere text-destructive">
            {error}
          </p>
        )}
      </fieldset>
    </div>
  );
}

function Arm({ tendril }: Pick<Placed, "tendril">) {
  useEffect(() => () => release(tendril.socket), [tendril]);
  return <primitive object={tendril.socket} />;
}

// Keep the label in the editor's own DOM tree so changing a paused body
// tears down the canvas and label together.
function Pin({
  placed,
  marker,
}: {
  placed: Placed;
  marker: React.RefObject<HTMLSpanElement | null>;
}) {
  const point = useMemo(() => new Vector3(), []);
  useFrame(({ camera, size }) => {
    if (!marker.current) return;
    placed.tendril.socket.getWorldPosition(point).project(camera);
    marker.current.toggleAttribute("hidden", Math.abs(point.z) > 1);
    marker.current.style.setProperty(
      "transform",
      `translate(${((1 + point.x) * size.width) / 2}px, ${((1 - point.y) * size.height) / 2}px)`,
    );
  });
  return null;
}

function Play({ advance }: { advance: (delta: number) => void }) {
  useFrame((_, dt) => advance(dt), -1);
  return null;
}
