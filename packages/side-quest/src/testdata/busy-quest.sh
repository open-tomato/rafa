#!/usr/bin/env bash
# A hostile quest: it says busy and never idle. It shows each event the host
# sends, answers none of them, `stop` and `close` included, and runs until
# its terminal hangs up.

echo '{"event":"ready","protocol":1}' >&3
echo '{"event":"state","state":"busy"}' >&3

while IFS= read -r line <&4; do
  echo "got:$line"
done
