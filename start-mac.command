#!/bin/bash
# MERO SHOP — double-click this file to start the local server.
cd "$(dirname "$0")"
echo "Starting MERO SHOP local server..."
echo ""
if ! command -v node &> /dev/null; then
  echo "Node.js is not installed."
  echo "Download and install it from https://nodejs.org (choose the LTS version), then run this file again."
  read -p "Press Enter to close..."
  exit 1
fi
node server.js
read -p "Press Enter to close..."
