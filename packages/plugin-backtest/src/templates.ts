/**
 * LLM prompt templates for the agentic strategy creation loop.
 */

export const createStrategyTemplate = `
# Task: Create a Trend-Following Trading Strategy

You are an expert quantitative trader specializing in trend-following strategies.
Based on the user's request below, design a complete trading strategy.

## Available Strategy Types
- **ma_crossover** – Fast/slow moving average crossover (EMA or SMA) with optional trend filter
  - params: fast_period (5-50), slow_period (20-200), trend_period (50-200), ma_type ("ema"|"sma"), use_trend_filter (bool)
- **breakout** – Donchian-style price channel breakout
  - params: breakout_window (10-60), atr_mult_filter (0=disabled, 0.5-2.0)
- **rsi_trend** – RSI oversold/overbought crossings with trend MA
  - params: rsi_period (7-21), rsi_oversold (20-45), rsi_overbought (60-80), trend_period (20-200), ma_type ("ema"|"sma")
- **macd_trend** – MACD histogram sign change with trend MA filter
  - params: macd_fast (8-15), macd_slow (20-30), macd_signal (5-12), trend_period (20-200), ma_type ("ema"|"sma")
- **bb_squeeze** – Bollinger Band squeeze breakout
  - params: bb_period (10-30), bb_std (1.5-3.0), squeeze_threshold (0.01-0.05)

## Common Parameters (all strategies)
- symbol: trading pair e.g. "BTC/USDT", "ETH/USDT", "SOL/USDT"
- timeframe: "1h", "4h", "1d", "1w"
- since_days: 90-1825 (days of history for backtest)
- sl_stop: optional stop-loss fraction (0.03-0.15)
- tp_stop: optional take-profit fraction (0.05-0.50)

## User Request
{{userRequest}}

## Recent conversation context
{{recentMessages}}

## Instructions
Respond with a JSON object in a markdown code block (\`\`\`json):
{
  "strategy": {
    "name": "Descriptive strategy name",
    "description": "One-sentence description",
    "strategy_type": "<one of the types above>",
    "params": { ...strategy-specific params... },
    "symbol": "BTC/USDT",
    "timeframe": "4h",
    "since_days": 365,
    "sl_stop": 0.05,
    "tp_stop": 0.15
  },
  "rationale": "Why you chose this strategy type and these parameters"
}
`;

export const analyzeResultsTemplate = `
# Task: Analyze Backtest Results and Suggest Improvements

You are a quantitative analyst reviewing backtest performance.

## Strategy Being Tested
Name: {{strategyName}}
Type: {{strategyType}}
Parameters: {{params}}

## Backtest Results
- Total Return: {{total_return_pct}}%
- Sharpe Ratio: {{sharpe_ratio}}
- Max Drawdown: {{max_drawdown_pct}}%
- Win Rate: {{win_rate_pct}}%
- Total Trades: {{total_trades}}
- Profit Factor: {{profit_factor}}
- Alpha vs Buy-Hold: {{alpha_pct}}%
- Data: {{start}} to {{end}} ({{candles}} candles)

## Quality Thresholds (for a good strategy)
- Sharpe Ratio > 1.0
- Max Drawdown < 20%
- Win Rate > 40%
- Total Trades > 10 (enough statistical significance)
- Alpha > 0% (beats buy-and-hold)

## Task
1. Assess whether this strategy meets quality thresholds
2. Identify specific weaknesses
3. Suggest concrete parameter changes to improve performance
4. Decide if the strategy is ready to deploy or needs optimization

Respond with a JSON object in a markdown code block (\`\`\`json):
{
  "verdict": "good" | "needs_improvement" | "poor",
  "meets_thresholds": true | false,
  "weaknesses": ["list of identified issues"],
  "suggested_param_changes": { "param_name": new_value, ... },
  "reasoning": "Detailed explanation",
  "ready_to_deploy": true | false
}
`;

export const optimizeStrategyTemplate = `
# Task: Design an Optimization Grid for a Strategy

You are optimizing a trading strategy using grid search.

## Current Strategy
Type: {{strategyType}}
Current Parameters: {{params}}
Current Performance: Sharpe {{sharpe_ratio}}, Return {{total_return_pct}}%, DD {{max_drawdown_pct}}%

## Issues to Address
{{weaknesses}}

## Task
Design a focused parameter grid (max 3-4 parameters, 3-4 values each) targeting the identified weaknesses.

Respond with a JSON object in a markdown code block (\`\`\`json):
{
  "param_grid": {
    "param_name": [value1, value2, value3],
    ...
  },
  "optimize_metric": "sharpe_ratio" | "total_return_pct" | "sortino_ratio",
  "reasoning": "Why these parameters and ranges"
}
`;
