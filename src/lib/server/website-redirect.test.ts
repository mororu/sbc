import { isRedirect } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { GET as imprint } from '../../routes/(guest)/imprint/+server.ts';
import { GET as info } from '../../routes/(guest)/info/+server.ts';
import { GET as privacy } from '../../routes/(guest)/privacy/+server.ts';

const target = (handler: typeof info) => {
	try {
		handler({} as never);
	} catch (thrown) {
		if (isRedirect(thrown)) return [thrown.status, thrown.location];
		throw thrown;
	}
	throw new Error('no redirect');
};

describe('old content paths', () => {
	it.each([
		['/info', info, 'https://luegiseesauna.ch/#ablauf'],
		['/privacy', privacy, 'https://luegiseesauna.ch/datenschutz.html'],
		['/imprint', imprint, 'https://luegiseesauna.ch/impressum.html']
	])('%s redirects permanently to the website', (_, handler, location) => {
		expect(target(handler)).toEqual([308, location]);
	});
});
