import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";

type SelectionListener = (active: boolean) => void;

class ActiveThreadStore {
  constructor(public id: string | null) {}
  private listeners = new Map<string, Set<SelectionListener>>();

  select(id: string | null) {
    if (id === this.id) return;
    const previous = this.id;
    this.id = id;
    if (previous !== null)
      this.listeners.get(previous)?.forEach((notify) => notify(false));
    if (id !== null) this.listeners.get(id)?.forEach((notify) => notify(true));
  }

  subscribe(id: string, notify: SelectionListener) {
    const listeners = this.listeners.get(id) ?? new Set<SelectionListener>();
    notify(this.id === id);
    this.listeners.set(id, listeners);
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
      if (!listeners.size) this.listeners.delete(id);
    };
  }
}

const ActiveThread = createContext<ActiveThreadStore | null>(null);

export function ActiveThreadProvider({
  id,
  children,
}: {
  id: string | null;
  children: ReactNode;
}) {
  const [store] = useState(() => new ActiveThreadStore(id));
  useLayoutEffect(() => store.select(id), [store, id]);
  return (
    <ActiveThread.Provider value={store}>{children}</ActiveThread.Provider>
  );
}

export function useIsActiveThread(id: string): boolean {
  const store = useContext(ActiveThread);
  if (!store) throw new Error("Missing ActiveThreadProvider");
  const [active, setActive] = useState(() => store.id === id);
  // Subscribe during commit so even a copy mounted by this navigation receives
  // the provider's layout-effect update before paint.
  useLayoutEffect(() => store.subscribe(id, setActive), [store, id]);
  return active;
}
