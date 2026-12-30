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
 * this extension triggers `ctx.compact()` once settled projected context usage
 * reaches `min(300_000, floor(contextWindow * 0.5))`.
 *
 * Because `ctx.compact()` aborts an in-flight agent run, compaction is awaited
 * inside `agent_settled` after a successful turn (not aborted, idle, no pending
 * messages) so multi-turn tool loops, subagents, boundary context additions
 * (`agent_before_settle`), and subsequent/deferred prompts finish cleanly.
 * While an active `/goal` continuation owns the workflow mutex, early
 * compaction defers during that handoff so a cancelled or failed compaction
 * cannot cancel the Goal continuation ticket and strand the Goal.
 */

import type { ExtensionAPI, ExtensionContext, SessionEntry, TurnEndEvent } from "@earendil-works/pi-coding-agent";

const MIN_LARGE_CONTEXT_WINDOW = 500_000;
const TARGET_COMPACT_TOKENS = 300_000;
const RETRY_BACKOFF_TOKENS = 50_000;
const VIRTUAL_MODEL_API = "pi-virtual";
const WORKFLOW_MUTEX_CHANNEL = "workflow:mutex:v1";
const AGENT_WORKFLOW_GROUP = "agent-workflow";
const GOAL_STATE_ENTRY_TYPE = "goal-state";
const LEGACY_GOALS_STATE_ENTRY_TYPE = "goals-state";

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function largeContextCompactThreshold(contextWindow: number): number | undefined {
	if (!Number.isFinite(contextWindow) || contextWindow < MIN_LARGE_CONTEXT_WINDOW) return undefined;
	return Math.min(TARGET_COMPACT_TOKENS, Math.floor(contextWindow * 0.5));
}

function physicalModelKeyFromAssistant(message: unknown): string | undefined {
	if (!isPlainObject(message) || message.role !== "assistant") return undefined;
	if (message.stopReason === "error" || message.stopReason === "aborted" || message.api === VIRTUAL_MODEL_API) {
		return undefined;
	}
	if (typeof message.provider === "string" && typeof message.model === "string") {
		return `${message.provider}/${message.model}`;
	}
	return undefined;
}

function lastSuccessfulPhysicalModelKey(ctx: ExtensionContext): string | undefined {
	const manager = ctx.sessionManager as ExtensionContext["sessionManager"] & {
		buildSessionProjection?: () => { messages: readonly unknown[] };
	};
	if (typeof manager.buildSessionProjection === "function") {
		const messages = manager.buildSessionProjection().messages;
		for (let i = messages.length - 1; i >= 0; i--) {
			const key = physicalModelKeyFromAssistant(messages[i]);
			if (key !== undefined) return key;
		}
		return undefined;
	}

	const entries = ctx.sessionManager.getBranch();
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.type !== "message") continue;
		const key = physicalModelKeyFromAssistant(entry.message);
		if (key !== undefined) return key;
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

	// Virtual models route to a physical model reflected in Pi's projected session messages.
	if (ctx.model?.api === VIRTUAL_MODEL_API) {
		const routedKey = lastSuccessfulPhysicalModelKey(ctx);
		if (routedKey !== selectedKey && hasModelOverride(overrides, routedKey)) return true;
	}

	return false;
}

function isUnqueuedGoalStateData(data: unknown): data is Record<string, unknown> {
	return (
		isPlainObject(data) &&
		!Object.hasOwn(data, "queue") &&
		!Object.hasOwn(data, "pendingAction") &&
		!Object.hasOwn(data, "pendingUnshift")
	);
}

function isActiveNonWaitingGoal(goal: unknown): boolean {
	return isPlainObject(goal) && goal.status === "active" && (goal.waiting === undefined || goal.waiting === null);
}

function hasPersistedActiveGoal(entries: readonly SessionEntry[]): boolean {
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.type !== "custom" || entry.customType !== GOAL_STATE_ENTRY_TYPE) continue;
		if (!isUnqueuedGoalStateData(entry.data) || Object.hasOwn(entry.data, "goals")) return false;
		return isActiveNonWaitingGoal(entry.data.goal);
	}
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.type !== "custom" || entry.customType !== LEGACY_GOALS_STATE_ENTRY_TYPE) continue;
		if (!isUnqueuedGoalStateData(entry.data)) return false;
		const plural = Object.hasOwn(entry.data, "goals");
		if (plural && Object.hasOwn(entry.data, "goal")) return false;
		const goals = plural ? entry.data.goals : [entry.data.goal];
		if (!Array.isArray(goals)) return false;
		const unfinished = goals.filter((goal) => isPlainObject(goal) && goal.status !== "complete");
		return unfinished.length === 1 && isActiveNonWaitingGoal(unfinished[0]);
	}
	return false;
}

