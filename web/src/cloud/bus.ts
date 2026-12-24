// Stands in for server/lib/bus.ts: live updates go straight to the pages.
type Fn = (type: string, data: any) => void;
const fns = new Set<Fn>();
export const listen = (f: Fn) => { fns.add(f); };
export const subscribe = () => {};
export function emit(type: string, data: unknown = {}) { queueMicrotask(() => fns.forEach((f) => f(type, data))); }
