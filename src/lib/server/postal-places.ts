// The place names of a Swiss (or Liechtenstein) postal code, from the federal geoportal's public search
// service (swisstopo, api3.geo.admin.ch: free, no key). The server asks, never the guest's browser: the
// CSP allows no other host, and swisstopo sees only the four digits, not who typed them. Only a
// convenience: on any problem the answer is empty and the guest types the place.
const SEARCH_URL = 'https://api3.geo.admin.ch/rest/services/api/SearchServer';
const TIMEOUT_MS = 3000;

/** Four digits, not starting with 0. */
export const SWISS_POSTAL_CODE = /^[1-9]\d{3}$/;

/** Answers by postal code, unknown codes included. At most 9000 short entries, so it needs no limit. */
const cache = new Map<string, string[]>();

/** The names in the service's answer that belong to exactly `postalCode` ("<b>6204 - Sempach</b>"). */
export function placesIn(answer: unknown, postalCode: string): string[] {
	const results = (answer as { results?: unknown } | null)?.results;
	if (!Array.isArray(results)) throw new Error('unexpected answer');
	const names = results.flatMap((result: { attrs?: { label?: unknown } } | null) => {
		const label = String(result?.attrs?.label ?? '').replace(/<[^>]*>/g, '');
		const match = /^(\d{4}) - (.+)$/.exec(label);
		return match?.[1] === postalCode ? [match[2].trim()] : [];
	});
	return [...new Set(names)];
}

/** The places of `postalCode`; `[]` for an unknown one, null when the service did not answer usefully. */
export async function placesOf(postalCode: string, fetcher: typeof fetch = fetch): Promise<string[] | null> {
	if (!SWISS_POSTAL_CODE.test(postalCode)) return [];
	const known = cache.get(postalCode);
	if (known) return known;
	try {
		const query = new URLSearchParams({ searchText: postalCode, type: 'locations', origins: 'zipcode' });
		const response = await fetcher(`${SEARCH_URL}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
		if (!response.ok) return null;
		const places = placesIn(await response.json(), postalCode);
		cache.set(postalCode, places);
		return places;
	} catch {
		return null;
	}
}