function isWorkflowMutexBusy(pi: ExtensionAPI, ctx: ExtensionContext): boolean {
	const attempt = { session: ctx.sessionManager, group: AGENT_WORKFLOW_GROUP, busy: false };
	try {
		pi.events.emit(WORKFLOW_MUTEX_CHANNEL, attempt);
	} catch {
		return false;
	}
	return attempt.busy === true;
}

/**
 * `pi-goal` cancels its continuation ticket inside `session_before_compact` and
 * does not restore it on cancel/error. Defer early compaction while an active
 * non-waiting Goal owns the workflow mutex so its continuation handoff stays intact.
 */
function hasActiveGoalContinuation(pi: ExtensionAPI, ctx: ExtensionContext): boolean {
	return isWorkflowMutexBusy(pi, ctx) && hasPersistedActiveGoal(ctx.sessionManager.getBranch());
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

/**
 * After a non-error `goal_complete` tool result, `pi-goal` dispatches a deferred
 * final-report turn during `agent_settled` and cancels it if a manual compaction
 * aborts/fails. Defer early compaction until the final report settles.
 */
function isGoalCompletionTurn(event: TurnEndEvent): boolean {
	const toolResults = (event as { toolResults?: readonly unknown[] }).toolResults;
	if (!Array.isArray(toolResults)) return false;
	return toolResults.some(
		(result) => isPlainObject(result) && result.toolName === "goal_complete" && result.isError !== true,
	);
}

export default function largeContextCompaction(pi: ExtensionAPI): void {
	let sessionGeneration = 0;
	let disposed = false;
	let compacting = false;
	let lastTurnSucceeded = false;
	let goalCompletedInRun = false;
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
		lastTurnSucceeded = false;
		goalCompletedInRun = false;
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
		lastTurnSucceeded = false;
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
		lastTurnSucceeded = false;
		goalCompletedInRun = false;
		lastAttemptedLeafId = undefined;
		retryAfterTokens = undefined;
	});

	pi.on("before_agent_start", () => {
		lastTurnSucceeded = false;
		goalCompletedInRun = false;
	});

	pi.on("agent_start", () => {
		lastTurnSucceeded = false;
	});

	pi.on("session_before_compact", () => {
		lastTurnSucceeded = false;
	});

	pi.on("session_compact", () => {
		lastTurnSucceeded = false;
		lastAttemptedLeafId = undefined;
		retryAfterTokens = undefined;
	});

	pi.on("turn_end", async (event, ctx) => {
		if (isGoalCompletionTurn(event)) {
			if (!ctx.isIdle()) goalCompletedInRun = true;
			lastTurnSucceeded = false;
			return;
		}
		if (isFailedOrAbortedTurn(event)) {
			lastTurnSucceeded = false;
			return;
		}
		lastTurnSucceeded = true;

		if (ctx.isIdle()) {
			if (ctx.hasPendingMessages() || hasActiveGoalContinuation(pi, ctx)) return;
			const tokens = evaluateTokensToCompact(ctx);
			if (tokens !== undefined) await triggerCompaction(ctx, tokens);
		}
	});

	pi.on("agent_settled", async (event, ctx) => {
		const shouldCheck = lastTurnSucceeded && !goalCompletedInRun;
		lastTurnSucceeded = false;
		goalCompletedInRun = false;
		if (!shouldCheck) return;
		if ((event as { aborted?: boolean }).aborted === true) return;
		if (!ctx.isIdle() || ctx.hasPendingMessages()) return;
		if (hasActiveGoalContinuation(pi, ctx)) return;

		// Evaluate settled projected usage so boundary additions committed during
		// agent_before_settle (e.g. custom_message drafts) are accounted for.
		const tokens = evaluateTokensToCompact(ctx);
		if (tokens === undefined) return;
		await triggerCompaction(ctx, tokens);
	});
}
