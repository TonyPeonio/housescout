// Stands in for Express, so server/api.ts answers the pages without a server. Requests and answers are copied, as they would be over a wire.
export type Request = any; export type Response = any; export type NextFunction = (e?: unknown) => void;
type Handler = (...a: any[]) => unknown;

export interface Answer { status: number; json?: any; text?: string }
const copy = (v: any) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export const json = () => null;
export function Router() {
  const routes: { method: string; re: RegExp; keys: string[]; fn: Handler }[] = [];
  let onError: Handler | null = null;
  const add = (method: string) => (path: string, fn: Handler) => { const keys: string[] = []; routes.push({ method, keys, fn, re: new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$') }); };
  return {
    get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE'),
    use(fn: Handler | null) { if (fn?.length === 4) onError = fn; },
    handle(method: string, url: string, body?: unknown): Promise<Answer> {
      return new Promise((done) => {
        const [path, qs] = url.split('?'), r = routes.find((x) => x.method === method && x.re.test(path));
        if (!r) return done({ status: 404, json: { error: 'Not found' } });
        const m = r.re.exec(path)!, params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        let status = 200;
        const res: any = {
          headersSent: false, setHeader: () => res, type: () => res, attachment: () => res,
          status(n: number) { status = n; return res; },
          json(v: unknown) { res.headersSent = true; done({ status, json: copy(v) }); return res; },
          send(v: string) { res.headersSent = true; done({ status, text: v }); return res; },
        };
        const req = { params, query: Object.fromEntries(new URLSearchParams(qs)), body: copy(body) ?? {}, headers: {} };
        void r.fn(req, res, (e: unknown) => { if (onError) onError(e, req, res, () => {}); else done({ status: 500, json: { error: String(e) } }); });
      });
    },
  };
}
