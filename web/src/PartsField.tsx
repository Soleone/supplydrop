import { FilterSelect } from "@/FilterSelect";
import { type Mix, mixLabel, partLabel } from "@/mixes";

const kinds = [
  { place: "head", label: "Horns", own: "Its own" },
  { place: "back", label: "Wings", own: "None" },
  { place: "tail", label: "Tail", own: "Its own" },
];

/** What a creature has from other animals, and the mixes that were made before. */
export function PartsField({
  parts,
  places,
  value,
  mixes,
  onChange,
  onMix,
}: {
  /** Every part there is, and where it goes. */
  parts: Record<string, string>;
  /** Where this body can have one. */
  places: string[];
  value: string[];
  mixes: Mix[];
  onChange: (parts: string[]) => void;
  onMix: (mix: Mix) => void;
}) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">
        Parts of other animals
        {value.length > 0 && (
          <span className="font-normal text-muted-foreground">
            {" "}
            · {value.map(partLabel).join(", ")}
          </span>
        )}
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        <div className="flex flex-wrap gap-3">
          {kinds.map(({ place, label, own }) => {
            if (!places.includes(place)) return null;
            const here = Object.keys(parts).filter((part) => parts[part] === place);
            const others = value.filter((part) => !here.includes(part));
            return (
              <div key={place} className="flex flex-col items-start gap-1.5">
                <span>{label}</span>
                <FilterSelect
                  label={label}
                  value={value.find((part) => here.includes(part)) ?? ""}
                  onChange={(part) => onChange(part ? [...others, part] : others)}
                  items={[
                    { value: "", label: own },
                    ...here.map((part) => ({ value: part, label: partLabel(part) })),
                  ]}
                />
              </div>
            );
          })}
        </div>
        {mixes.length > 0 && (
          <div className="flex flex-col items-start gap-1.5">
            <span>Mixes you made</span>
            <FilterSelect
              label="Mixes you made"
              value=""
              onChange={(label) => onMix(mixes.find((mix) => mixLabel(mix) === label)!)}
              items={[
                { value: "", label: "Use one again" },
                ...mixes.map((mix) => ({ value: mixLabel(mix), label: mixLabel(mix) })),
              ]}
            />
          </div>
        )}
      </div>
    </details>
  );
}
