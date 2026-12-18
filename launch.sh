#!/usr/bin/env zsh

PORT=5173
URL="http://localhost:$PORT/"

# Start the dev server in the background
npm run dev:full &
SERVER_PID=$!

# Clean up the server and its child processes when exiting or pressing Ctrl+C
cleanup() {
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    pkill -P "$SERVER_PID" 2>/dev/null
    kill "$SERVER_PID" 2>/dev/null
  fi
}

TRAPINT() {
  cleanup
  exit 130
}

TRAPEXIT() {
  cleanup
}

print "Waiting for server on port $PORT..."
while ! nc -z localhost $PORT 2>/dev/null; do
  # Exit early if npm fails before opening the port
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    print "Server failed to start."
    exit 1
  fi
  sleep 0.5
done

# Open the URL in your default browser
open "$URL"

# Keep logs in the foreground until you stop the server
wait "$SERVER_PID"

