import { FilterSelect } from "@/FilterSelect";

/** Builds that are no animal but a way to get around. */
const anyShape: Record<string, string> = {
  walker: "Any shape that walks",
  crawler: "Any shape that crawls",
  swimmer: "Any shape that swims",
  flyer: "Any shape that flies",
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
      <span className="font-medium">Built like a</span>
      <FilterSelect
        label="Built like a"
        value={value}
        onChange={onChange}
        items={[
          ...builds.filter((build) => anyShape[build]),
          ...builds.filter((build) => !anyShape[build]).toSorted(),
        ].map((build) => ({
          value: build,
          label: anyShape[build] ?? build[0].toUpperCase() + build.slice(1),
        }))}
      />
      <span className="text-xs text-muted-foreground">
        {anyShape[value]
          ? "Reads the bones from its shape, so describe any body you like."
          : "Sets its body, teeth and how it moves. Pick the closest one, or any shape for a body like none of them."}
      </span>
    </div>
  );
}
