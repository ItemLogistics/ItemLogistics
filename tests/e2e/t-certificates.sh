#!/bin/bash
# t-certificates.sh <port>: Settings > Certificates of an app as installed (t-certificates.mjs), started as t-network.sh says.
exec bash "$(dirname "$0")/t-network.sh" "$1" t-certificates
