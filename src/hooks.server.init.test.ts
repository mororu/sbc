// `init` migrates, then starts the outbox worker, except while SvelteKit builds (Story 2.1). On
// adapter-node's shutdown event the worker stops, the database closes and the process exits (Story 5.1).
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ building: false }));
const calls = vi.hoisted(() => ({
	startWorker: vi.fn(() => true),
	stopWorker: vi.fn(() => Promise.resolve()),
	applyMigrations: vi.fn(),
	closeDb: vi.fn()
}));

vi.mock('$app/env', () => ({
	get building() {
		return env.building;
	}
}));
vi.mock('#lib/server/worker/index.ts', () => ({ startWorker: calls.startWorker, stopWorker: calls.stopWorker }));
vi.mock('#lib/server/db/index.ts', () => ({ closeDb: calls.closeDb }));
vi.mock('#lib/server/db/migrate.ts', () => ({ applyMigrations: calls.applyMigrations }));

const { init, WORKER_STOP_DEADLINE_MS } = await import('./hooks.server.ts');

beforeEach(() => {
	vi.clearAllMocks();
	env.building = false;
});

const SHUTDOWN = 'sveltekit:shutdown';
const SIGNALS = ['SIGTERM', 'SIGINT'] as const;
const before = { SIGTERM: process.listeners('SIGTERM'), SIGINT: process.listeners('SIGINT') };

