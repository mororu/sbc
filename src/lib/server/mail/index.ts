// Mail transport and templates (AD-15). Development always uses the local sink. Only the worker sends,
// and the operator's `npm run mail:test` (Story 5.2).
export * from './layout.ts';
export * from './confirmation.ts';
export * from './keybox.ts';
export * from './heat-change.ts';
export * from './test-email.ts';
export * from './transport.ts';
