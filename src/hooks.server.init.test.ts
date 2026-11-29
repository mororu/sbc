// `init` migrates, then starts the outbox worker, except while SvelteKit builds (Story 2.1). On
// adapter-node's shutdown event the worker stops, the database closes and the process exits (Story 5.1).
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

const { init, WORKER_STOP_TIMEOUT_MS } = await import('./hooks.server.ts');

beforeEach(() => {
	vi.clearAllMocks();
	env.building = false;
});

const SHUTDOWN = 'sveltekit:shutdown';

afterEach(() => {
	process.removeAllListeners(SHUTDOWN);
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
		calls.closeDb.mockImplementationOnce(() => void steps.push('close'));
		const exit = vi.spyOn(process, 'exit').mockImplementation(((code: number) => void steps.push(`exit ${code}`)) as never);
		return { steps, exit };
	};
	/** What adapter-node does once its last request is answered. */
	const stop = () => process.emit(SHUTDOWN as never, 'SIGTERM' as never);

	it('waits for the worker, then closes the database, then exits', async () => {
		const { steps } = order();
		let ended = () => {};
		calls.stopWorker.mockImplementationOnce(() => new Promise((resolve) => (ended = resolve)));
		await init();
		stop();
		await new Promise((resolve) => setImmediate(resolve));
		expect(calls.stopWorker).toHaveBeenCalledOnce();
		expect(steps).toEqual([]);
		ended();
		await vi.waitFor(() => expect(steps).toEqual(['close', 'exit 0']));
	});

	it('gives up on a send that hangs, and still closes the database', async () => {
		vi.useFakeTimers();
		const { steps } = order();
		calls.stopWorker.mockImplementationOnce(() => new Promise(() => {}));
		await init();
		stop();
		await vi.advanceTimersByTimeAsync(WORKER_STOP_TIMEOUT_MS - 1);
		expect(steps).toEqual([]);
		await vi.advanceTimersByTimeAsync(1);
		expect(steps).toEqual(['close', 'exit 0']);
	});

	it('exits with an error when the database does not close, and does not log why', async () => {
		const { steps } = order();
		calls.closeDb.mockReset();
		calls.closeDb.mockImplementationOnce(() => {
			throw new Error('lena@example.ch');
		});
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		await init();
		stop();
		await vi.waitFor(() => expect(steps).toEqual(['exit 1']));
		expect(error.mock.calls).toEqual([['[shutdown] the database was not closed cleanly']]);
	});

	it('listens once per process, and not at all while building', async () => {
		env.building = true;
		await init();
		expect(process.listenerCount(SHUTDOWN)).toBe(0);
		env.building = false;
		await init();
		calls.startWorker.mockReturnValueOnce(false);
		await init();
		expect(process.listenerCount(SHUTDOWN)).toBe(1);
	});
});
