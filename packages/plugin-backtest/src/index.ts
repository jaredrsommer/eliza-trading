import { Plugin } from "@ai16z/eliza";
import { createStrategyAction } from "./actions/createStrategy.ts";
import { runBacktestAction } from "./actions/runBacktest.ts";
import { optimizeStrategyAction } from "./actions/optimizeStrategy.ts";
import { backtestServiceProvider } from "./providers/backtestServiceProvider.ts";

export * from "./types.ts";

/**
 * plugin-backtest
 *
 * Adds agentic strategy creation and VectorBT-backed backtesting to Eliza.
 *
 * ## Setup
 * 1. Install Python deps:
 *    cd packages/plugin-backtest/python && pip install -r requirements.txt
 * 2. Start the service:
 *    uvicorn main:app --host 0.0.0.0 --port 8765
 * 3. Add env var (optional, defaults to localhost:8765):
 *    BACKTEST_SERVICE_URL=http://localhost:8765
 *
 * ## Actions
 * - CREATE_STRATEGY  : Full agentic loop — design → backtest → analyze → optimize
 * - RUN_BACKTEST     : Quick backtest with explicit parameters
 * - OPTIMIZE_STRATEGY: Grid-search parameter space for best configuration
 */
export const backtestPlugin: Plugin = {
    name: "plugin-backtest",
    description:
        "Agentic trend-following strategy creation and VectorBT backtesting. " +
        "Design, validate, and optimize trading strategies against real historical data.",
    actions: [createStrategyAction, runBacktestAction, optimizeStrategyAction],
    providers: [backtestServiceProvider],
    evaluators: [],
};

export default backtestPlugin;
