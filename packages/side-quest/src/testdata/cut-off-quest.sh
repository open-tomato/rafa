#!/usr/bin/env bash
# A hostile quest: it says ready, then exits in the middle of writing its
# result, so that line never gets its newline. CUT_LINE is what it wrote of
# that line when it went.

echo '{"event":"ready","protocol":1}' >&3
printf '%s' "${CUT_LINE:?}" >&3
echo 'cut-off'
exit 9
