"""
VectorBT-based backtesting engine for trend-following strategies.

Supported strategy types:
  - ma_crossover   : Fast/slow moving average crossover
  - breakout       : Price breakout above rolling high / below rolling low
  - rsi_trend      : RSI with trend filter (MA) for entries
  - macd_trend     : MACD histogram crossover with trend filter
  - bb_squeeze     : Bollinger Band squeeze breakout

Each strategy returns entries/exits as boolean Series which VectorBT
uses to simulate portfolio performance.
"""
import numpy as np
import pandas as pd
import vectorbt as vbt
from typing import Any

# ── helpers ──────────────────────────────────────────────────────────────────

def _sma(series: pd.Series, period: int) -> pd.Series:
    return series.rolling(period).mean()

def _ema(series: pd.Series, period: int) -> pd.Series:
    return series.ewm(span=period, adjust=False).mean()

def _rsi(close: pd.Series, period: int = 14) -> pd.Series:
    delta = close.diff()
    gain = delta.clip(lower=0).rolling(period).mean()
    loss = (-delta.clip(upper=0)).rolling(period).mean()
    rs = gain / (loss + 1e-10)
    return 100 - (100 / (1 + rs))

def _macd(close: pd.Series, fast=12, slow=26, signal=9):
    fast_ema = _ema(close, fast)
    slow_ema = _ema(close, slow)
    macd_line = fast_ema - slow_ema
    signal_line = _ema(macd_line, signal)
    histogram = macd_line - signal_line
    return macd_line, signal_line, histogram

def _bollinger(close: pd.Series, period=20, std_dev=2.0):
    mid = _sma(close, period)
    std = close.rolling(period).std()
    upper = mid + std_dev * std
    lower = mid - std_dev * std
    return upper, mid, lower

# ── strategy builders ─────────────────────────────────────────────────────────

def build_ma_crossover(df: pd.DataFrame, params: dict):
    """
    Entry : fast MA crosses above slow MA  +  close > trend MA (optional)
    Exit  : fast MA crosses below slow MA
    """
    close = df["close"]
    fast_type = params.get("ma_type", "ema").lower()
    fast_p  = int(params.get("fast_period", 10))
    slow_p  = int(params.get("slow_period", 30))
    trend_p = int(params.get("trend_period", 200))
    use_trend = params.get("use_trend_filter", True)

    fn = _ema if fast_type == "ema" else _sma
    fast_ma  = fn(close, fast_p)
    slow_ma  = fn(close, slow_p)
    trend_ma = fn(close, trend_p)

    cross_above = (fast_ma > slow_ma) & (fast_ma.shift(1) <= slow_ma.shift(1))
    cross_below = (fast_ma < slow_ma) & (fast_ma.shift(1) >= slow_ma.shift(1))

    entries = cross_above & (close > trend_ma if use_trend else True)
    exits   = cross_below

    return entries.fillna(False), exits.fillna(False)


def build_breakout(df: pd.DataFrame, params: dict):
    """
    Entry : close breaks above highest high of lookback window
    Exit  : close falls below lowest low of lookback window
    """
    close  = df["close"]
    high   = df["high"]
    low    = df["low"]
    window = int(params.get("breakout_window", 20))
    atr_mult = float(params.get("atr_mult_filter", 0.0))  # 0 = disabled

    roll_high = high.shift(1).rolling(window).max()
    roll_low  = low.shift(1).rolling(window).min()

    entries = close > roll_high
    exits   = close < roll_low

    if atr_mult > 0:
        atr = (high - low).rolling(14).mean()
        entries = entries & ((close - roll_high) > atr_mult * atr)

    return entries.fillna(False), exits.fillna(False)


def build_rsi_trend(df: pd.DataFrame, params: dict):
    """
    Entry : RSI crosses above oversold level AND close above trend MA
    Exit  : RSI crosses above overbought level  OR  close below trend MA
    """
    close     = df["close"]
    rsi_p     = int(params.get("rsi_period", 14))
    oversold  = float(params.get("rsi_oversold", 40))
    overbought= float(params.get("rsi_overbought", 70))
    trend_p   = int(params.get("trend_period", 50))
    ma_type   = params.get("ma_type", "ema").lower()

    fn       = _ema if ma_type == "ema" else _sma
    rsi      = _rsi(close, rsi_p)
    trend_ma = fn(close, trend_p)

    rsi_cross_up   = (rsi > oversold)  & (rsi.shift(1) <= oversold)
    rsi_cross_down = (rsi > overbought) & (rsi.shift(1) <= overbought)

    entries = rsi_cross_up & (close > trend_ma)
    exits   = rsi_cross_down | (close < trend_ma)

    return entries.fillna(False), exits.fillna(False)


def build_macd_trend(df: pd.DataFrame, params: dict):
    """
    Entry : MACD histogram flips positive AND close > trend MA
    Exit  : MACD histogram flips negative
    """
    close   = df["close"]
    fast    = int(params.get("macd_fast", 12))
    slow    = int(params.get("macd_slow", 26))
    signal  = int(params.get("macd_signal", 9))
    trend_p = int(params.get("trend_period", 50))
    ma_type = params.get("ma_type", "ema").lower()

    fn = _ema if ma_type == "ema" else _sma
    _, _, hist = _macd(close, fast, slow, signal)
    trend_ma   = fn(close, trend_p)

    entries = (hist > 0) & (hist.shift(1) <= 0) & (close > trend_ma)
    exits   = (hist < 0) & (hist.shift(1) >= 0)

    return entries.fillna(False), exits.fillna(False)


