import { describe, expect, it } from 'vitest';
import { clientNetwork } from './client-network.ts';

describe('clientNetwork', () => {
	it.each([
		['192.0.2.7', '192.0.2.7'],
		['::ffff:192.0.2.7', '192.0.2.7'],
		['::ffff:c000:207', '192.0.2.7'],
		['2001:db8:1:2ff:aaaa:bbbb:cccc:dddd', '2001:db8:1:200::/56'],
		['2001:DB8:1:201::1', '2001:db8:1:200::/56'],
		['2001:db8:1:300::1', '2001:db8:1:300::/56'],
		['2001:db8::1', '2001:db8:0:0::/56'],
		['::1', '0:0:0:0::/56'],
		['fe80::1%eth0', 'fe80:0:0:0::/56'],
		['unknown', 'unknown']
	])('%s → %s', (address, network) => {
		expect(clientNetwork(address)).toBe(network);
	});
});
