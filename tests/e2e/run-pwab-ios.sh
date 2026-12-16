#!/bin/bash
# run-pwab-ios.sh <port> <shotDir>: t-pwab-ios.mjs in the local Playwright image (WebKit needs Ubuntu's libraries).
H=$(cd "$(dirname "$0")" && pwd); mkdir -p "$2"
exec docker run --rm --pull=never --network host --user "$(id -u):$(id -g)" -e HOME=/tmp -e PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
  -v "$H:/h:ro" -v "$2:/shots" -w /h mcr.microsoft.com/playwright:v1.61.0-noble node t-pwab-ios.mjs "$1" /shots
