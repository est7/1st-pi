/**
 * Proactive early compaction for large-context models (>= 500k window).
 *
 * Pi's built-in compaction defaults to `reserveTokens = 16384`, which leaves
 * 1M-window models uncompacted until ~983k tokens — causing long-context
 * degradation and provider hard-limit errors when prior-turn thinking blocks
 * are omitted from billed `usage.totalTokens`.
 *
 * When the active model's context window is at least 500k tokens and the user
 * has not explicitly configured `compaction.enabled === false`,
 * `compaction.reserveTokens`, or `compaction.modelOverrides["<provider>/<id>"]`,
 * this extension triggers `ctx.compact()` once context usage reaches
 * `min(300_000, floor(contextWindow * 0.5))`.
 *
 * Because `ctx.compact()` aborts an in-flight agent run, compaction is armed on
 * `turn_end` and awaited inside `agent_settled` (not aborted, idle, no pending
 * messages) so multi-turn tool loops, subagents, and continuations finish
 * cleanly, and any subsequent or deferred prompt runs on the compacted context
 * without colliding with an in-progress compaction. If `turn_end` is dispatched
 * while already idle, compaction runs immediately.
 */

import type { ExtensionAPI, ExtensionContext, SessionEntry, TurnEndEvent } from "@earendil-works/pi-coding-agent";

const MIN_LARGE_CONTEXT_WINDOW = 500_000;
const TARGET_COMPACT_TOKENS = 300_000;
const RETRY_BACKOFF_TOKENS = 50_000;
const VIRTUAL_MODEL_API = "pi-virtual";

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function largeContextCompactThreshold(contextWindow: number): number | undefined {
	if (!Number.isFinite(contextWindow) || contextWindow < MIN_LARGE_CONTEXT_WINDOW) return undefined;
	return Math.min(TARGET_COMPACT_TOKENS, Math.floor(contextWindow * 0.5));
}

function lastSuccessfulPhysicalModelKey(entries: readonly SessionEntry[]): string | undefined {
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.type !== "message" || entry.message.role !== "assistant") continue;
		const { api, provider, model, stopReason } = entry.message;
		if (stopReason === "error" || stopReason === "aborted" || api === VIRTUAL_MODEL_API) continue;
		if (typeof provider === "string" && typeof model === "string") {
			return `${provider}/${model}`;
		}
		return undefined;
	}
	return undefined;
}

function hasModelOverride(overrides: Record<string, unknown>, key: string | undefined): boolean {
	return key !== undefined && Object.hasOwn(overrides, key) && overrides[key] !== undefined;
}

function hasExplicitCompactionOptOut(pi: ExtensionAPI, ctx: ExtensionContext): boolean {
	const compaction = pi.getSettings().compaction;
	if (!isPlainObject(compaction)) return false;
	if (compaction.enabled === false) return true;
	if (compaction.reserveTokens !== undefined) return true;

	const overrides = compaction.modelOverrides;
	if (!isPlainObject(overrides)) return false;

	const selectedKey = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
	if (hasModelOverride(overrides, selectedKey)) return true;

	// Virtual models route to a physical model recorded on the latest successful response.
	if (ctx.model?.api === VIRTUAL_MODEL_API) {
		const routedKey = lastSuccessfulPhysicalModelKey(ctx.sessionManager.getBranch());
		if (routedKey !== selectedKey && hasModelOverride(overrides, routedKey)) return true;
	}

	return false;
}

function isFailedOrAbortedTurn(event: TurnEndEvent): boolean {
	const outcome = (event as { outcome?: unknown }).outcome;
	if (outcome === "aborted" || outcome === "error") return true;
	if (event.message?.role === "assistant") {
		const stopReason = event.message.stopReason;
		if (stopReason === "aborted" || stopReason === "error") return true;
	}
	return false;
}

