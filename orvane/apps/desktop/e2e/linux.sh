#!/bin/sh
# Lance le test de bout en bout dans un écran virtuel, avec un bus de session et
# un gestionnaire de fenêtres, comme sur un vrai bureau.
exec dbus-run-session -- xvfb-run -a -s "-screen 0 1440x900x24" sh -c '
  openbox & wm=$!
  node "$0" "$@"; code=$?
  kill $wm
  exit $code
' "$(dirname "$0")/app.mjs" "$@"
