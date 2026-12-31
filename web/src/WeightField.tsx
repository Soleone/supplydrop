import type { Weight } from "@/api";
import { Segments } from "@/Segments";

const weights: { value: Weight; label: string; says: string }[] = [
  { value: "auto", label: "Auto", says: "Goes by its size: small ones scurry, big ones stomp." },
  { value: "light", label: "Light", says: "Quick, springy steps." },
  { value: "normal", label: "Normal", says: "Neither quick nor slow." },
  {
    value: "heavy",
    label: "Heavy",
    says: "Slow steps that sink in, and a deep crouch before it flies.",
  },
];

/** How heavy a creature of any shape moves. */
export function WeightField({
  value = "auto",
  weighs,
  onChange,
}: {
  value?: Weight;
  /** What its size made of Auto in the game mesh on screen. */
  weighs?: Weight;
  onChange: (weight: Weight) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Segments label="Weight" items={weights} value={value} onChange={onChange} />
      <span className="text-xs text-muted-foreground">
        {weights.find((weight) => weight.value === value)!.says}
        {value === "auto" && weighs && ` This one moves ${weighs}.`}
      </span>
    </div>
  );
}
