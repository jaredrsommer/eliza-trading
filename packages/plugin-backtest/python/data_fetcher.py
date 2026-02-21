"""
Historical OHLCV data fetcher using CCXT.
Fetches candle data from exchanges like Binance, Coinbase, Kraken.
"""
import ccxt
import pandas as pd
from datetime import datetime, timezone
from typing import Optional


SUPPORTED_EXCHANGES = ["binance", "coinbase", "kraken", "bybit", "okx"]


def fetch_ohlcv(
    symbol: str,
    timeframe: str = "1d",
    since_days: int = 365,
    exchange_id: str = "binance",
    limit: int = 1000,
) -> pd.DataFrame:
    """
    Fetch OHLCV candles from a crypto exchange.

    Args:
        symbol: Trading pair e.g. 'BTC/USDT'
        timeframe: Candle timeframe: '1m','5m','15m','1h','4h','1d','1w'
        since_days: How many days of history to fetch
        exchange_id: Exchange to use (binance, coinbase, kraken, bybit, okx)
        limit: Max candles per request (exchange-dependent, usually 500-1000)

    Returns:
        DataFrame with columns: open, high, low, close, volume
        Indexed by UTC datetime.
    """
    if exchange_id not in SUPPORTED_EXCHANGES:
        raise ValueError(f"Unsupported exchange '{exchange_id}'. Choose from: {SUPPORTED_EXCHANGES}")

    exchange_class = getattr(ccxt, exchange_id)
    exchange = exchange_class({"enableRateLimit": True})

    since_ms = int(
        (datetime.now(timezone.utc).timestamp() - since_days * 86400) * 1000
    )

    all_candles = []
    while True:
        candles = exchange.fetch_ohlcv(symbol, timeframe, since=since_ms, limit=limit)
        if not candles:
            break
        all_candles.extend(candles)
        if len(candles) < limit:
            break
        since_ms = candles[-1][0] + 1

    if not all_candles:
        raise ValueError(f"No data returned for {symbol} on {exchange_id}")

    df = pd.DataFrame(
        all_candles, columns=["timestamp", "open", "high", "low", "close", "volume"]
    )
    df["timestamp"] = pd.to_datetime(df["timestamp"], unit="ms", utc=True)
    df.set_index("timestamp", inplace=True)
    df = df[~df.index.duplicated(keep="last")].sort_index()
    df = df.astype(float)
    return df
