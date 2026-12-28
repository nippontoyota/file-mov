"use client";
import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import type { ActionState } from "@/modules/identity/actions";
import { toast } from "@/components/toast";

export function ActionForm({ action, children, label, secondary = false, disabled = false, disabledReason, hideDisabledReasonText = false, centerSubmit = false, hideSubmit = false, hideInlineSuccess = false }: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  children?: ReactNode; label: string; secondary?: boolean;
  disabled?: boolean; disabledReason?: string;
  hideDisabledReasonText?: boolean;
  centerSubmit?: boolean;
  hideSubmit?: boolean;
  hideInlineSuccess?: boolean;
}) {
  const [state, submit, pending] = useActionState(action, {});
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.error) {
      toast.error(state.error);
    } else if (state.success) {
      toast.success(state.success);
      if (!state.link) formRef.current?.reset();
    }
  }, [state]);
  return <form ref={formRef} action={submit} onSubmit={event => {
    if (disabled) { event.preventDefault(); return; }
    // Retain entered fields and the operation identity after rejected/timed-out commands.
    // The native server action remains the fallback before hydration.
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (typeof window !== "undefined") {
      const asParam = new URLSearchParams(window.location.search).get("as");
      if (asParam) {
        if (!form.has("as")) form.append("as", asParam);
        if (!form.has("as_role")) form.append("as_role", asParam);
      }
    }
    startTransition(() => submit(form));
  }}>
    <div
      title={disabled ? disabledReason : undefined}
      style={
        disabled
          ? {
              cursor: 'not-allowed',
              display: centerSubmit ? 'block' : 'inline-block',
              width: centerSubmit ? '100%' : undefined,
            }
          : undefined
      }
    >
      <fieldset disabled={pending || disabled}>{children}
        {hideSubmit ? null : centerSubmit ? (
          <div style={{ display: 'flex', justifyContent: 'center', paddingTop: '12px' }}>
            <button
              type="submit"
              className={secondary ? "secondary" : ""}
              disabled={pending || disabled}
              title={disabled ? disabledReason : undefined}
              style={{
                minWidth: '210px',
                padding: '12px 28px',
                fontSize: '15px',
                borderRadius: '8px',
                ...(disabled ? { opacity: 0.55, cursor: 'not-allowed', filter: 'grayscale(1)', background: '#8c9ba5', borderColor: '#8c9ba5', color: '#ffffff' } : {}),
              }}
            >
              {pending ? "Please wait…" : label}
            </button>
          </div>
        ) : (
          <button
            type="submit"
            className={secondary ? "secondary" : ""}
            disabled={pending || disabled}
            title={disabled ? disabledReason : undefined}
            style={disabled ? { opacity: 0.55, cursor: 'not-allowed', filter: 'grayscale(1)', background: '#8c9ba5', borderColor: '#8c9ba5', color: '#ffffff' } : undefined}
          >
            {pending ? "Please wait…" : label}
          </button>
        )}
      </fieldset>
    </div>
    {!hideSubmit && disabled && disabledReason && !hideDisabledReasonText && (
      <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '6px', textAlign: centerSubmit ? 'center' : undefined }}>{disabledReason}</p>
    )}
    {state.error && <p role="alert" className="error">{state.error}</p>}
    {!hideSubmit && !hideInlineSuccess && state.success && <p role="status" className="success">{state.success}</p>}
    {state.link && <label>Private invitation link<textarea readOnly rows={4} value={state.link} onFocus={e => e.target.select()} /></label>}
  </form>;
}
