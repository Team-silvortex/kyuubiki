"use client";
import { useId, useRef, type ComponentPropsWithoutRef } from "react";

type Props = Omit<ComponentPropsWithoutRef<"button">, "onClick" | "children"> & {
  children: string;
  language: string;
  question: string;
  target: string;
  scope: string;
  capture?: () => () => boolean;
  onStale: () => void;
  onApprove: () => void;
};

// Cross-origin Workbench frames cannot rely on the host showing window.confirm.
// Keep approval in the frame and bind it to the exact operation shown at open.
export function StoreApproval({ children, language, question, target, scope, capture,
  onStale, onApprove, disabled, ...trigger }: Props) {
  const id = useId();
  const modal = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const approval = useRef<(() => boolean) | null>(null);
  const cancel = language.startsWith("zh") ? "取消" : language.startsWith("ja") ? "キャンセル" : "Cancel";

  function dismiss() {
    approval.current = null;
    modal.current?.close();
  }
  function open() {
    const dialog = modal.current;
    if (!dialog || dialog.open || button.current?.matches(":disabled")) return;
    try {
      const current = capture?.();
      approval.current = () => current?.() ?? true;
      dialog.showModal();
    } catch {
      dismiss();
      onStale();
    }
  }
  function approve() {
    const check = approval.current;
    const live = modal.current?.open && modal.current.isConnected && button.current?.matches(":enabled");
    dismiss();
    if (!check || !live) return;
    if (!check()) return onStale();
    onApprove();
  }
  return <>
    <button {...trigger} ref={button} disabled={disabled} type="button" aria-haspopup="dialog"
      onClick={open}>{children}</button>
    <dialog ref={modal} key={scope} className="store-approval" data-store-approval
      aria-labelledby={id} aria-describedby={id+"-info"} onCancel={dismiss}>
      <h3 id={id}>{children}</h3>
      <div id={id+"-info"}><p>{question}</p><code>{target}</code></div>
      <div className="button-row">
        <button type="button" className="ghost-button" data-store-decline onClick={dismiss}>{cancel}</button>
        <button type="button" className="primary-button" disabled={disabled} data-store-accept onClick={approve}>{children}</button>
      </div>
    </dialog>
  </>;
}
