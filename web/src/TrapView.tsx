import type { Does } from "@/library";

type Trap =
  | { motion: "swing"; arm: number; degrees: number; seconds: number }
  | { motion: "dart"; range: number; speed: number; plate?: number[] };

/** The motion of an ability that has one, at the numbers it is set to. */
export function motionOf({ ability, values }: Does): Trap | undefined {
  if (ability === "swing") return { motion: "swing", ...values } as Trap;
  if (ability === "shoot") return { motion: "dart", ...values } as Trap;
}

const DROP = 40;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A trap from the side, moving at its own speed along the path it hits on. */
export function TrapView({ trap }: { trap: Trap }) {
  return (
    <svg
      viewBox="0 0 400 340"
      role="img"
      aria-label={
        trap.motion === "swing"
          ? `Blade on an arm of ${trap.arm} m, swinging ${trap.degrees}° each way`
          : `Dart flying ${trap.range} m`
      }
      className="size-full bg-muted"
    >
      {trap.motion === "swing" ? <Swing {...trap} /> : <Dart {...trap} />}
    </svg>
  );
}

function Swing({ arm, degrees, seconds }: Extract<Trap, { motion: "swing" }>) {
  const length = Math.min(180, arm * 62);
  const end = (angle: number) =>
    `${200 + length * Math.sin((angle * Math.PI) / 180)} ${DROP + length * Math.cos((angle * Math.PI) / 180)}`;
  const arc = `${end(-degrees)}A${length} ${length} 0 ${degrees > 90 ? 1 : 0} 0 ${end(degrees)}`;
  const swing = `${-degrees} 200 ${DROP}`;
  return (
    <>
      <path d={`M120 ${DROP}H280`} className="stroke-muted-foreground" strokeWidth="10" />
      <path d={`M200 ${DROP}L${arc}Z`} className="fill-destructive/15" />
      <path
        d={`M${arc}`}
        fill="none"
        className="stroke-destructive"
        strokeWidth="2"
        strokeDasharray="6 6"
      />
      <g>
        {!still() && (
          <animateTransform
            key={`${degrees}|${seconds}`}
            attributeName="transform"
            type="rotate"
            values={`${swing};${degrees} 200 ${DROP};${swing}`}
            keyTimes="0;0.5;1"
            calcMode="spline"
            keySplines="0.45 0 0.55 1;0.45 0 0.55 1"
            dur={`${seconds}s`}
            repeatCount="indefinite"
          />
        )}
        <path
          d={`M200 ${DROP}V${DROP + length}`}
          className="stroke-muted-foreground"
          strokeWidth="6"
        />
        <path
          d={`M155 ${DROP - 10 + length}h90q-8 34-45 38-37-4-45-38Z`}
          className="fill-foreground"
        />
      </g>
    </>
  );
}

function Dart({ range, speed, plate }: Extract<Trap, { motion: "dart" }>) {
  const end = 60 + Math.min(300, range * 33);
  const flight = range / speed;
  const cycle = flight + 1.4;
  return (
    <>
      <path d="M0 290H400" className="stroke-border" strokeWidth="3" />
      <rect x="20" y="120" width="40" height="60" rx="4" className="fill-muted-foreground" />
      <path
        d={`M60 150H${end}`}
        className="stroke-destructive"
        strokeWidth="2"
        strokeDasharray="6 6"
      />
      <path d={`M${end} 135v30`} className="stroke-destructive" strokeWidth="2" />
      <text x={end} y="125" textAnchor="middle" fontSize="13" className="fill-muted-foreground">
        {range} m
      </text>
      {plate && (
        <>
          <rect
            x={35 + plate[0] * 33}
            y="284"
            width="50"
            height="8"
            rx="2"
            className="fill-primary"
          />
          <text
            x={60 + plate[0] * 33}
            y="314"
            textAnchor="middle"
            fontSize="13"
            className="fill-muted-foreground"
          >
            plate
          </text>
        </>
      )}
      <path d="M60 150h26l-7-5m7 5l-7 5" fill="none" className="stroke-foreground" strokeWidth="3">
        {!still() && (
          <animateTransform
            key={`${range}|${speed}`}
            attributeName="transform"
            type="translate"
            values={`0;${end - 86};${end - 86}`}
            keyTimes={`0;${flight / cycle};1`}
            dur={`${cycle}s`}
            repeatCount="indefinite"
          />
        )}
      </path>
    </>
  );
}
