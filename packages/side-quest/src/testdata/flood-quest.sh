#!/usr/bin/env bash
# A hostile quest: it floods its event pipe with one long line, then sends a
# valid event. The long line is a well-formed result whose summary is
# FLOOD_BYTES letters, so nothing but its length can be why a host drops it.

printf '%s' '{"event":"result","type":"fixture.flood","typeVersion":1,"outcome":"done","data":{},"summary":"' >&3
head -c "${FLOOD_BYTES:?}" /dev/zero | LC_ALL=C tr '\0' 'x' >&3
printf '%s\n' '"}' >&3
echo '{"event":"state","state":"idle"}' >&3
echo 'flooded'
