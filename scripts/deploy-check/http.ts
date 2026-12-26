// `npm run deploy:check`: the visitors' side. `clientProgram` is run with Node inside a client container,
// so a request comes from that container's own address; the flows work over any `Send`.

export type Request = {
	url: string;
	method?: string;
	headers?: Record<string, string>;
	/** Sent as a form. */
	form?: Record<string, string>;
	/** Connect here instead of resolving the URL's host. */
	connect?: { host: string; port: number };
};
export type Response = { status: number; headers: Record<string, string | string[] | undefined>; body: string } | { status: 0; error: string; headers: Record<string, never>; body: '' };

/** Sends the requests of one visitor: one after the other, or all at once. */
export type Send = (requests: Request[], options?: { parallel?: boolean }) => Promise<Response[]>;

export const ORIGIN = 'https://buchen.luegiseesauna.ch';

/** A self-contained program that sends `requests` and prints the responses as JSON. `ca` is trusted in addition. */
export function clientProgram(requests: Request[], { parallel = false, ca }: { parallel?: boolean; ca?: string } = {}): string {
	return `
import http from 'node:http';
import https from 'node:https';
import { rootCertificates } from 'node:tls';
const { requests, parallel, ca } = ${JSON.stringify({ requests, parallel, ca })};
const send = (r) => new Promise((resolve) => {
	const url = new URL(r.url);
	const body = r.form ? new URLSearchParams(r.form).toString() : undefined;
	const lib = url.protocol === 'https:' ? https : http;
	const req = lib.request(url, {
		method: r.method ?? (body === undefined ? 'GET' : 'POST'),
		...(r.connect ? { hostname: r.connect.host, port: r.connect.port } : {}),
		...(ca && lib === https ? { ca: [...rootCertificates, ca] } : {}),
		headers: {
			host: url.host,
			accept: 'text/html',
			...(body === undefined ? {} : { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) }),
			...r.headers
		},
		agent: false,
		timeout: 20000
	}, (res) => {
		res.setEncoding('utf8');
		let text = '';
		res.on('data', (c) => (text += c));
		res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text }));
		res.on('error', (e) => resolve({ status: 0, error: String(e), headers: {}, body: '' }));
	});
	req.on('timeout', () => req.destroy(new Error('timeout')));
	req.on('error', (e) => resolve({ status: 0, error: String(e), headers: {}, body: '' }));
	req.end(body);
});
const out = [];
if (parallel) out.push(...(await Promise.all(requests.map(send))));
else for (const r of requests) out.push(await send(r));
process.stdout.write(JSON.stringify(out));
`;
}

export const signInRequest = (password: string, extra: Partial<Request> = {}): Request => ({
	url: `${ORIGIN}/admin/login`,
	form: { username: 'admin', password, to: '/admin' },
	...extra,
	headers: { origin: ORIGIN, ...extra.headers }
});

const unescape = (text: string) => text.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

const hidden = (html: string, name: string): string => {
	const value = new RegExp(`<input type="hidden" name="${name}" value="([^"]*)"`).exec(html)?.[1];
	if (value === undefined) throw new Error(`The booking form has no ${name}`);
	return unescape(value);
};

export type Contact = { firstName: string; lastName: string; street: string; postalCode: string; city: string; email: string; mobile: string };

/** Books the first start time offered from today on, as a guest's browser would. Returns the confirmation's path. */
export async function book(send: Send, contact: Contact, adapt: (request: Request) => Request = (r) => r): Promise<string> {
	const get = async (path: string) => {
		const [response] = await send([adapt({ url: `${ORIGIN}${path}` })]);
		if (response.status !== 200) throw new Error(`GET ${path}: ${response.status} ${'error' in response ? response.error : ''}`);
		return response.body;
	};
	let form: string | undefined;
	for (let day = 0; day < 5 && !form; day++) {
		const date = new Date(Date.now() + day * 86_400_000).toISOString().slice(0, 10);
		// A day that cannot be chosen redirects.
		const [page] = await send([adapt({ url: `${ORIGIN}/day/${date}` })]);
		if (page.status !== 200 && page.status !== 302) throw new Error(`GET /day/${date}: ${page.status} ${'error' in page ? page.error : ''}`);
		form = /href="(\/book\/[^"]+)"/.exec(page.body)?.[1];
	}
	if (!form) throw new Error('No start time is offered in the next five days');
	form = unescape(form);
	const html = await get(form);
	const [answer] = await send([
		adapt({
			url: `${ORIGIN}${form}`,
			form: { ...contact, adult: 'on', privacy: 'on', terms: 'on', duration: '60', submitToken: hidden(html, 'submitToken'), notice: hidden(html, 'notice') },
			headers: { origin: ORIGIN }
		})
	]);
	const location = String(answer.headers.location ?? '');
	if (answer.status !== 303 || !location.startsWith('/booked/')) throw new Error(`Booking failed: ${answer.status} ${location}`);
	return location;
}
