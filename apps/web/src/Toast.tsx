import {useCallback, useEffect, useRef, useState} from 'react';
import {AlertCircle, CheckCircle2, Info, X} from 'lucide-react';

type ToastKind = 'info' | 'success' | 'error';

type ToastItem = {
  id: string;
  kind: ToastKind;
  title: string;
  detail?: string;
  exiting?: boolean;
};

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: string) => {
    const existingTimer = timers.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      timers.current.delete(id);
    }
    setToasts(prev => prev.map(item => (item.id === id ? {...item, exiting: true} : item)));
    setTimeout(() => {
      setToasts(prev => prev.filter(item => item.id !== id));
    }, 180);
  }, []);

  const push = useCallback(
    (kind: ToastKind, title: string, detail?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts(prev => [{id, kind, title, detail}, ...prev].slice(0, 4));
      const timer = setTimeout(() => dismiss(id), kind === 'error' ? 5600 : 3200);
      timers.current.set(id, timer);
    },
    [dismiss]
  );

  useEffect(() => {
    return () => {
      for (const timer of timers.current.values()) clearTimeout(timer);
      timers.current.clear();
    };
  }, []);

  return {toasts, push, dismiss};
}

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (!toasts.length) return null;

  return (
    <div className="toast-viewport" aria-live="polite">
      {toasts.map(toast => {
        const Icon = toast.kind === 'success' ? CheckCircle2 : toast.kind === 'error' ? AlertCircle : Info;
        return (
          <div
            key={toast.id}
            role={toast.kind === 'error' ? 'alert' : 'status'}
            className={`toast-card toast-${toast.kind} ${toast.exiting ? 'exiting' : ''}`}
          >
            <span className="toast-icon">
              <Icon size={17} />
            </span>
            <div className="toast-body">
              <strong className="toast-title">{toast.title}</strong>
              {toast.detail && <p className="toast-detail">{toast.detail}</p>}
            </div>
            <button
              type="button"
              className="icon-btn toast-close"
              aria-label="关闭通知"
              onClick={() => onDismiss(toast.id)}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
