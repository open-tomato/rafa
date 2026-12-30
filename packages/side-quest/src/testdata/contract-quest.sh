#!/usr/bin/env bash
# A quest that speaks the contract: it writes events to pipe 3, reads the
# host's from pipe 4, and shows each one it got on its terminal.
# PRINT_ENV names one environment variable to show first.

if [ -t 0 ] && [ -t 1 ]; then echo 'tty:yes'; fi
if [ -n "${PRINT_ENV:-}" ]; then echo "$PRINT_ENV=${!PRINT_ENV:-}"; fi
echo '{"event":"ready","protocol":1}' >&3

while IFS= read -r line <&4; do
  echo "got:$line"
  case "$line" in
    *'"stop"'*)
      echo '{"event":"result","type":"fixture.done","typeVersion":1,"outcome":"stopped","summary":"stopped","data":{}}' >&3
      exit 0
      ;;
  esac
done
