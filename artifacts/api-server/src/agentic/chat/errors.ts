/** Chat error types, in their own module so the engines (which import each other) never hit load-order problems. */
export class NoChatKeyError extends Error {}
export class ChatTooLongError extends Error {}
export class AllKeysBusyError extends Error {}
/** A workspace API key failed (no credit, invalid, rate limit): rest it for `coolSec` and try the next key. */
export class CcKeyProblemError extends AllKeysBusyError { constructor(msg: string, readonly coolSec: number) { super(msg); } }
