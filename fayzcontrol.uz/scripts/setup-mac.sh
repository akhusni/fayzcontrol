#!/usr/bin/env bash
set -euo pipefail

# Fayz Medical House — macOS development environment bootstrap script.
# Run from the repository root: ./fayzcontrol.uz/scripts/setup-mac.sh

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APP_DIR="$REPO_ROOT/fayzcontrol.uz"

echo "=== Fayz Medical House — macOS Setup ==="
echo "Repo root: $REPO_ROOT"

# 1. Check Homebrew
if ! command -v brew >/dev/null 2>&1; then
  echo "[!] Homebrew not found. Install it first from https://brew.sh and re-run this script."
  exit 1
fi

# 2. Install system tools if missing
for pkg in git python@3.12 node mysql@8.0; do
  if ! brew list "$pkg" >/dev/null 2>&1; then
    echo ">>> Installing $pkg via Homebrew..."
    brew install "$pkg"
  else
    echo "[OK] $pkg already installed"
  fi
done

# Ensure mysql@8.0 is on PATH for this session if keg-only
MYSQL_PREFIX="$(brew --prefix mysql@8.0 2>/dev/null || true)"
if [[ -n "$MYSQL_PREFIX" && -d "$MYSQL_PREFIX/bin" ]]; then
  export PATH="$MYSQL_PREFIX/bin:$PATH"
fi

# 3. Configure git remotes & identity
cd "$REPO_ROOT"
if ! git remote get-url upstream >/dev/null 2>&1; then
  echo ">>> Adding upstream remote..."
  git remote add upstream https://github.com/hashenami-bit/fayzcontrol-uz.git
else
  echo "[OK] upstream remote already configured"
fi

# 4. Create Python 3.12 virtual environment and install dependencies
PYTHON_BIN="$(brew --prefix python@3.12)/bin/python3.12"
if [[ ! -x "$PYTHON_BIN" ]]; then
  PYTHON_BIN="$(command -v python3)"
fi

if [[ ! -d "$REPO_ROOT/.venv" ]]; then
  echo ">>> Creating Python virtual environment at $REPO_ROOT/.venv..."
  "$PYTHON_BIN" -m venv "$REPO_ROOT/.venv"
fi

echo ">>> Installing Python dependencies..."
"$REPO_ROOT/.venv/bin/pip" install --upgrade pip
"$REPO_ROOT/.venv/bin/pip" install -r "$APP_DIR/requirements.txt"

# 5. Prepare db_config.json if absent
if [[ ! -f "$APP_DIR/db_config.json" ]]; then
  cp "$APP_DIR/db_config.example.json" "$APP_DIR/db_config.json"
  chmod 600 "$APP_DIR/db_config.json"
  echo "[!] Created $APP_DIR/db_config.json from example — edit it or overwrite it with your real config."
else
  chmod 600 "$APP_DIR/db_config.json"
  echo "[OK] $APP_DIR/db_config.json already exists (permissions set to 600)"
fi

echo ""
echo "=== Setup Complete ==="
echo "Next steps:"
echo "  1. Start MySQL (if using local DB):  brew services start mysql@8.0"
echo "  2. Activate virtualenv:              source .venv/bin/activate"
echo "  3. Verify DB & load schema if new:"
echo "       cd fayzcontrol.uz"
echo "       mysql -u <user> -p <db> < data/schema.mysql.sql"
echo "       mysql -u <user> -p <db> < data/seed_data.sql"
echo "       python3 install.py"
echo "  4. Start the server:                 python3 server.py 3000"
