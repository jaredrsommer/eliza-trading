export type StrategyType =
    | "ma_crossover"
    | "breakout"
    | "rsi_trend"
    | "macd_trend"
    | "bb_squeeze";

export interface StrategyDefinition {
    name: string;
    description: string;
    strategy_type: StrategyType;
    params: Record<string, number | boolean | string>;
    symbol: string;
    timeframe: string;
    since_days: number;
    sl_stop?: number;
    tp_stop?: number;
}

export interface BacktestMetrics {
    total_return_pct: number;
    sharpe_ratio: number;
    sortino_ratio: number | null;
    max_drawdown_pct: number;
    win_rate_pct: number;
    total_trades: number;
    profit_factor: number | null;
    avg_trade_duration: string;
    buy_hold_return_pct: number;
    alpha_pct: number;
}

export interface BacktestResult {
    strategy_type: StrategyType;
    params: Record<string, unknown>;
    metrics: BacktestMetrics;
    equity_curve: Array<{ date: string; value: number }>;
    data_range: { start: string; end: string; candles: number };
}

export interface OptimizeResult {
    optimize_metric: string;
    total_combinations_tested: number;
    top_results: Array<{
        params: Record<string, unknown>;
        metrics: BacktestMetrics;
        score: number;
    }>;
    data_range: { symbol: string; timeframe: string; since_days: number };
}

// What the LLM should return when creating a strategy
export interface StrategyCreationContent {
    strategy: StrategyDefinition;
    rationale: string;
}

export interface BacktestContent {
    symbol: string;
    timeframe: string;
    strategy_type: StrategyType;
    params: Record<string, number | boolean | string>;
    since_days?: number;
    sl_stop?: number;
    tp_stop?: number;
}

export interface OptimizeContent {
    symbol: string;
    timeframe: string;
    strategy_type: StrategyType;
    param_grid: Record<string, number[]>;
    since_days?: number;
    optimize_metric?: string;
    top_n?: number;
}
