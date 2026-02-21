#!/usr/bin/env bash
# Start the VectorBT backtest service
# Usage: ./start.sh [port]

PORT=${1:-8765}
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

cd "$SCRIPT_DIR"

if ! python3 -c "import vectorbt" 2>/dev/null; then
    echo "Installing Python dependencies..."
    pip install -r requirements.txt
fi

echo "Starting Eliza Backtest Service on port $PORT..."
uvicorn main:app --host 0.0.0.0 --port "$PORT" --reload
