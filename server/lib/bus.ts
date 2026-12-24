// Pushes live updates to open browser tabs.
import type { Response } from 'express';

const clients = new Set<Response>();
export function subscribe(res: Response) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write(': hello\n\n');
  clients.add(res);
  const beat = setInterval(() => res.write(': beat\n\n'), 25000);
  res.on('close', () => { clearInterval(beat); clients.delete(res); });
}
export function emit(type: string, data: unknown = {}) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) c.write(msg);
}
