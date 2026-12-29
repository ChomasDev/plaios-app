import { Component, type ErrorInfo, type ReactNode } from "react";

export class SurfaceBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(error, info); }
  render() {
    if (!this.state.error) return this.props.children;
    return <div role="alert" className="p-6 text-sm">
      <p className="font-medium">Impossibile aprire il pannello</p>
      <p className="mt-1 break-words text-muted-foreground">{this.state.error.message}</p>
      <button type="button" className="mt-3 underline" onClick={() => location.reload()}>Ricarica la pagina</button>
    </div>;
  }
}
