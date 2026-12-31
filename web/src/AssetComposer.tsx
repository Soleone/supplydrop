import { X } from "lucide-react";
import { type SyntheticEvent, useEffect, useEffectEvent, useState } from "react";
import {
  type Asset,
  type Draft,
  type DraftKind,
  type HumanAssembly,
  type ImageAspect,
  type MeshSnapshot,
  type Weight,
  createDraft,
  nameFromAsset,
} from "@/api";
import { BuildField, anyShape } from "@/BuildField";
import { BuildPreview } from "@/BuildPreview";
import { HeadsField } from "@/HeadsField";
import { PartsField } from "@/PartsField";
import { mixesOf } from "@/mixes";
import { type AttachedPicture, readPicture } from "@/attached-picture";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DirectionPreview } from "@/DirectionBar";
import {
  type Brief,
  type Layer,
  type Library,
  type Medium,
  approved,
  directionError,
  resolveDirection,
  selected,
} from "@/direction";
import { ImageModelsField } from "@/ImageModelsField";
import { LlmField, chosenLlm } from "@/LlmField";
import { isOnlineModel, startNote } from "@/loaded-model";
import { chosenModel, usualSeconds } from "@/mesh-jobs";
import { type Method, type Methods, MethodField } from "@/MethodField";
import { ModelField } from "@/ModelField";
import { PictureInput } from "@/PictureInput";
import { type Quality, QualityPicker, qualityPreset } from "@/QualityPicker";
import { Segments } from "@/Segments";
import { SizeField, eitherOf, realSize } from "@/SizeField";
import { IconButton } from "@/Tip";
import { TriangleField } from "@/TriangleField";
import { WeightField } from "@/WeightField";

type PictureUse = "reference" | "as-is";

const wording: Record<
  DraftKind,
  { medium: Medium; question: string; example: string; create: string }
> = {
  prop: {
    medium: "Prop",
    question: "What should it be?",
    example: "An old wooden treasure chest bound with rusted iron bands",
    create: "Create prop",
  },
  character: {
    medium: "Character",
    question: "Who should it be?",
    example: "A wiry green-skinned goblin warrior with leather scraps",
    create: "Create character",
  },
  creature: {
    medium: "Creature",
    question: "What creature should it be?",
    example: "A gaunt grey wolf with a scarred muzzle and matted fur",
    create: "Create creature",
  },
  image: {
    medium: "Image",
    question: "What should it show?",
    example: "A weathered tavern wanted poster for a goblin bandit, ink on aged parchment",
    create: "Create image",
  },
};

const aspects: { value: ImageAspect; label: string }[] = [
  { value: "square", label: "Square" },
  { value: "portrait", label: "Portrait" },
  { value: "landscape", label: "Landscape" },
];

