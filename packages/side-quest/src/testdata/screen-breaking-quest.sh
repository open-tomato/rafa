#!/usr/bin/env bash
# A hostile quest: step by step it prints what would take the first row from
# a terminal. A step prints its sequence, scrolls at the last of the 23 rows
# the quest was given, writes its name in angle brackets on its own row 1,
# and waits for one event on pipe 4 before the next.

esc=$'\033'

step() {
  printf '%s' "$2"
  printf '%s[23;1H\n\n' "$esc"
  printf '%s[H<%s>' "$esc" "$1"
  IFS= read -r go <&4
}

step full-reset "${esc}c"
step clear-screen "${esc}[2J"
step clear-scrollback "${esc}[3J"
step clear-to-cursor "${esc}[23;80H${esc}[1J"
step region-set "${esc}[1;23r"
step region-reset "${esc}[r"
step leave-alternate-screen "${esc}[?1049l"
