import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

/**
 * Toasts.
 *
 * Mutation results need somewhere to go. Inline alert boxes push the layout
 * around and the user has usually navigated by the time the request lands, so
 * fire-and-forget notifications live here.
 *
 * useToast() returns the imperatives pages actually call (	oast.success(...))
 * rather than exposing the list, so no page has to render a container.
 */
const ToastContext = createContext(null);

let nextId = 0;
const DEFAULT_DURATION = 4500;

// Imperative singleton so non-hook modules (and code written against 	oast.success(...))
// can notify without prop-drilling. Wired up by <ToastProvider>.
let sink = null;
const queue = [];
function emit(tone, message, options) {
  if (sink) return sink(tone, message, options);
  queue.push([tone, message, options]);
}
export const toast = {
  success: (message, options) => emit('success', message, options),
  error: (message, options) => emit('danger', message, options),
  warning: (message, options) => emit('warning', message, options),
  info: (message, options) => emit('info', message, options),
  dismiss: (id) => {
    if (sink?._dismiss) sink._dismiss(id);
  },
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const dismiss = useCallback((id) => {
    setToasts((current) => current.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const push = useCallback(
    (tone, message, { duration = DEFAULT_DURATION } = {}) => {
      const id = ++nextId;
      setToasts((current) => [...current, { id, tone, message }]);

      // Errors stay until dismissed: they usually contain something the user has
      // to act on, and a message that vanishes before it is read is worse than no
      // message.
      if (tone !== 'danger' && duration > 0) {
        timers.current.set(
          id,
          setTimeout(() => dismiss(id), duration),
        );
      }
      return id;
    },
    [dismiss],
  );

  useEffect(() => {
    sink = push;
    sink._dismiss = dismiss;
    while (queue.length) {
      const [tone, message, options] = queue.shift();
      // eslint-disable-next-line react-hooks/set-state-in-effect -- flush queued imperative toasts once on mount/sink change
      push(tone, message, options);
    }
    return () => {
      if (sink === push) sink = null;
    };
  }, [push, dismiss]);

  const api = useMemo(
    () => ({
      success: (message, options) => push('success', message, options),
      error: (message, options) => push('danger', message, options),
      warning: (message, options) => push('warning', message, options),
      info: (message, options) => push('info', message, options),
      dismiss,
    }),
    [push, dismiss],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((item) => (
          <div key={item.id} className={'toast toast-' + item.tone}>
            <p>{item.message}</p>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => dismiss(item.id)}
              aria-label="Dismiss notification"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside a <ToastProvider>.');
  return context;
}
