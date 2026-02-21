/**
 * CREATE_STRATEGY action
 *
 * The agent:
 *  1. Parses the user's natural language request via LLM → StrategyDefinition
 *  2. Posts to /backtest on the Python service
 *  3. LLM analyzes results → verdict (good / needs_improvement / poor)
 *  4. If needs_improvement: LLM designs a param grid → POST /optimize
 *  5. Reports final results back to the user
 *
 * The validated strategy is stored as a Memory for later retrieval.
 */
import {
    Action,
    ActionExample,
    composeContext,
    elizaLogger,
    generateObject,
    HandlerCallback,
    IAgentRuntime,
    Memory,
    ModelClass,
    State,
} from "@ai16z/eliza";
import { z } from "zod";
import {
    createStrategyTemplate,
    analyzeResultsTemplate,
    optimizeStrategyTemplate,
} from "../templates.ts";
import {
    BacktestResult,
    OptimizeResult,
    StrategyDefinition,
} from "../types.ts";

const DEFAULT_SERVICE = "http://localhost:8765";

function getServiceUrl(runtime: IAgentRuntime): string {
    return (
        runtime.getSetting("BACKTEST_SERVICE_URL") ??
        process.env.BACKTEST_SERVICE_URL ??
        DEFAULT_SERVICE
    );
}

async function callBacktest(
    serviceUrl: string,
    strategy: StrategyDefinition
): Promise<BacktestResult> {
    const res = await fetch(`${serviceUrl}/backtest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            symbol: strategy.symbol,
            timeframe: strategy.timeframe,
            since_days: strategy.since_days ?? 365,
            exchange: "binance",
            strategy_type: strategy.strategy_type,
            params: strategy.params,
            initial_cash: 10000,
            fees: 0.001,
            sl_stop: strategy.sl_stop,
            tp_stop: strategy.tp_stop,
        }),
    });
    if (!res.ok) {
        const err = await res.text();
        throw new Error(`Backtest service error ${res.status}: ${err}`);
    }
    return res.json() as Promise<BacktestResult>;
}

async function callOptimize(
    serviceUrl: string,
    strategy: StrategyDefinition,
    paramGrid: Record<string, number[]>,
    metric: string
): Promise<OptimizeResult> {
    const res = await fetch(`${serviceUrl}/optimize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            symbol: strategy.symbol,
            timeframe: strategy.timeframe,
            since_days: strategy.since_days ?? 365,
            exchange: "binance",
            strategy_type: strategy.strategy_type,
            param_grid: paramGrid,
            initial_cash: 10000,
            fees: 0.001,
            optimize_metric: metric,
            top_n: 5,
        }),
    });
    if (!res.ok) {
        const err = await res.text();
        throw new Error(`Optimize service error ${res.status}: ${err}`);
    }
    return res.json() as Promise<OptimizeResult>;
}

function formatMetrics(r: BacktestResult): string {
    const m = r.metrics;
    return [
        `**Backtest Results** (${r.data_range.start} → ${r.data_range.end}, ${r.data_range.candles} candles)`,
        `• Total Return:    ${m.total_return_pct}%  (Buy-hold: ${m.buy_hold_return_pct}%, Alpha: ${m.alpha_pct}%)`,
        `• Sharpe Ratio:    ${m.sharpe_ratio}`,
        `• Max Drawdown:    ${m.max_drawdown_pct}%`,
        `• Win Rate:        ${m.win_rate_pct}%`,
        `• Total Trades:    ${m.total_trades}`,
        `• Profit Factor:   ${m.profit_factor ?? "N/A"}`,
    ].join("\n");
}

// ── Zod schemas for LLM outputs ───────────────────────────────────────────────

const StrategySchema = z.object({
    strategy: z.object({
        name: z.string(),
        description: z.string(),
        strategy_type: z.enum([
            "ma_crossover",
            "breakout",
            "rsi_trend",
            "macd_trend",
            "bb_squeeze",
        ]),
        params: z.record(z.union([z.number(), z.boolean(), z.string()])),
        symbol: z.string(),
        timeframe: z.string(),
        since_days: z.number(),
        sl_stop: z.number().optional(),
        tp_stop: z.number().optional(),
    }),
    rationale: z.string(),
});

