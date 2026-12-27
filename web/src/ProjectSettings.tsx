import { useState } from "react";
import type { ImportSettings, Project } from "@/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const fields: {
  key: keyof ImportSettings;
  label: string;
  example: string;
  note: string;
}[] = [
  {
    key: "characterSkeleton",
    label: "Character skeleton",
    example: "/Game/Characters/Mannequins/Meshes/SK_Mannequin",
    note: "Generated characters and motions need it.",
  },
  {
    key: "characterPostProcess",
    label: "Character post-process",
    example: "/Game/Characters/Mannequins/Rigs/ABP_Manny_PostProcess",
    note: "Keeps forearms from twisting when a wrist rolls.",
  },
  {
    key: "chest",
    label: "Chest",
    example: "/Game/World/BP_Chest",
    note: "Generated chests that open become this Blueprint with their own look. Needs a mesh called Body and one for the lid.",
  },
  {
    key: "packsFolder",
    label: "Packs folder",
    example: "/Game/Packs",
    note: "Everything new goes here. What is already in the project stays where it is.",
  },
  {
    key: "maxTextureSize",
    label: "Max texture size",
    example: "2048",
    note: "Caps fetched textures to this size in pixels (e.g. 1024, 2048). Leave blank for original size.",
  },
];

/** What a game wants done with the assets added to it, kept in its supplydrop.json. */
export function ProjectSettings({
  project: { settings },
  disabled,
  onSave,
}: {
  project: Project;
  disabled: boolean;
  onSave: (settings: ImportSettings) => void;
}) {
  const [form, setForm] = useState(settings);
  const changed = fields.some(({ key }) => String(form[key] ?? "") !== String(settings[key] ?? ""));
  const set = fields.filter(({ key }) => settings[key]).map(({ label }) => label.toLowerCase());
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">
        In this game
        <span className="text-muted-foreground"> · {set.join(", ") || "nothing set"}</span>
      </summary>
      <form
        className="mt-3 flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(Object.fromEntries(fields.map(({ key }) => [key, String(form[key] ?? "")])));
        }}
      >
        <p className="text-xs text-muted-foreground">
          In Unreal, right-click an asset, choose Copy Reference and paste it here.
        </p>
        {fields.map(({ key, label, example, note }) => (
          <label key={key} className="flex flex-col gap-1.5">
            <span className="font-medium">{label}</span>
            <Input
              placeholder={example}
              value={String(form[key] ?? "")}
              onChange={({ target }) => setForm({ ...form, [key]: target.value })}
            />
            <span className="text-xs text-muted-foreground">{note}</span>
          </label>
        ))}
        <Button
          type="submit"
          variant="outline"
          className="self-start"
          disabled={disabled || !changed}
        >
          Save
        </Button>
      </form>
    </details>
  );
}
