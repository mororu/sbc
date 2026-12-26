// GET `/places/{postalCode}`: the place names of a Swiss postal code, for the booking form to fill in.
import { json } from '@sveltejs/kit';
import { placesOf } from '#lib/server/postal-places.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
	const places = await placesOf(params.postalCode);
	// A failed lookup is not an error for the guest, but must not be remembered.
	return json({ places: places ?? [] }, { headers: { 'cache-control': places ? 'public, max-age=86400' : 'no-store' } });
};
