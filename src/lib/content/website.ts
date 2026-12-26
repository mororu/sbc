// The website's pages the app links to instead of pages of its own (decided 2026-12-06): "So
// funktioniert's", the privacy statement and the imprint live on luegiseesauna.ch, in German only.
// The app's old paths `/info`, `/privacy` and `/imprint` redirect there.
export const WEBSITE = {
	info: 'https://luegiseesauna.ch/#ablauf',
	privacy: 'https://luegiseesauna.ch/datenschutz.html',
	terms: 'https://luegiseesauna.ch/agb.html',
	imprint: 'https://luegiseesauna.ch/impressum.html'
} as const;

export type WebsitePage = keyof typeof WEBSITE;

/** The booking app's own origin in production (vite.config.ts), for the links in emails. */
export const BOOKING_ORIGIN = 'https://buchen.luegiseesauna.ch';
