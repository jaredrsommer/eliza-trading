/**
 * Provider that exposes the Python VectorBT service URL to agent context
 * and surfaces any stored validated strategies.
 */
import {
    IAgentRuntime,
    Memory,
    Provider,
    State,
    elizaLogger,
} from "@ai16z/eliza";
import { BacktestResult, StrategyDefinition } from "../types.ts";

export const BACKTEST_SERVICE_URL_KEY = "BACKTEST_SERVICE_URL";
const DEFAULT_URL = "http://localhost:8765";

async function pingService(url: string): Promise<boolean> {
    try {
        const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) });
        return res.ok;
    } catch {
        return false;
    }
}

export const backtestServiceProvider: Provider = {
    get: async (runtime: IAgentRuntime, _message: Memory, _state?: State) => {
        const serviceUrl =
            runtime.getSetting(BACKTEST_SERVICE_URL_KEY) ??
            process.env[BACKTEST_SERVICE_URL_KEY] ??
            DEFAULT_URL;

        const isAlive = await pingService(serviceUrl);

        const stored = await runtime.messageManager
            .getMemories({ roomId: _message.roomId, count: 50 })
            .catch(() => [] as Memory[]);

        const strategyMemories = stored.filter(
            (m) => (m.content as { type?: string }).type === "validated_strategy"
        );

        const strategies = strategyMemories.map((m) => {
            const c = m.content as {
                strategy: StrategyDefinition;
                result: BacktestResult;
            };
            return {
                name: c.strategy?.name,
                type: c.strategy?.strategy_type,
                symbol: c.strategy?.symbol,
                sharpe: c.result?.metrics?.sharpe_ratio,
                total_return_pct: c.result?.metrics?.total_return_pct,
            };
        });

        const serviceStatus = isAlive
            ? `Backtest service is ONLINE at ${serviceUrl}`
            : `Backtest service is OFFLINE (expected at ${serviceUrl}). Start with: cd packages/plugin-backtest/python && uvicorn main:app --port 8765`;

        return [
            serviceStatus,
            strategies.length > 0
                ? `Validated strategies in memory:\n${strategies.map((s) => `  - ${s.name} (${s.type}, ${s.symbol}): Sharpe ${s.sharpe}, Return ${s.total_return_pct}%`).join("\n")}`
                : "No validated strategies stored yet.",
        ].join("\n\n");
    },
};
