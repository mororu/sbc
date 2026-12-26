import { describe, expect, it, vi } from 'vitest';
import { placesIn, placesOf } from './postal-places.ts';

const answer = (...labels: string[]) => ({ results: labels.map((label) => ({ attrs: { label } })) });
const fetcher = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => Response.json(body, { status }));

describe('placesIn', () => {
	it('takes each name of exactly this postal code once', () => {
		const body = answer('<b>6204 - Sempach</b>', '<b>6204 - Sempach</b>', '<b>6205 - Eich</b>', 'Sempach');
		expect(placesIn(body, '6204')).toEqual(['Sempach']);
	});

	it('throws on an answer of another shape', () => {
		expect(() => placesIn({}, '6204')).toThrow();
	});
});

describe('placesOf', () => {
	it('asks once per postal code, sending only the code', async () => {
		const get = fetcher(answer('<b>1000 - Lausanne 25</b>', '<b>1000 - Lausanne 26</b>'));
		expect(await placesOf('1000', get)).toEqual(['Lausanne 25', 'Lausanne 26']);
		expect(await placesOf('1000', get)).toEqual(['Lausanne 25', 'Lausanne 26']);
		expect(get).toHaveBeenCalledOnce();
		expect(String(get.mock.calls[0][0])).toBe(
			'https://api3.geo.admin.ch/rest/services/api/SearchServer?searchText=1000&type=locations&origins=zipcode'
		);
	});

	it.each(['', '620', '62044', '0204', 'abcd', '6204/..'])('never asks for %j', async (code) => {
		const get = fetcher(answer());
		expect(await placesOf(code, get)).toEqual([]);
		expect(get).not.toHaveBeenCalled();
	});

	it('answers null when the service fails, and asks again next time', async () => {
		expect(await placesOf('6205', fetcher({}, 500))).toBeNull();
		expect(await placesOf('6205', fetcher('nonsense'))).toBeNull();
		expect(await placesOf('6205', vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')))).toBeNull();
		expect(await placesOf('6205', fetcher(answer('<b>6205 - Eich</b>')))).toEqual(['Eich']);
	});
});
