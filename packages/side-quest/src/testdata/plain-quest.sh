#!/usr/bin/env bash
# A plain program: it knows no contract. It shows its window's size when
# that changes, and runs until its terminal hangs up.

trap 'echo "size:$(stty size)"' WINCH
echo 'plain'

while :; do sleep 0.05; done
