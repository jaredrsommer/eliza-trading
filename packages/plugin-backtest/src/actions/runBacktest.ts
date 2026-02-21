/**
 * RUN_BACKTEST action
 *
 * Lets users directly run a backtest by providing explicit parameters
 * (symbol, timeframe, strategy type, params). No LLM strategy generation —
 * useful when the user knows exactly what they want to test.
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
import { BacktestResult } from "../types.ts";

const DEFAULT_SERVICE = "http://localhost:8765";

function getServiceUrl(runtime: IAgentRuntime): string {
    return (
        runtime.getSetting("BACKTEST_SERVICE_URL") ??
        process.env.BACKTEST_SERVICE_URL ??
        DEFAULT_SERVICE
    );
}

const BacktestRequestSchema = z.object({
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
    params: z.record(z.union([z.number(), z.boolean(), z.string()])),
    sl_stop: z.number().optional(),
    tp_stop: z.number().optional(),
});

const parseTemplate = `
# Task: Extract Backtest Parameters

Extract the backtesting parameters from the user's message as a JSON object.

## Supported strategy types: ma_crossover, breakout, rsi_trend, macd_trend, bb_squeeze

## User message
{{recentMessages}}

Respond with JSON in a markdown code block:
{
  "symbol": "BTC/USDT",
  "timeframe": "1d",
  "since_days": 365,
  "strategy_type": "ma_crossover",
  "params": { "fast_period": 10, "slow_period": 30 },
  "sl_stop": 0.05,
  "tp_stop": 0.15
}
`;

export const runBacktestAction: Action = {
    name: "RUN_BACKTEST",
    similes: [
        "EXECUTE_BACKTEST",
        "QUICK_BACKTEST",
        "TEST_PARAMS",
        "BACKTEST_NOW",
    ],
    description:
        "Runs a backtest with explicit user-specified parameters directly against the VectorBT service.",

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

        // Parse params from conversation
        const context = composeContext({ state, template: parseTemplate });
        const parsed = await generateObject({
            runtime,
            context,
            modelClass: ModelClass.SMALL,
            schema: BacktestRequestSchema,
        });

        const req = parsed.object as z.infer<typeof BacktestRequestSchema>;

        callback?.({
            text: `Running backtest: ${req.strategy_type} on ${req.symbol} (${req.timeframe}, ${req.since_days}d)...`,
            action: "RUN_BACKTEST",
        });

        const res = await fetch(`${serviceUrl}/backtest`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...req, exchange: "binance", initial_cash: 10000, fees: 0.001 }),
        });

        if (!res.ok) {
            const err = await res.text();
            callback?.({ text: `Backtest failed: ${err}`, action: "RUN_BACKTEST" });
            return false;
        }

        const result = (await res.json()) as BacktestResult;
        const m = result.metrics;

        callback?.({
            text: [
                `**Backtest Results** — ${req.strategy_type} | ${req.symbol} | ${req.timeframe}`,
                `Period: ${result.data_range.start} → ${result.data_range.end} (${result.data_range.candles} candles)`,
                ``,
                `| Metric | Value |`,
                `|--------|-------|`,
                `| Total Return | ${m.total_return_pct}% |`,
                `| Buy-Hold Return | ${m.buy_hold_return_pct}% |`,
                `| Alpha | ${m.alpha_pct}% |`,
                `| Sharpe Ratio | ${m.sharpe_ratio} |`,
                `| Max Drawdown | ${m.max_drawdown_pct}% |`,
                `| Win Rate | ${m.win_rate_pct}% |`,
                `| Total Trades | ${m.total_trades} |`,
                `| Profit Factor | ${m.profit_factor ?? "N/A"} |`,
            ].join("\n"),
            action: "RUN_BACKTEST",
        });

        return true;
    },

    examples: [
        [
            {
                user: "{{user1}}",
                content: {
                    text: "Backtest a 10/30 EMA crossover on ETH/USDT daily for the past year",
                },
            },
            {
                user: "{{agent}}",
                content: {
                    text: "Running EMA crossover backtest on ETH/USDT...",
                    action: "RUN_BACKTEST",
                },
            },
        ],
    ] as ActionExample[][],
};
