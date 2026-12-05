import { describe, expect, it } from 'vitest';
import { envGaps, parseEnv } from './env-parse.ts';

const devMinimal = {
	DATABASE_PATH: './data/test.sqlite',
	GUEST_KEY_SECRET: 'test-only-secret'
};

const prodSecret = { GUEST_KEY_SECRET: 'a'.repeat(32) };

const smtp = {
	SMTP_HOST: 'mail.example.test',
	SMTP_PORT: '587',
	SMTP_USER: 'user',
	SMTP_PASS: 'pass',
	MAIL_FROM: 'Sauna <test@example.test>'
};

describe('parseEnv', () => {
	it('loads a minimal development env and uses the local mail sink', () => {
		const env = parseEnv(devMinimal, 'development');
		expect(env).toEqual({
			production: false,
			databasePath: './data/test.sqlite',
			guestKeySecret: 'test-only-secret',
			mailTransport: 'sink',
			smtp: null,
			devNow: null
		});
	});

	it('treats an unset NODE_ENV as development', () => {
		expect(parseEnv(devMinimal, undefined).mailTransport).toBe('sink');
	});

	it('keeps the local sink in development even with SMTP values present', () => {
		const env = parseEnv({ ...devMinimal, ...smtp }, 'development');
		expect(env.mailTransport).toBe('sink');
		expect(env.smtp).toBeNull();
	});

	it('loads a complete production env with SMTP', () => {
		const env = parseEnv({ ...devMinimal, ...smtp, ...prodSecret }, 'production');
		expect(env.production).toBe(true);
		expect(env.mailTransport).toBe('smtp');
		expect(env.smtp).toEqual({
			host: 'mail.example.test',
			port: 587,
			user: 'user',
			pass: 'pass',
			from: 'Sauna <test@example.test>'
		});
	});

	it('fails in production when a variable is missing, naming it', () => {
		const { GUEST_KEY_SECRET: _omit, ...rest } = { ...devMinimal, ...smtp };
		expect(() => parseEnv(rest, 'production')).toThrow(/GUEST_KEY_SECRET/);
	});

	it('names every missing variable in production', () => {
		expect(() => parseEnv(devMinimal, 'production')).toThrow(
			'SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM'
		);
	});

	it('treats blank values as missing', () => {
		expect(() => parseEnv({ ...devMinimal, GUEST_KEY_SECRET: '  ' }, 'development')).toThrow(
			/GUEST_KEY_SECRET/
		);
	});

	it.each(['development', 'production'])('fails without DATABASE_PATH in %s', (nodeEnv) => {
		const { DATABASE_PATH: _omit, ...rest } = { ...devMinimal, ...smtp };
		expect(() => parseEnv(rest, nodeEnv)).toThrow(/DATABASE_PATH/);
	});

	it.each(['abc', '0', '70000', '587.5', '0x24B', '5.87e2'])(
		'rejects SMTP_PORT %s in production',
		(port) => {
			expect(() =>
				parseEnv({ ...devMinimal, ...smtp, ...prodSecret, SMTP_PORT: port }, 'production')
			).toThrow(/SMTP_PORT/);
		}
	);

	it.each([
		['the .env.example value', 'dev-only-not-for-production-0b7f3c9a-long-enough'],
		['a short value', 'too-short']
	])('rejects %s as GUEST_KEY_SECRET in production', (_label, secret) => {
		expect(() =>
			parseEnv({ ...devMinimal, ...smtp, GUEST_KEY_SECRET: secret }, 'production')
		).toThrow(/GUEST_KEY_SECRET/);
	});

	it('reads DEV_NOW in development as canonical instant text', () => {
		expect(parseEnv({ ...devMinimal, DEV_NOW: '2027-01-12T09:00Z' }, 'development').devNow).toBe(
			'2027-01-12T09:00:00Z'
		);
		expect(parseEnv({ ...devMinimal, DEV_NOW: '2027-01-12T10:00:00+01:00' }, undefined).devNow).toBe(
			'2027-01-12T09:00:00Z'
		);
	});

	it.each(['2027-01-12', 'tomorrow', '2027-01-12T09:00:00'])('rejects DEV_NOW %s', (devNow) => {
		expect(() => parseEnv({ ...devMinimal, DEV_NOW: devNow }, 'development')).toThrow(/DEV_NOW/);
	});

	it('refuses DEV_NOW in production', () => {
		expect(() =>
			parseEnv(
				{ ...devMinimal, ...smtp, ...prodSecret, DEV_NOW: '2027-01-12T09:00:00Z' },
				'production'
			)
		).toThrow(/DEV_NOW/);
	});

	it('ignores a blank DEV_NOW', () => {
		expect(parseEnv({ ...devMinimal, DEV_NOW: ' ' }, 'development').devNow).toBeNull();
	});
});

describe('envGaps (Story 5.5)', () => {
	const prod = { DATABASE_PATH: '/data/app.sqlite', ...prodSecret, ...smtp };

	it('is empty for a complete production env and outside production', () => {
		expect(envGaps(prod, 'production')).toEqual([]);
		expect(envGaps({ GUEST_KEY_SECRET: 'dev-only-x' }, 'development')).toEqual([]);
		expect(envGaps({}, undefined)).toEqual([]);
	});

	it('Production env: the dev secret and each missing SMTP value are named, never their values', () => {
		const gaps = envGaps({ ...prod, GUEST_KEY_SECRET: 'dev-only-change-me-please-0123456789', SMTP_PASS: ' ', MAIL_FROM: undefined }, 'production');
		expect(gaps).toEqual([
			{ name: 'SMTP_PASS', problem: 'missing' },
			{ name: 'MAIL_FROM', problem: 'missing' },
			{ name: 'GUEST_KEY_SECRET', problem: 'dev_value' }
		]);
		expect(JSON.stringify(gaps)).not.toContain('dev-only-');
	});

	it('flags what parseEnv refuses: a short secret, a port that is no port, DEV_NOW set; never the values', () => {
		const source = { ...prod, GUEST_KEY_SECRET: 'short-but-real-secret', SMTP_PORT: '70000', DEV_NOW: '2027-01-12T09:00:00Z' };
		const gaps = envGaps(source, 'production');
		expect(gaps).toEqual([
			{ name: 'SMTP_PORT', problem: 'invalid' },
			{ name: 'GUEST_KEY_SECRET', problem: 'invalid' },
			{ name: 'DEV_NOW', problem: 'not_allowed' }
		]);
		expect(() => parseEnv(source, 'production')).toThrow();
		for (const value of ['short-but-real-secret', '70000', '2027-01-12']) expect(JSON.stringify(gaps)).not.toContain(value);
		for (const port of ['0', 'abc', '587x', '65536']) expect(envGaps({ ...prod, SMTP_PORT: port }, 'production')).toEqual([{ name: 'SMTP_PORT', problem: 'invalid' }]);
		expect(envGaps({ ...prod, SMTP_PORT: '65535', GUEST_KEY_SECRET: 'b'.repeat(32) }, 'production')).toEqual([]);
	});

	it('names every value when the production env is empty', () => {
		expect(envGaps({}, 'production').map((g) => g.name)).toEqual(['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'GUEST_KEY_SECRET']);
	});
});