afterEach(() => {
	process.removeAllListeners(SHUTDOWN);
	// Only the listeners of the test: vitest has its own.
	for (const signal of SIGNALS) {
		for (const listener of process.listeners(signal)) if (!before[signal].includes(listener)) process.removeListener(signal, listener);
	}
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('init', () => {
	it('applies migrations and starts the worker when not building', async () => {
		env.building = false;
		await init();
		expect(calls.applyMigrations).toHaveBeenCalledOnce();
		expect(calls.startWorker).toHaveBeenCalledOnce();
	});

	it('does not start the worker while building', async () => {
		env.building = true;
		await init();
		expect(calls.applyMigrations).toHaveBeenCalledOnce();
		expect(calls.startWorker).not.toHaveBeenCalled();
	});
});

describe('shutdown', () => {
	const order = () => {
		const steps: string[] = [];
		calls.closeDb.mockReset();
		calls.closeDb.mockImplementation(() => void steps.push('close'));
		vi.spyOn(process, 'exit').mockImplementation(((code: number) => void steps.push(`exit ${code}`)) as never);
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		return { steps, error };
	};
	/** A signal as the process gets it, with adapter-node listening too unless `alone`. */
	const signal = (name: (typeof SIGNALS)[number], { alone = false } = {}) => {
		const adapter = () => {};
		const others = before[name];
		for (const other of others) process.removeListener(name, other as never);
		if (!alone) process.on(name, adapter);
		process.emit(name, name);
		process.removeListener(name, adapter);
		for (const other of others) process.on(name, other as never);
	};
	/** What adapter-node does once its last request is answered. */
	const drained = () => process.emit(SHUTDOWN as never, 'SIGTERM' as never);
	const settle = () => new Promise((resolve) => setImmediate(resolve));

	it.each(SIGNALS)('%s stops the worker at once; the database stays open until the requests are answered', async (name) => {
		const { steps } = order();
		await init();
		signal(name);
		expect(calls.stopWorker).toHaveBeenCalledOnce();
		await settle();
		expect(steps).toEqual([]);
		drained();
		await vi.waitFor(() => expect(steps).toEqual(['close', 'exit 0']));
		expect(calls.stopWorker).toHaveBeenCalledOnce();
	});

	it('waits for the worker, then closes the database, then exits', async () => {
		const { steps } = order();
		let ended = () => {};
		calls.stopWorker.mockImplementationOnce(() => new Promise((resolve) => (ended = resolve)));
		await init();
		drained();
		await settle();
		expect(calls.stopWorker).toHaveBeenCalledOnce();
		expect(steps).toEqual([]);
		ended();
		await vi.waitFor(() => expect(steps).toEqual(['close', 'exit 0']));
	});

	it('gives up on a send that hangs, counted from the signal, and still closes the database', async () => {
		vi.useFakeTimers();
		const { steps } = order();
		calls.stopWorker.mockImplementationOnce(() => new Promise(() => {}));
		await init();
		signal('SIGTERM');
		await vi.advanceTimersByTimeAsync(10_000);
		drained();
		await vi.advanceTimersByTimeAsync(WORKER_STOP_DEADLINE_MS - 10_000 - 1);
		expect(steps).toEqual([]);
		await vi.advanceTimersByTimeAsync(1);
		expect(steps).toEqual(['close', 'exit 0']);
	});

	it('does not wait again when the requests took longer than the deadline', async () => {
		vi.useFakeTimers();
		const { steps } = order();
		calls.stopWorker.mockImplementationOnce(() => new Promise(() => {}));
		await init();
		signal('SIGTERM');
		await vi.advanceTimersByTimeAsync(WORKER_STOP_DEADLINE_MS + 3000);
		expect(steps).toEqual([]);
		drained();
		await vi.advanceTimersByTimeAsync(0);
		expect(steps).toEqual(['close', 'exit 0']);
	});

	it('closes the database and exits with an error when the worker rejects, even before the requests are answered', async () => {
		const { steps, error } = order();
		const unhandled = vi.fn();
		process.on('unhandledRejection', unhandled);
		calls.stopWorker.mockImplementationOnce(() => Promise.reject(new Error('lena@example.ch')));
		await init();
		signal('SIGTERM');
		await settle();
		await settle();
		drained();
		await vi.waitFor(() => expect(steps).toEqual(['close', 'exit 1']));
		process.removeListener('unhandledRejection', unhandled);
		expect(unhandled).not.toHaveBeenCalled();
		expect(error.mock.calls).toEqual([['[shutdown] the worker did not stop cleanly']]);
	});

	it('exits with an error when the database does not close, and does not log why', async () => {
		const { steps, error } = order();
		calls.closeDb.mockImplementation(() => {
			throw new Error('lena@example.ch');
		});
		await init();
		drained();
		await vi.waitFor(() => expect(steps).toEqual(['exit 1']));
		expect(error.mock.calls).toEqual([['[shutdown] the database was not closed cleanly']]);
	});

	it.each(SIGNALS)('%s ends the process by itself when no server handles it, and only once', async (name) => {
		const { steps } = order();
		await init();
		signal(name, { alone: true });
		// Called twice, it must not close twice.
		if (name === 'SIGINT') drained();
		await vi.waitFor(() => expect(steps).toEqual(['close', 'exit 0']));
		await settle();
		expect(steps).toHaveLength(2);
	});

	it('listens once per process, and not at all while building', async () => {
		const counts = () => [process.listenerCount(SHUTDOWN), ...SIGNALS.map((name) => process.listenerCount(name) - before[name].length)];
		env.building = true;
		await init();
		expect(counts()).toEqual([0, 0, 0]);
		env.building = false;
		await init();
		calls.startWorker.mockReturnValueOnce(false);
		await init();
		expect(counts()).toEqual([1, 1, 1]);
	});

	it('fits into the grace period of docker-compose.yml', async () => {
		const { BUSY_TIMEOUT_MS } = await vi.importActual<typeof import('#lib/server/db/index.ts')>('#lib/server/db/index.ts');
		const compose = readFileSync('docker-compose.yml', 'utf8');
		const requests = Number(/^ {6}SHUTDOWN_TIMEOUT: "(\d+)"$/m.exec(compose)?.[1]) * 1000;
		const grace = Number(/^ {4}stop_grace_period: (\d+)s$/m.exec(compose)?.[1]) * 1000;
		expect(requests).toBeGreaterThan(0);
		const worst = Math.max(requests + BUSY_TIMEOUT_MS, WORKER_STOP_DEADLINE_MS) + 2 * BUSY_TIMEOUT_MS;
		expect(worst + 3000).toBeLessThanOrEqual(grace);
	});
});
