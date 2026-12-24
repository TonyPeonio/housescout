/** Outgoing mail servers of common providers, so an address and an app password are usually all it takes. */
const SERVERS: Record<string, [string, number]> = {
  'gmail.com': ['smtp.gmail.com', 465], 'googlemail.com': ['smtp.gmail.com', 465],
  'yahoo.com': ['smtp.mail.yahoo.com', 465], 'ymail.com': ['smtp.mail.yahoo.com', 465], 'aol.com': ['smtp.aol.com', 465],
  'icloud.com': ['smtp.mail.me.com', 587], 'me.com': ['smtp.mail.me.com', 587], 'mac.com': ['smtp.mail.me.com', 587],
  'fastmail.com': ['smtp.fastmail.com', 465], 'zoho.com': ['smtp.zoho.com', 465], 'gmx.com': ['mail.gmx.com', 587],
};
export function mailServer(address: string): { host: string; port: number } | null {
  const s = SERVERS[address.split('@')[1]?.trim().toLowerCase() ?? ''];
  return s ? { host: s[0], port: s[1] } : null;
}
