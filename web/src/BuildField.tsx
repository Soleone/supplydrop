import { FilterSelect } from "@/FilterSelect";

/** Builds that are no animal but a way to get around. */
export const anyShape: Record<string, string> = {
  walker: "Any walker",
  crawler: "Any crawler",
  swimmer: "Any swimmer",
  flyer: "Any flyer",
};

/** The animal a creature is built like. */
export function BuildField({
  builds,
  value,
  onChange,
}: {
  builds: string[];
  value: string;
  onChange: (build: string) => void;
}) {
  return (
    <div className="flex flex-col items-start gap-1.5 text-sm">
      <span className="font-medium">Body</span>
      <FilterSelect
        label="Body"
        value={value}
        onChange={onChange}
        items={[
          ...builds
            .filter((build) => anyShape[build])
            .map((build) => ({
              value: build,
              label: anyShape[build],
              group: "Any shape, by how it moves",
            })),
          ...builds
            .filter((build) => !anyShape[build])
            .toSorted()
            .map((build) => ({
              value: build,
              label: build[0].toUpperCase() + build.slice(1),
              group: "One animal, with its own moves",
            })),
        ]}
      />
      <span className="text-xs text-muted-foreground">
        {anyShape[value]
          ? "Works for any body, also a dragon or a wolf. Say how many legs it has."
          : "Drawn over this animal's body, and moves like one. For another body, pick any walker, crawler, swimmer or flyer."}
      </span>
    </div>
  );
}
