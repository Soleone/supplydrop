import type { CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import type { Attack, attacksOf } from "@/library";
import { NumberField, type Editing } from "@/ThingFields";

const phases = [
  { name: "windup", label: "Windup", bar: "bg-primary text-primary-foreground" },
  { name: "active", label: "Can hit", bar: "bg-destructive text-background" },
  { name: "recovery", label: "Recovery", bar: "bg-muted-foreground text-background" },
] as const;
const numbers = [
  ["windup", "Windup", "ms"],
  ["active", "Can hit", "ms"],
  ["recovery", "Recovery", "ms"],
  ["damage", "Damage"],
  ["stamina", "Stamina"],
  ["reach", "Reach", "cm"],
] as const;
const lasts = ({ windup, active, recovery }: Attack) => windup + active + recovery;

type Shown = ReturnType<typeof attacksOf>[number];

/** Each attack as a timeline, and the chosen one's numbers. A weapon's own can be set; an NPC's are its weapon's. */
export function Attacks({
  attacks,
  shown,
  editing,
  onChoose,
  onWeapon,
}: {
  attacks: Shown[];
  shown: Shown;
  editing?: Editing;
  onChoose: (id: string) => void;
  onWeapon?: () => void;
}) {
  const longest = Math.max(...attacks.map(({ attack }) => lasts(attack)));
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">{onWeapon ? "Attacks, from its weapon" : "Attacks"}</h2>
        {onWeapon && (
          <Button variant="link" size="sm" onClick={onWeapon}>
            Edit the weapon
          </Button>
        )}
      </div>
      <div>
        {attacks.map(({ id, name, attack, weight }) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === shown.id}
            onClick={() => onChoose(id)}
            className="grid w-full grid-cols-[6rem_minmax(0,1fr)] items-center gap-3 border-t px-2 py-2 text-left text-sm hover:bg-muted/50 aria-pressed:bg-muted"
          >
            <span>
              {name}
              {weight && <span className="block text-muted-foreground">{weight}</span>}
            </span>
            <span
              className="flex h-6 w-(--length) gap-0.5"
              style={{ "--length": `${(lasts(attack) / longest) * 100}%` } as CSSProperties}
            >
              {phases.map(({ name: phase, label, bar }) => (
                <span
                  key={phase}
                  title={`${label} ${attack[phase]} ms`}
                  className={`grow-(--length) basis-0 overflow-hidden rounded-sm px-1.5 text-xs leading-6 tabular-nums ${bar}`}
                  style={{ "--length": attack[phase] } as CSSProperties}
                >
                  {attack[phase]}
                </span>
              ))}
            </span>
          </button>
        ))}
      </div>
      <p className="flex flex-wrap gap-4 text-xs text-muted-foreground">
        {phases.map(({ name, label, bar }) => (
          <span key={name} className="flex items-center gap-1.5">
            <span className={`size-2.5 rounded-xs ${bar}`} />
            {label}
          </span>
        ))}
        Milliseconds
      </p>
      {editing && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {numbers.map(([field, label, unit]) => (
            <NumberField
              key={`${shown.id}.${field}`}
              label={label}
              unit={unit}
              path={["attacks", shown.id, field]}
              editing={editing}
              stacked
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** How far an attack reaches, from above, and for an NPC what it sees, in cm and degrees. */
export function Reach({
  reach,
  sight,
}: {
  reach: number;
  sight?: { distance: number; degrees: number };
}) {
  const [x, y] = [200, 185];
  const slice = (radius: number, halfAngle: number) => {
    const [dx, dy] = [radius * Math.sin(halfAngle), radius * Math.cos(halfAngle)];
    return `M${x} ${y}L${x - dx} ${y - dy}A${radius} ${radius} 0 ${halfAngle > Math.PI / 2 ? 1 : 0} 1 ${x + dx} ${y - dy}Z`;
  };
  const radius = Math.min(150, reach * 0.62);
  return (
    <svg
      viewBox="0 0 400 215"
      role="img"
      aria-label={`From above: reaches ${reach} cm${sight ? `, sees ${sight.distance / 100} m` : ""}`}
      className="w-full rounded-lg bg-muted"
    >
      {sight && (
        <>
          <path
            d={slice(150, (Math.min(359, sight.degrees) * Math.PI) / 360)}
            className="fill-foreground/10"
          />
          <text x={x} y="28" textAnchor="middle" fontSize="13" className="fill-muted-foreground">
            sees {sight.distance / 100} m (not to scale)
          </text>
        </>
      )}
      <path d={slice(radius, 0.88)} className="fill-destructive/25 stroke-destructive" />
      <circle cx={x} cy={y} r="21" className="fill-muted-foreground" />
      <text x={x} y={y - radius - 8} textAnchor="middle" fontSize="13" className="fill-foreground">
        {reach} cm
      </text>
    </svg>
  );
}
