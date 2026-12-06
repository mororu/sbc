// A permanent redirect from one of the app's old content paths to the website's page (see
// src/lib/content/website.ts), for links in older emails and bookmarks.
import { redirect, type RequestHandler } from '@sveltejs/kit';
import { WEBSITE, type WebsitePage } from '#lib/content/website.ts';

export const websiteRedirect =
	(id: WebsitePage): RequestHandler =>
	() =>
		redirect(308, WEBSITE[id], { external: true });