const AnalysisSchema = z.object({
    verdict: z.enum(["good", "needs_improvement", "poor"]),
    meets_thresholds: z.boolean(),
    weaknesses: z.array(z.string()),
    suggested_param_changes: z.record(z.unknown()),
    reasoning: z.string(),
    ready_to_deploy: z.boolean(),
});

const OptimizeGridSchema = z.object({
    param_grid: z.record(z.array(z.number())),
    optimize_metric: z.string(),
    reasoning: z.string(),
});

// ── action ────────────────────────────────────────────────────────────────────

export const createStrategyAction: Action = {
    name: "CREATE_STRATEGY",
    similes: [
        "BACKTEST_STRATEGY",
        "BUILD_STRATEGY",
        "DESIGN_STRATEGY",
        "MAKE_STRATEGY",
        "TEST_STRATEGY",
        "VALIDATE_STRATEGY",
    ],
    description:
        "Agentically creates, backtests, analyzes, and optionally optimizes a trend-following trading strategy using VectorBT. Validates strategy quality before deployment.",

    validate: async (runtime: IAgentRuntime): Promise<boolean> => {
        const url = getServiceUrl(runtime);
        try {
            const res = await fetch(`${url}/health`, {
                signal: AbortSignal.timeout(3000),
            });
            return res.ok;
        } catch {
            elizaLogger.warn(
                `[plugin-backtest] Service not reachable at ${url}. ` +
                    `Start with: cd packages/plugin-backtest/python && uvicorn main:app --port 8765`
            );
            return false;
        }
    },

    handler: async (
        runtime: IAgentRuntime,
        message: Memory,
        state: State,
        _options: unknown,
        callback?: HandlerCallback
    ) => {
        const serviceUrl = getServiceUrl(runtime);

        // ── Step 1: LLM generates strategy definition ─────────────────────
        callback?.({
            text: "Analyzing your request and designing a strategy...",
            action: "CREATE_STRATEGY",
        });

        const strategyContext = composeContext({
            state: {
                ...state,
                userRequest: message.content.text,
            } as State,
            template: createStrategyTemplate,
        });

        const strategyResult = await generateObject({
            runtime,
            context: strategyContext,
            modelClass: ModelClass.LARGE,
            schema: StrategySchema,
        });

        const { strategy, rationale } = strategyResult.object as {
            strategy: StrategyDefinition;
            rationale: string;
        };

        callback?.({
            text: [
                `**Strategy Designed: ${strategy.name}**`,
                `Type: \`${strategy.strategy_type}\` | Symbol: ${strategy.symbol} | Timeframe: ${strategy.timeframe}`,
                `Parameters: \`${JSON.stringify(strategy.params)}\``,
                ``,
                `Rationale: ${rationale}`,
                ``,
                `Running backtest...`,
            ].join("\n"),
            action: "CREATE_STRATEGY",
        });

        // ── Step 2: Run initial backtest ──────────────────────────────────
        let result: BacktestResult;
        try {
            result = await callBacktest(serviceUrl, strategy);
        } catch (err) {
            callback?.({
                text: `Backtest failed: ${(err as Error).message}`,
                action: "CREATE_STRATEGY",
            });
            return false;
        }

        callback?.({
            text: formatMetrics(result),
            action: "CREATE_STRATEGY",
        });

        // ── Step 3: LLM analyzes results ──────────────────────────────────
        const analysisContext = composeContext({
            state: {
                ...state,
                strategyName: strategy.name,
                strategyType: strategy.strategy_type,
                params: JSON.stringify(strategy.params),
                ...result.metrics,
                start: result.data_range.start,
                end: result.data_range.end,
                candles: result.data_range.candles,
            } as unknown as State,
            template: analyzeResultsTemplate,
        });

        const analysisResult = await generateObject({
            runtime,
            context: analysisContext,
            modelClass: ModelClass.LARGE,
            schema: AnalysisSchema,
        });

        const analysis = analysisResult.object as {
            verdict: string;
            meets_thresholds: boolean;
            weaknesses: string[];
            suggested_param_changes: Record<string, unknown>;
            reasoning: string;
            ready_to_deploy: boolean;
        };

        callback?.({
            text: [
                `**Analysis Verdict: ${analysis.verdict.toUpperCase()}**`,
                `Meets thresholds: ${analysis.meets_thresholds ? "Yes" : "No"}`,
                analysis.weaknesses.length > 0
                    ? `Weaknesses:\n${analysis.weaknesses.map((w) => `• ${w}`).join("\n")}`
                    : "",
                `Reasoning: ${analysis.reasoning}`,
            ]
                .filter(Boolean)
                .join("\n"),
            action: "CREATE_STRATEGY",
        });

        // ── Step 4: If needs improvement, run optimization ────────────────
        if (analysis.verdict === "needs_improvement" && !analysis.ready_to_deploy) {
            callback?.({
                text: "Designing optimization grid to improve the strategy...",
                action: "CREATE_STRATEGY",
            });

            const optimizeContext = composeContext({
                state: {
                    ...state,
                    strategyType: strategy.strategy_type,
                    params: JSON.stringify(strategy.params),
                    sharpe_ratio: result.metrics.sharpe_ratio,
                    total_return_pct: result.metrics.total_return_pct,
                    max_drawdown_pct: result.metrics.max_drawdown_pct,
                    weaknesses: analysis.weaknesses.join("; "),
                } as unknown as State,
                template: optimizeStrategyTemplate,
            });

            const gridResult = await generateObject({
                runtime,
                context: optimizeContext,
                modelClass: ModelClass.LARGE,
                schema: OptimizeGridSchema,
            });

            const grid = gridResult.object as {
                param_grid: Record<string, number[]>;
                optimize_metric: string;
                reasoning: string;
            };

            callback?.({
                text: `Running optimization over ${Object.values(grid.param_grid).reduce((a, b) => a * b.length, 1)} parameter combinations...`,
                action: "CREATE_STRATEGY",
            });

            try {
                const optimizeResult = await callOptimize(
                    serviceUrl,
                    strategy,
                    grid.param_grid,
                    grid.optimize_metric
                );

                if (optimizeResult.top_results.length > 0) {
                    const best = optimizeResult.top_results[0];
                    const improved = { ...strategy, params: { ...strategy.params, ...best.params } };

                    // Re-run a clean backtest with the best params for final result
                    result = await callBacktest(serviceUrl, improved);
                    strategy.params = best.params as Record<string, number | boolean | string>;

                    callback?.({
                        text: [
                            `**Optimization Complete** (tested ${optimizeResult.total_combinations_tested} combos)`,
                            `Best parameters: \`${JSON.stringify(best.params)}\``,
                            ``,
                            formatMetrics(result),
                        ].join("\n"),
                        action: "CREATE_STRATEGY",
                    });
                }
            } catch (err) {
                elizaLogger.warn("[plugin-backtest] Optimization failed:", err);
            }
        }

        // ── Step 5: Store validated strategy in memory ────────────────────
        const isGood =
            result.metrics.sharpe_ratio > 0.8 &&
            result.metrics.max_drawdown_pct < 30 &&
            result.metrics.total_trades >= 5;

        if (isGood) {
            await runtime.messageManager.createMemory({
                id: crypto.randomUUID() as `${string}-${string}-${string}-${string}-${string}`,
                userId: message.userId,
                agentId: runtime.agentId,
                roomId: message.roomId,
                content: {
                    type: "validated_strategy",
                    text: `Validated strategy: ${strategy.name}`,
                    strategy,
                    result,
                },
                createdAt: Date.now(),
            });
        }

        const finalText = [
            `**Final Strategy: ${strategy.name}**`,
            isGood
                ? "Strategy has been **validated and stored** for potential deployment."
                : "Strategy did not meet quality thresholds. Further refinement recommended.",
            ``,
            formatMetrics(result),
            ``,
            `Parameters: \`${JSON.stringify(strategy.params, null, 2)}\``,
        ].join("\n");

        callback?.({ text: finalText, action: "CREATE_STRATEGY" });
        return true;
    },

    examples: [
        [
            {
                user: "{{user1}}",
                content: { text: "Create a trend-following strategy for BTC on 4h charts" },
            },
            {
                user: "{{agent}}",
                content: {
                    text: "Designing a trend-following strategy for BTC/USDT on 4h timeframe...",
                    action: "CREATE_STRATEGY",
                },
            },
        ],
        [
            {
                user: "{{user1}}",
                content: {
                    text: "Build me an ETH breakout strategy with tight stop-losses",
                },
            },
            {
                user: "{{agent}}",
                content: {
                    text: "Building an ETH breakout strategy with stop-loss management...",
                    action: "CREATE_STRATEGY",
                },
            },
        ],
    ] as ActionExample[][],
};