/** Describes a new asset. It starts drawing at once and then waits in the list beside it. */
export function AssetComposer({
  kind,
  given,
  onGiven,
  methods,
  method,
  onMethod,
  library,
  onSaveBrief,
  state,
  onCreated,
  onChooseAgent,
}: {
  kind: DraftKind;
  /** An image to make this one from. It is taken over once. */
  given?: Asset;
  onGiven: () => void;
  /** Which ways to build are set up. */
  methods: Methods;
  method: Method;
  onMethod: (method: Method) => void;
  library: Library;
  onSaveBrief: (layer: Layer, draft: Brief) => Promise<void>;
  state: MeshSnapshot;
  onCreated: (draft: Draft) => void;
  onChooseAgent: () => void;
}) {
  const isImage = kind === "image";
  const meshKind = isImage ? "prop" : kind;
  const limits = state.triangleLimits[meshKind];
  const { medium, question, example, create: createLabel } = wording[kind];
  const [prompt, setPrompt] = useState("");
  const [excluded, setExcluded] = useState<Layer[]>([]);
  const [override, setOverride] = useState<string>();
  const written = !isImage && method === "written";
  const [llm, setLlm] = useState(() => chosenLlm(meshKind, state.plannedBy));
  const [picture, setPicture] = useState<AttachedPicture | null>(null);
  const [pictureUse, setPictureUse] = useState<PictureUse>("reference");
  const [imageModel, setImageModel] = useState(() => chosenModel(state.models, "image").id);
  const [compareModels, setCompareModels] = useState<string[]>([]);
  const [aspect, setAspect] = useState<ImageAspect>("square");
  const [meshModel, setMeshModel] = useState(() => chosenModel(state.models, "mesh").id);
  const [quality, setQuality] = useState<Quality>(qualityPreset("standard", meshKind, limits[0]));
  const [assembly, setAssembly] = useState<HumanAssembly>(() =>
    localStorage.getItem("humanAssembly") === "metahuman-garment"
      ? "metahuman-garment"
      : "freeform",
  );
  const [build, setBuild] = useState("walker");
  const [weight, setWeight] = useState<Weight>("auto");
  const [heads, setHeads] = useState(1);
  const [parts, setParts] = useState<string[]>([]);
  const [size, setSize] = useState<number | null>(null);
  const [style, setStyle] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const [check, setCheck] = useState(localStorage.getItem("checkAssets") !== "off");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const canCheck = state.checkedBy.length > 0;
  const manyHeaded = !state.oneHeaded.includes(state.creatureBuilds[build]);
  const partPlaces = state.partPlaces[state.creatureBuilds[build]] ?? [];
  const fitting = parts.filter((part) => partPlaces.includes(state.creatureParts[part]));
  // Online models (OpenAI, Gemini) draw from a reference, for props and images.
  const onlineImageModels = state.models.image.filter((model) => model.on && isOnlineModel(model));
  const canReference = (kind === "prop" || isImage) && onlineImageModels.length > 0;
  // A language model looks at a picture but can't build from its pixels.
  const reference =
    written || (canReference && (isImage || pictureUse === "reference")) ? picture : null;
  const supplied = reference || isImage ? null : picture;
  const allowedImageModels = reference
    ? state.models.image.filter((model) => isOnlineModel(model))
    : state.models.image;
  const painter = chosenModel(
    state.models,
    "image",
    reference && !written
      ? onlineImageModels.some(({ id }) => id === imageModel)
        ? imageModel
        : onlineImageModels[0]?.id
      : imageModel,
  );
  const selectedPainters = [
    painter.id,
    ...compareModels.filter(
      (id) => id !== painter.id && allowedImageModels.some((model) => model.on && model.id === id),
    ),
  ];
  const localPainter = selectedPainters.find((id) => {
    const model = state.models.image.find((entry) => entry.id === id);
    return model && !isOnlineModel(model);
  });
  const builder = chosenModel(state.models, "mesh", meshModel);
  // The first model it needs before it stops. Online models draw elsewhere.
  const needs = written
    ? undefined
    : !supplied && localPainter
      ? localPainter
      : !isImage && (supplied || auto)
        ? builder.id
        : undefined;
  const resolved = resolveDirection(library, medium, prompt, excluded);
  const hasDirection = !supplied && (resolved.layers.length > 0 || override !== undefined);
  const project = supplied || excluded.includes("Project") ? undefined : selected(library.Project);
  const effectiveStyle = style ?? (project ? "" : state.style);
  const directionInvalid =
    hasDirection && prompt.trim()
      ? Boolean(directionError({ medium, raw: prompt, effective: override ?? resolved.effective }))
      : false;

  const form = () => ({
    ...quality,
    meshModel: builder.id,
    auto,
    ...(kind === "character" && { assembly }),
    ...(kind === "creature" && {
      build,
      ...(manyHeaded && { heads }),
      ...(anyShape[build] && { weight }),
      ...(partPlaces.length > 0 && { parts: fitting }),
    }),
    ...(kind !== "character" || assembly === "freeform" ? { size } : {}),
  });

  const create = async () => {
    setError("");
    setSubmitting(true);
    try {
      const direction = hasDirection ? approved({ ...resolved, override }) : undefined;
      const { draft } = await createDraft({
        kind,
        prompt,
        ...(isImage
          ? { aspect }
          : {
              check: canCheck && check,
              ...(written ? { llm, triangles: quality.triangles, size } : form()),
            }),
        ...(supplied
          ? { imageData: supplied.data }
          : {
              ...(!written &&
                (selectedPainters.length > 1
                  ? { imageModels: selectedPainters }
                  : { imageModel: painter.id })),
              project: project?.id,
              ...(!project?.style && { style: effectiveStyle.trim() }),
              ...(direction && { direction }),
              ...(reference && { referenceData: reference.data }),
            }),
      });
      setPrompt("");
      setExcluded([]);
      setOverride(undefined);
      setSize(null);
      setPicture(null);
      onCreated(draft);
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const choosePicture = (chosen: AttachedPicture) => {
    setPicture(chosen);
    // A local painter was chosen on purpose, so online reference drawing has to be too.
    setPictureUse(isOnlineModel(painter) ? "reference" : "as-is");
  };
  const takeGiven = useEffectEvent(async () => {
    if (!given) return;
    const file = given.media.find(({ role }) => role === "texture")?.file ?? given.previews[0];
    setError("");
    setPrompt((typed) => typed || nameFromAsset(given.name));
    onGiven();
    try {
      const image = await (await fetch(file)).blob();
      setPicture(await readPicture(new File([image], given.name, { type: image.type })));
      setPictureUse("as-is");
    } catch (problem) {
      setError((problem as Error).message);
    }
  });
  useEffect(() => void takeGiven(), [given]);
  const takePicture = (event: SyntheticEvent, data: DataTransfer) => {
    // Text copied from an office app comes with a picture of itself.
    if (!data.files.length || data.types.includes("text/plain")) return;
    event.preventDefault();
    setError("");
    readPicture(data.files[0]).then(choosePicture, (problem: Error) => setError(problem.message));
  };

  return (
    <form
      className="rounded-xl border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!submitting) void create();
      }}
    >
      <fieldset disabled={submitting} className="flex min-w-0 flex-col gap-6">
        {!isImage && <MethodField methods={methods} value={method} onChange={onMethod} />}
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{question}</span>
          <Textarea
            required
            rows={4}
            maxLength={2000}
            value={prompt}
            placeholder={example}
            onChange={(event) => setPrompt(event.target.value)}
            onPaste={(event) => takePicture(event, event.clipboardData)}
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes("Files")) event.preventDefault();
            }}
            onDrop={(event) => takePicture(event, event.dataTransfer)}
          />
        </label>

        {picture ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <img
                src={picture.src}
                alt=""
                className="size-20 rounded-lg bg-muted object-contain"
              />
              <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                {picture.name}
              </p>
              <IconButton label="Remove picture" onClick={() => setPicture(null)}>
                <X />
              </IconButton>
            </div>
            {canReference && !written && !isImage && (
              <Segments
                label="Your picture"
                items={[
                  { value: "reference", label: "Use as reference" },
                  { value: "as-is", label: "Use as is" },
                ]}
                value={pictureUse}
                onChange={setPictureUse}
              />
            )}
            <p className="text-xs text-muted-foreground">
              {written
                ? "The language model builds what it shows. Say above what should differ from it."
                : reference
                  ? "Draws a new picture from it using the selected online provider. Say above what to take from it, such as its style or material."
                  : `Nothing is drawn. It becomes the picture the mesh is made from.${canReference ? "" : " Drawing from a reference works for props with OpenAI or Gemini."}`}
            </p>
          </div>
        ) : (
          (!isImage || canReference) && (
            <PictureInput onChoose={choosePicture} onError={setError}>
              {written || isImage
                ? "Paste, drop or choose a reference picture"
                : "Paste, drop or choose a picture"}
            </PictureInput>
          )
        )}

        {!supplied && (
          <DirectionPreview
            library={library}
            medium={medium}
            snapshot={resolved}
            excluded={excluded}
            override={override}
            onToggleLayer={(layer, include) =>
              setExcluded((prev) =>
                include ? prev.filter((item) => item !== layer) : [...prev, layer],
              )
            }
            onOverride={setOverride}
            onSaveBrief={onSaveBrief}
          />
        )}

        {project?.style && (
          <p className="text-sm text-muted-foreground">Made in the style of {project.name}.</p>
        )}
        {!supplied && !project?.style && (
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">Art style (optional)</span>
            <Input
              maxLength={500}
              value={effectiveStyle}
              placeholder="Hand-painted, chunky shapes, muted colors"
              onChange={(event) => setStyle(event.target.value)}
            />
          </label>
        )}

        {written && (
          <>
            <LlmField kind={meshKind} value={llm} drafts={state.drafts} onChange={setLlm} />
            <TriangleField
              limits={limits}
              value={quality.triangles}
              onChange={(triangles) => setQuality({ ...quality, triangles })}
            />
          </>
        )}

        {isImage && <Segments label="Shape" items={aspects} value={aspect} onChange={setAspect} />}

        {!written && !supplied && (
          <ImageModelsField
            label="Draw it with"
            models={allowedImageModels}
            value={painter.id}
            extra={compareModels}
            onChange={(next) => {
              setImageModel(next);
              localStorage.setItem("imageModel", next);
            }}
            onExtra={setCompareModels}
          />
        )}

        {!written && !isImage && (
          <>
            <ModelField
              label="Build it with"
              models={state.models.mesh}
              value={builder.id}
              onChange={(next) => {
                setMeshModel(next);
                localStorage.setItem("meshModel", next);
                if (!chosenModel(state.models, "mesh", next).rough)
                  setQuality(qualityPreset("standard", meshKind, limits[0]));
              }}
            />

            <QualityPicker
              // Another set of choices starts at Standard again.
              key={String(builder.rough)}
              kind={meshKind}
              limits={limits}
              value={quality}
              rough={Boolean(builder.rough)}
              usual={(level) =>
                usualSeconds(state.drafts, "mesh", { model: builder.id, quality: level })
              }
              onChange={setQuality}
            />
          </>
        )}

        {kind === "character" && (
          <Segments
            label="Human assembly"
            items={[
              { value: "freeform", label: "Freeform" },
              { value: "metahuman-garment", label: "MH Garment" },
            ]}
            value={assembly}
            onChange={(next) => {
              setAssembly(next);
              localStorage.setItem("humanAssembly", next);
            }}
          />
        )}

        {!written && kind === "creature" && (
          <div className="flex flex-col gap-3">
            <BuildField
              builds={Object.keys(state.creatureBuilds)}
              value={build}
              onChange={(picked) => {
                setBuild(picked);
                setHeads(picked === "hydra" ? 3 : 1);
              }}
            />
            <BuildPreview build={build} />
            {anyShape[build] && <WeightField value={weight} onChange={setWeight} />}
          </div>
        )}
        {!written && kind === "creature" && partPlaces.length > 0 && (
          <PartsField
            parts={state.creatureParts}
            places={partPlaces}
            value={fitting}
            mixes={mixesOf(state.drafts)}
            onChange={setParts}
            onMix={(mix) => {
              setBuild(mix.build);
              setParts(mix.parts);
              setHeads(mix.heads);
            }}
          />
        )}
        {!written && kind === "creature" && manyHeaded && (
          <HeadsField counts={state.headCounts} value={heads} onChange={setHeads} />
        )}

        {!isImage && (kind !== "character" || assembly === "freeform") && (
          <SizeField
            kind={meshKind}
            value={size}
            estimatedBy={state.checkedBy}
            empty={written ? realSize : undefined}
            onChange={setSize}
          />
        )}

        <div className="flex flex-col gap-3">
          {!written && !isImage && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={auto} onCheckedChange={setAuto} />
              Build it in one go, without stopping for me
            </label>
          )}
          {!isImage && (
            <div className="flex flex-col gap-1">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={canCheck && check}
                  disabled={!canCheck}
                  onCheckedChange={(on) => {
                    setCheck(on);
                    localStorage.setItem("checkAssets", on ? "on" : "off");
                  }}
                />
                Have it checked against the description
              </label>
              {canCheck ? (
                <p className="pl-6 text-xs text-muted-foreground">
                  {written
                    ? "When something is wrong, the language model corrects it once."
                    : auto
                      ? "The check picks the picture and has others made when one is wrong."
                      : "You see what the check says about each picture and the game mesh."}{" "}
                  Sent to {eitherOf(state.checkedBy)}.
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-2 pl-6 text-xs text-muted-foreground">
                  Optional. Needs an agent, such as Codex or Claude Code.
                  <Button type="button" variant="outline" size="sm" onClick={onChooseAgent}>
                    Choose an agent
                  </Button>
                </div>
              )}
            </div>
          )}
          <Button type="submit" size="lg" disabled={!prompt.trim() || directionInvalid}>
            {submitting ? "Starting…" : createLabel}
          </Button>
          {needs && <p className="text-xs text-muted-foreground">{startNote(state, needs)}</p>}
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="mt-3 wrap-anywhere text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
