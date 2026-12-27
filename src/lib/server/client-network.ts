// The network a client address belongs to: what the sign-in and booking limits count by. One IPv6
// connection has at least 2^64 addresses and may use a new one for every request, so a limit per
// address would not hold it. Swiss providers hand out a /56 or a /48 per connection: a /56 is counted.
import { isIPv4, isIPv6 } from 'node:net';

/** The eight 16-bit groups of a valid IPv6 address without a zone. */
function groups(address: string): number[] {
	// An embedded IPv4 tail ("::ffff:192.0.2.1") as two groups.
	const plain = address.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) =>
		[Number(a) * 256 + Number(b), Number(c) * 256 + Number(d)].map((n) => n.toString(16)).join(':')
	);
	const [head, tail] = plain.split('::').map((part) => (part === '' ? [] : part.split(':').map((g) => parseInt(g, 16))));
	if (tail === undefined) return head;
	return [...head, ...Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

/**
 * An IPv4 address as it is, also when written as IPv4-mapped IPv6; an IPv6 address as its /56
 * ("2001:db8:1:200::/56"). Anything else is returned unchanged.
 */
export function clientNetwork(address: string): string {
	const bare = address.trim().replace(/%.*$/, '');
	if (isIPv4(bare) || !isIPv6(bare)) return bare;
	const g = groups(bare);
	if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) {
		return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff].join('.');
	}
	return `${[g[0], g[1], g[2], g[3] & 0xff00].map((n) => n.toString(16)).join(':')}::/56`;
}
