import { useThree } from "@react-three/fiber";
import { Component, type ReactNode, useEffect } from "react";
import { Button } from "@/components/ui/button";

type Props = {
  resetKey?: string | number | null;
  label?: string;
  children: ReactNode;
};

type State = { error: Error | null; lastKey?: string | number | null };

/** Isolates 3D viewer and panel crashes so one broken asset or WebGL failure never takes down the app. */
export class ViewerErrorBoundary extends Component<Props, State> {
  state: State = { error: null, lastKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.lastKey) {
      return { error: null, lastKey: props.resetKey };
    }
    return null;
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div
        role="alert"
        className="flex size-full min-h-40 flex-col items-center justify-center gap-2 rounded-lg bg-muted p-4 text-center text-sm"
      >
        <p className="font-medium text-foreground">
          {this.props.label ?? "Could not display preview"}
        </p>
        <p className="max-w-xs text-xs text-muted-foreground">
          {error.message || "Unexpected rendering error"}
        </p>
        <Button size="sm" variant="outline" onClick={() => this.setState({ error: null })}>
          Try again
        </Button>
      </div>
    );
  }
}

/** Prevents permanent blank canvases after GPU VRAM pressure or Windows driver TDR resets. */
export function WebGLContextGuard({ onLost }: { onLost: (lost: boolean) => void }) {
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    const canvas = gl.domElement;
    const handleLost = (event: Event) => {
      event.preventDefault();
      onLost(true);
    };
    const handleRestored = () => {
      onLost(false);
      invalidate();
    };
    canvas.addEventListener("webglcontextlost", handleLost);
    canvas.addEventListener("webglcontextrestored", handleRestored);
    return () => {
      canvas.removeEventListener("webglcontextlost", handleLost);
      canvas.removeEventListener("webglcontextrestored", handleRestored);
    };
  }, [gl, invalidate, onLost]);
  return null;
}
