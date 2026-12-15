import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';
import { extractClientIp } from './rate-limit.js';

export function getNodeSocketIp(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
}

export function createNodeClientIpResolver(trustProxy: boolean): (c: Context) => string {
  return (c) =>
    extractClientIp(c.req.raw.headers, {
      trustMode: trustProxy ? 'proxy' : 'none',
      fallbackIp: getNodeSocketIp(c),
    });
}
