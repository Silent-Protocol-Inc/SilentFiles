#!/usr/bin/env bash
# Prepares apt on a runner: only the servers of Ubuntu, short waits and new tries. Then installs the packages that are named.
# The runner also lists servers of others, such as Microsoft. One that is out of reach stops every installation.
set -euo pipefail
sudo find /etc/apt/sources.list.d -type f ! -name 'ubuntu*' -delete
echo 'Acquire { Retries "3"; http::Timeout "20"; https::Timeout "20"; }' | sudo tee /etc/apt/apt.conf.d/80patience > /dev/null
[ $# -eq 0 ] || { sudo apt-get update -q; sudo apt-get install -qy "$@"; }