def build_bb_squeeze(df: pd.DataFrame, params: dict):
    """
    Bollinger Band squeeze breakout:
    Entry : close breaks above upper band after a squeeze (narrow bands)
    Exit  : close falls below middle band
    """
    close      = df["close"]
    period     = int(params.get("bb_period", 20))
    std_dev    = float(params.get("bb_std", 2.0))
    squeeze_th = float(params.get("squeeze_threshold", 0.03))  # band width / mid

    upper, mid, lower = _bollinger(close, period, std_dev)
    band_width   = (upper - lower) / mid
    squeeze_mask = band_width.shift(1) < squeeze_th

    entries = (close > upper) & squeeze_mask
    exits   = close < mid

    return entries.fillna(False), exits.fillna(False)


# ── strategy dispatch ────────────────────────────────────────────────────────

STRATEGY_BUILDERS = {
    "ma_crossover": build_ma_crossover,
    "breakout":     build_breakout,
    "rsi_trend":    build_rsi_trend,
    "macd_trend":   build_macd_trend,
    "bb_squeeze":   build_bb_squeeze,
}


def run_backtest(
    df: pd.DataFrame,
    strategy_type: str,
    params: dict,
    initial_cash: float = 10_000.0,
    fees: float = 0.001,
    sl_stop: float | None = None,
    tp_stop: float | None = None,
) -> dict[str, Any]:
    """
    Run a VectorBT backtest and return comprehensive performance metrics.

    Args:
        df             : OHLCV DataFrame (indexed by datetime)
        strategy_type  : One of STRATEGY_BUILDERS keys
        params         : Strategy-specific parameter dict
        initial_cash   : Starting capital
        fees           : Per-trade fee fraction (0.001 = 0.1%)
        sl_stop        : Stop-loss fraction below entry (e.g. 0.05 = 5%)
        tp_stop        : Take-profit fraction above entry (e.g. 0.15 = 15%)

    Returns:
        Dict with metrics and equity curve data points.
    """
    if strategy_type not in STRATEGY_BUILDERS:
        raise ValueError(
            f"Unknown strategy '{strategy_type}'. "
            f"Choose from: {list(STRATEGY_BUILDERS.keys())}"
        )

    entries, exits = STRATEGY_BUILDERS[strategy_type](df, params)

    close = df["close"]

    pf_kwargs = dict(
        close=close,
        entries=entries,
        exits=exits,
        init_cash=initial_cash,
        fees=fees,
        freq="1D",
    )
    if sl_stop is not None:
        pf_kwargs["sl_stop"] = sl_stop
    if tp_stop is not None:
        pf_kwargs["tp_stop"] = tp_stop

    pf = vbt.Portfolio.from_signals(**pf_kwargs)

    # ── collect metrics ──────────────────────────────────────────────────────
    stats = pf.stats()

    total_return   = float(pf.total_return())
    sharpe         = float(pf.sharpe_ratio())
    sortino        = float(pf.sortino_ratio()) if hasattr(pf, "sortino_ratio") else None
    max_dd         = float(pf.max_drawdown())
    win_rate       = float(stats.get("Win Rate [%]", 0.0)) / 100.0
    total_trades   = int(stats.get("Total Trades", 0))
    profit_factor  = float(stats.get("Profit Factor", 0.0)) if stats.get("Profit Factor") is not None else None
    avg_trade_dur  = str(stats.get("Avg Winning Trade Duration", "N/A"))

    # Equity curve (downsample to 200 points for API payload size)
    equity_curve = pf.value()
    step = max(1, len(equity_curve) // 200)
    sampled = equity_curve.iloc[::step]
    equity_data = [
        {"date": str(idx.date()), "value": round(float(v), 2)}
        for idx, v in sampled.items()
    ]

    # Buy-and-hold benchmark
    bh_return = float((close.iloc[-1] / close.iloc[0]) - 1)

    return {
        "strategy_type": strategy_type,
        "params": params,
        "metrics": {
            "total_return_pct":   round(total_return * 100, 2),
            "sharpe_ratio":       round(sharpe, 3),
            "sortino_ratio":      round(sortino, 3) if sortino is not None else None,
            "max_drawdown_pct":   round(max_dd * 100, 2),
            "win_rate_pct":       round(win_rate * 100, 2),
            "total_trades":       total_trades,
            "profit_factor":      round(profit_factor, 3) if profit_factor else None,
            "avg_trade_duration": avg_trade_dur,
            "buy_hold_return_pct": round(bh_return * 100, 2),
            "alpha_pct":          round((total_return - bh_return) * 100, 2),
        },
        "equity_curve": equity_data,
        "data_range": {
            "start": str(df.index[0].date()),
            "end":   str(df.index[-1].date()),
            "candles": len(df),
        },
    }
