import { Input } from "@/components/ui/input";

export function TriangleField({
  limits,
  value,
  onChange,
}: {
  limits: [number, number];
  value: number;
  onChange: (triangles: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">Triangle budget</span>
      <Input
        type="number"
        required
        min={limits[0]}
        max={limits[1]}
        value={value || ""}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="text-xs text-muted-foreground tabular-nums">
        {limits[0].toLocaleString()} to {limits[1].toLocaleString()}
      </span>
    </label>
  );
}
