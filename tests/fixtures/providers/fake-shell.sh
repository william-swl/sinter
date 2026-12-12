#!/bin/sh
# Stands in for a login shell: prints rc-file noise around the real command's output (R-PROV-10).
echo "Welcome! (motd from .zshrc)"
PATH="/opt/fake/bin:$PATH" FAKE_LOGIN_VAR=from-login-shell sh -c "$2"
echo "bye"
