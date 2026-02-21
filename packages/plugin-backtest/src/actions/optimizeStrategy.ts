/**
 * OPTIMIZE_STRATEGY action
 *
 * Grid-searches a parameter space for a given strategy type and returns
 * the top-N configurations ranked by the chosen metric (Sharpe by default).
 */
import {
    Action,
    ActionExample,
    composeContext,
    generateObject,
    HandlerCallback,
    IAgentRuntime,
    Memory,
    ModelClass,
    State,
} from "@ai16z/eliza";
import { z } from "zod";
import { OptimizeResult } from "../types.ts";

const DEFAULT_SERVICE = "http://localhost:8765";

function getServiceUrl(runtime: IAgentRuntime): string {
    return (
        runtime.getSetting("BACKTEST_SERVICE_URL") ??
        process.env.BACKTEST_SERVICE_URL ??
        DEFAULT_SERVICE
    );
}

const OptimizeRequestSchema = z.object({
    symbol: z.string().default("BTC/USDT"),
    timeframe: z.string().default("1d"),
    since_days: z.number().default(365),
    strategy_type: z.enum([
        "ma_crossover",
        "breakout",
        "rsi_trend",
        "macd_trend",
        "bb_squeeze",
    ]),
    param_grid: z.record(z.array(z.number())),
    optimize_metric: z
        .enum(["sharpe_ratio", "total_return_pct", "sortino_ratio", "win_rate_pct"])
        .default("sharpe_ratio"),
    top_n: z.number().default(5),
});

const parseTemplate = `
# Task: Extract Optimization Parameters

The user wants to optimize a trading strategy. Extract the parameters.

Default param grids if not specified:
- ma_crossover: fast_period [5,10,20], slow_period [30,50,100], trend_period [100,200]
- breakout: breakout_window [10,20,30,40]
- rsi_trend: rsi_period [7,14,21], rsi_oversold [30,35,40], trend_period [20,50,100]
- macd_trend: macd_fast [8,12], macd_slow [21,26], trend_period [50,100]
- bb_squeeze: bb_period [15,20,25], bb_std [1.5,2.0,2.5]

## User message
{{recentMessages}}

Respond with JSON in a markdown code block:
{
  "symbol": "BTC/USDT",
  "timeframe": "1d",
  "since_days": 365,
  "strategy_type": "ma_crossover",
  "param_grid": { "fast_period": [5, 10, 20], "slow_period": [30, 50, 100] },
  "optimize_metric": "sharpe_ratio",
  "top_n": 5
}
`;

export const optimizeStrategyAction: Action = {
    name: "OPTIMIZE_STRATEGY",
    similes: [
        "OPTIMIZE_PARAMS",
        "TUNE_STRATEGY",
        "GRID_SEARCH",
        "FIND_BEST_PARAMS",
        "PARAMETER_SWEEP",
    ],
    description:
        "Grid-searches strategy parameters via VectorBT optimization to find the best configuration by Sharpe ratio (or another metric).",

    validate: async (runtime: IAgentRuntime): Promise<boolean> => {
        const url = getServiceUrl(runtime);
        try {
            const res = await fetch(`${url}/health`, {
                signal: AbortSignal.timeout(3000),
            });
            return res.ok;
        } catch {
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

        const context = composeContext({ state, template: parseTemplate });
        const parsed = await generateObject({
            runtime,
            context,
            modelClass: ModelClass.SMALL,
            schema: OptimizeRequestSchema,
        });

        const req = parsed.object as z.infer<typeof OptimizeRequestSchema>;

        const totalCombos = Object.values(req.param_grid).reduce(
            (acc, vals) => acc * vals.length,
            1
        );

        callback?.({
            text: `Optimizing ${req.strategy_type} on ${req.symbol} (${req.timeframe}) — testing ${totalCombos} parameter combinations, maximizing ${req.optimize_metric}...`,
            action: "OPTIMIZE_STRATEGY",
        });

        const res = await fetch(`${serviceUrl}/optimize`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...req, exchange: "binance", initial_cash: 10000, fees: 0.001 }),
        });

        if (!res.ok) {
            const err = await res.text();
            callback?.({ text: `Optimization failed: ${err}`, action: "OPTIMIZE_STRATEGY" });
            return false;
        }

        const result = (await res.json()) as OptimizeResult;

        const rows = result.top_results
            .slice(0, 5)
            .map((r, i) => {
                const m = r.metrics;
                return (
                    `**#${i + 1}** Params: \`${JSON.stringify(r.params)}\`\n` +
                    `   Sharpe: ${m.sharpe_ratio} | Return: ${m.total_return_pct}% | DD: ${m.max_drawdown_pct}% | Trades: ${m.total_trades}`
                );
            })
            .join("\n\n");

        callback?.({
            text: [
                `**Optimization Complete** — ${result.total_combinations_tested} combinations tested`,
                `Optimizing for: ${result.optimize_metric}`,
                ``,
                `**Top ${result.top_results.length} Parameter Sets:**`,
                rows,
            ].join("\n"),
            action: "OPTIMIZE_STRATEGY",
        });

        return true;
    },

    examples: [
        [
            {
                user: "{{user1}}",
                content: {
                    text: "Optimize the MA crossover parameters for BTC daily to maximize Sharpe ratio",
                },
            },
            {
                user: "{{agent}}",
                content: {
                    text: "Running parameter optimization for MA crossover on BTC/USDT...",
                    action: "OPTIMIZE_STRATEGY",
                },
            },
        ],
    ] as ActionExample[][],
};
