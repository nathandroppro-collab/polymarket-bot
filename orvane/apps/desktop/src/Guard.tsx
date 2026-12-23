import { Component, type ErrorInfo, type ReactNode } from "react";
import { dictionary } from "./state";

/** Un écran en panne le dit à sa place ; les autres continuent. */
export class Guard extends Component<{ children: ReactNode }, { error: string | null }> {
  override state: { error: string | null } = { error: null };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  override componentDidCatch(e: Error, { componentStack }: ErrorInfo): void {
    console.error(e, componentStack);
  }
  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;
    const t = dictionary().screen;
    return (
      <div className="missing broken" role="alert">
        <strong>{t.broken}</strong>
        <span>{error}</span>
        <button onClick={() => this.setState({ error: null })}>{t.retry}</button>
      </div>
    );
  }
}
