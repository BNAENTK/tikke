// 페이지 렌더 예외 격리 — 한 페이지가 던져도 앱 전체(사이드바/이벤트 피드)가 죽지 않게 막는다
import React from "react";

interface Props { children: React.ReactNode; pageKey: string }
interface State { message: string | null }

export class PageErrorBoundary extends React.Component<Props, State> {
  state: State = { message: null };

  static getDerivedStateFromError(err: unknown): State {
    return { message: err instanceof Error ? err.message : String(err) };
  }

  componentDidCatch(err: unknown): void {
    console.error("[page] 렌더 실패:", this.props.pageKey, err);
  }

  componentDidUpdate(prev: Props): void {
    if (prev.pageKey !== this.props.pageKey && this.state.message) this.setState({ message: null });
  }

  render(): React.ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <div style={{ padding: 32, color: "var(--text)", width: "100%", overflowY: "auto" }}>
        <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 8 }}>⚠ 이 페이지를 표시하지 못했습니다</div>
        <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 14 }}>
          다른 메뉴는 정상 동작합니다. 아래 오류를 알려주시면 수정하겠습니다.
        </div>
        <pre style={{ fontSize: 11, color: "#FF0050", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, padding: 12, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
          {this.state.message}
        </pre>
        <button onClick={() => this.setState({ message: null })}
          style={{ marginTop: 12, padding: "6px 14px", fontSize: 12, borderRadius: 6, background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer" }}>
          다시 시도
        </button>
      </div>
    );
  }
}
