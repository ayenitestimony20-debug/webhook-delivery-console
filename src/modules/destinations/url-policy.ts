import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

export interface ResolvedAddress {
  address: string;
  family: number;
}

export interface AddressResolver {
  (hostname: string): Promise<ResolvedAddress[]>;
}

const blockedIpv4Ranges: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4]
];

const blockedIpv6Ranges: Array<[string, number]> = [
  ['::', 128],
  ['::1', 128],
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
  ['5f00::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8]
];

function ipv4ToNumber(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map(Number);
  if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return (((octets[0]! << 24) >>> 0) + (octets[1]! << 16) + (octets[2]! << 8) + octets[3]!) >>> 0;
}

function inIpv4Range(address: string, network: string, prefixLength: number): boolean {
  const ipValue = ipv4ToNumber(address);
  const networkValue = ipv4ToNumber(network);
  if (ipValue === null || networkValue === null) return true;
  const mask = prefixLength === 0 ? 0 : (0xffffffff << (32 - prefixLength)) >>> 0;
  return (ipValue & mask) === (networkValue & mask);
}

function ipv6ToBigInt(address: string): bigint | null {
  let value = address.toLowerCase();
  if (value.includes('%')) return null;

  if (value.includes('.')) {
    const splitAt = value.lastIndexOf(':');
    const ipv4 = ipv4ToNumber(value.slice(splitAt + 1));
    if (ipv4 === null) return null;
    const high = ((ipv4 >>> 16) & 0xffff).toString(16);
    const low = (ipv4 & 0xffff).toString(16);
    value = `${value.slice(0, splitAt)}:${high}:${low}`;
  }

  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;

  const groups = [...left, ...Array(missing).fill('0'), ...right];
  if (groups.length !== 8 || groups.some((part) => !/^[a-f0-9]{1,4}$/.test(part))) return null;
  return groups.reduce((result, part) => (result << 16n) | BigInt(`0x${part}`), 0n);
}

function inIpv6Range(address: string, network: string, prefixLength: number): boolean {
  const ipValue = ipv6ToBigInt(address);
  const networkValue = ipv6ToBigInt(network);
  if (ipValue === null || networkValue === null) return true;
  const shift = 128n - BigInt(prefixLength);
  return (ipValue >> shift) === (networkValue >> shift);
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    return !blockedIpv4Ranges.some(([network, prefix]) => inIpv4Range(address, network, prefix));
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    const firstGroup = normalized.split(':')[0] ?? '';
    const firstValue = firstGroup.length ? Number.parseInt(firstGroup, 16) : 0;
    const isGlobalUnicast = firstValue >= 0x2000 && firstValue <= 0x3fff;
    return isGlobalUnicast && !blockedIpv6Ranges.some(([network, prefix]) => inIpv6Range(normalized, network, prefix));
  }
  return false;
}

export function parseDestinationUrl(rawUrl: string, allowLocalDevelopment = false): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Destination must be a valid absolute URL.');
  }

  if (rawUrl.includes('\\') || /[\u0000-\u0020]/.test(rawUrl)) {
    throw new Error('Destination URL contains invalid characters.');
  }
  if (url.username || url.password || url.hash) {
    throw new Error('Destination URLs cannot contain credentials or fragments.');
  }

  const isLocalHost = url.hostname.toLowerCase() === 'localhost';
  if (allowLocalDevelopment && isLocalHost && url.protocol === 'http:') return url;

  if (url.protocol !== 'https:') throw new Error('Webhook destinations must use HTTPS.');
  if (url.port && url.port !== '443') throw new Error('Only the standard HTTPS port is allowed.');
  if (isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0) throw new Error('IP-literal destinations are not allowed.');
  if (url.hostname.endsWith('.localhost') || url.hostname.endsWith('.local') || url.hostname.endsWith('.internal')) {
    throw new Error('Local and internal hostnames are not allowed.');
  }

  return url;
}

const systemResolver: AddressResolver = async (hostname) => {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => ({ address: record.address, family: record.family }));
};

export async function resolvePublicDestination(
  rawUrl: string,
  resolver: AddressResolver = systemResolver
): Promise<{ url: URL; addresses: ResolvedAddress[] }> {
  const url = parseDestinationUrl(rawUrl);
  const addresses = await resolver(url.hostname);
  if (addresses.length === 0 || addresses.some((record) => record.family !== isIP(record.address) || !isPublicAddress(record.address))) {
    throw new Error('Destination resolves to a non-public network address.');
  }
  return { url, addresses };
}
