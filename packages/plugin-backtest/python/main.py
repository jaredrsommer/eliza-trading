"""
FastAPI server exposing backtesting and data-fetching endpoints.

Start with:
    uvicorn main:app --host 0.0.0.0 --port 8765 --reload

Endpoints:
    POST /backtest      - Run a full backtest
    POST /optimize      - Grid-search parameter space
    GET  /strategies    - List supported strategy types
    GET  /health        - Liveness check
"""
import os
import itertools
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from typing import Any, Optional
from dotenv import load_dotenv

from data_fetcher import fetch_ohlcv
from backtest_engine import run_backtest, STRATEGY_BUILDERS

load_dotenv()
app = FastAPI(title="Eliza Backtest Service", version="1.0.0")


# ── request / response models ─────────────────────────────────────────────────

class BacktestRequest(BaseModel):
    symbol: str = Field("BTC/USDT", description="Trading pair, e.g. BTC/USDT")
    timeframe: str = Field("1d", description="Candle timeframe: 1m,5m,15m,1h,4h,1d")
    since_days: int = Field(365, ge=30, le=1825, description="Days of history")
    exchange: str = Field("binance", description="Exchange: binance,coinbase,kraken,bybit")
    strategy_type: str = Field(..., description="Strategy type from /strategies")
    params: dict = Field(default_factory=dict, description="Strategy parameters")
    initial_cash: float = Field(10_000.0, gt=0)
    fees: float = Field(0.001, ge=0, le=0.05)
    sl_stop: Optional[float] = Field(None, ge=0.001, le=0.5, description="Stop-loss fraction")
    tp_stop: Optional[float] = Field(None, ge=0.001, le=2.0, description="Take-profit fraction")


class OptimizeRequest(BaseModel):
    symbol: str = "BTC/USDT"
    timeframe: str = "1d"
    since_days: int = 365
    exchange: str = "binance"
    strategy_type: str
    param_grid: dict[str, list] = Field(
        ...,
        description="Dict of param_name -> list of values to try. "
                    "E.g. {'fast_period': [5,10,20], 'slow_period': [30,50,100]}"
    )
    initial_cash: float = 10_000.0
    fees: float = 0.001
    optimize_metric: str = Field(
        "sharpe_ratio",
        description="Metric to maximize: sharpe_ratio | total_return_pct | sortino_ratio"
    )
    top_n: int = Field(5, ge=1, le=20)


# ── endpoints ─────────────────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/strategies")
def list_strategies():
    descriptions = {
        "ma_crossover": "Fast/slow MA crossover with optional trend filter",
        "breakout":     "Price breakout above rolling high / below rolling low",
        "rsi_trend":    "RSI oversold entry with trend MA confirmation",
        "macd_trend":   "MACD histogram crossover with trend MA filter",
        "bb_squeeze":   "Bollinger Band squeeze breakout",
    }
    return {
        "strategies": [
            {"type": k, "description": v}
            for k, v in descriptions.items()
        ]
    }


@app.post("/backtest")
def backtest(req: BacktestRequest):
    try:
        df = fetch_ohlcv(
            symbol=req.symbol,
            timeframe=req.timeframe,
            since_days=req.since_days,
            exchange_id=req.exchange,
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Data fetch error: {e}")

    try:
        result = run_backtest(
            df=df,
            strategy_type=req.strategy_type,
            params=req.params,
            initial_cash=req.initial_cash,
            fees=req.fees,
            sl_stop=req.sl_stop,
            tp_stop=req.tp_stop,
        )
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Backtest error: {e}")

    return result


@app.post("/optimize")
def optimize(req: OptimizeRequest):
    """
    Grid-search over param_grid and return the top_n best parameter sets.
    """
    valid_metrics = {"sharpe_ratio", "total_return_pct", "sortino_ratio", "win_rate_pct"}
    if req.optimize_metric not in valid_metrics:
        raise HTTPException(
            status_code=400,
            detail=f"optimize_metric must be one of {valid_metrics}"
        )

    # Validate grid size to prevent runaway jobs
    total_combos = 1
    for vals in req.param_grid.values():
        total_combos *= len(vals)
    if total_combos > 500:
        raise HTTPException(
            status_code=400,
            detail=f"Grid has {total_combos} combinations (max 500). Reduce param_grid."
        )

    try:
        df = fetch_ohlcv(
            symbol=req.symbol,
            timeframe=req.timeframe,
            since_days=req.since_days,
            exchange_id=req.exchange,
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Data fetch error: {e}")

    keys = list(req.param_grid.keys())
    value_lists = [req.param_grid[k] for k in keys]
    results = []

    for combo in itertools.product(*value_lists):
        params = dict(zip(keys, combo))
        try:
            res = run_backtest(
                df=df,
                strategy_type=req.strategy_type,
                params=params,
                initial_cash=req.initial_cash,
                fees=req.fees,
            )
            score = res["metrics"].get(req.optimize_metric)
            if score is not None and not (score != score):  # NaN check
                results.append({
                    "params": params,
                    "metrics": res["metrics"],
                    "score": score,
                })
        except Exception:
            continue

    if not results:
        raise HTTPException(status_code=422, detail="All parameter combinations failed.")

    results.sort(key=lambda x: x["score"], reverse=True)

    return {
        "optimize_metric": req.optimize_metric,
        "total_combinations_tested": len(results),
        "top_results": results[: req.top_n],
        "data_range": {
            "symbol": req.symbol,
            "timeframe": req.timeframe,
            "since_days": req.since_days,
        },
    }