export default function largeContextCompaction(pi: ExtensionAPI): void {
	let sessionGeneration = 0;
	let disposed = false;
	let compacting = false;
	let pendingCompact = false;
	let lastAttemptedLeafId: string | null | undefined;
	let retryAfterTokens: number | undefined;
	let activeCompactionResolve: (() => void) | undefined;

	const finishPendingCompactionWait = () => {
		const resolve = activeCompactionResolve;
		activeCompactionResolve = undefined;
		resolve?.();
	};

	const resetSessionState = () => {
		sessionGeneration++;
		compacting = false;
		pendingCompact = false;
		lastAttemptedLeafId = undefined;
		retryAfterTokens = undefined;
		finishPendingCompactionWait();
	};

	const evaluateTokensToCompact = (ctx: ExtensionContext): number | undefined => {
		if (disposed || compacting) return undefined;
		if (hasExplicitCompactionOptOut(pi, ctx)) return undefined;

		const usage = ctx.getContextUsage();
		if (!usage || usage.tokens === null) return undefined;

		const threshold = largeContextCompactThreshold(usage.contextWindow);
		if (threshold === undefined || usage.tokens < threshold) return undefined;
		if (retryAfterTokens !== undefined && usage.tokens < retryAfterTokens) return undefined;

		const branch = ctx.sessionManager.getBranch();
		const lastEntry = branch[branch.length - 1];
		if (!lastEntry || lastEntry.type === "compaction") return undefined;

		const leafId = ctx.sessionManager.getLeafId();
		if (leafId !== null && leafId === lastAttemptedLeafId) return undefined;

		return usage.tokens;
	};

	const triggerCompaction = (ctx: ExtensionContext, tokens: number): Promise<void> => {
		const generation = sessionGeneration;
		compacting = true;
		pendingCompact = false;
		lastAttemptedLeafId = ctx.sessionManager.getLeafId();

		return new Promise<void>((resolve) => {
			let settled = false;
			const done = () => {
				if (settled) return;
				settled = true;
				if (activeCompactionResolve === done) activeCompactionResolve = undefined;
				resolve();
			};
			activeCompactionResolve = done;

			try {
				ctx.compact({
					onComplete: () => {
						if (generation === sessionGeneration && !disposed) {
							compacting = false;
							retryAfterTokens = undefined;
						}
						done();
					},
					onError: () => {
						if (generation === sessionGeneration && !disposed) {
							compacting = false;
							retryAfterTokens = tokens + RETRY_BACKOFF_TOKENS;
						}
						done();
					},
				});
			} catch {
				if (generation === sessionGeneration && !disposed) {
					compacting = false;
					retryAfterTokens = tokens + RETRY_BACKOFF_TOKENS;
				}
				done();
			}
		});
	};

	pi.on("session_start", () => {
		disposed = false;
		resetSessionState();
	});

	pi.on("session_shutdown", () => {
		disposed = true;
		resetSessionState();
	});

	pi.on("session_tree", () => {
		pendingCompact = false;
		lastAttemptedLeafId = undefined;
		retryAfterTokens = undefined;
	});

	pi.on("agent_start", () => {
		pendingCompact = false;
	});

	pi.on("session_before_compact", () => {
		pendingCompact = false;
	});

	pi.on("session_compact", () => {
		pendingCompact = false;
		lastAttemptedLeafId = undefined;
		retryAfterTokens = undefined;
	});

	pi.on("turn_end", async (event, ctx) => {
		if (isFailedOrAbortedTurn(event)) {
			pendingCompact = false;
			return;
		}
		const tokens = evaluateTokensToCompact(ctx);
		if (tokens === undefined) return;

		if (ctx.isIdle()) {
			if (!ctx.hasPendingMessages()) await triggerCompaction(ctx, tokens);
			return;
		}
		// Defer until agent_settled so ctx.compact()'s abort() never interrupts an
		// active multi-turn tool loop, marks a subagent run aborted, or skips continuations.
		pendingCompact = true;
	});

	pi.on("agent_settled", async (event, ctx) => {
		if (!pendingCompact) return;
		pendingCompact = false;
		if ((event as { aborted?: boolean }).aborted === true) return;
		if (!ctx.isIdle() || ctx.hasPendingMessages()) return;

		const tokens = evaluateTokensToCompact(ctx);
		if (tokens === undefined) return;
		await triggerCompaction(ctx, tokens);
	});
}
