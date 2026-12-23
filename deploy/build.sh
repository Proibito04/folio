#!/bin/sh
# Runs before the service starts. Builds only when the code changed, and keeps
# the previous build if the new one fails, so Folio always comes back.
# Usage: build.sh /path/to/node
#        build.sh --inputs  lists what a build depends on
#        build.sh --check   fails if the current build is older than that
node=$1
inputs='app components lib scripts next.config.ts tsconfig.json package.json package-lock.json'
cd "$(dirname "$0")/.." || exit 1
if [ -d public ]; then inputs="$inputs public"; fi
if [ "$1" = --inputs ]; then
  echo "$inputs"
  exit 0
fi

if [ -f .next/BUILD_ID ]; then
  # shellcheck disable=SC2086 # One argument for each path.
  changed=$(find $inputs -newer .next/BUILD_ID | head -n 1)
  if [ -z "$changed" ]; then
    echo 'The build is up to date.'
    exit 0
  fi
  if [ "$1" = --check ]; then exit 1; fi
  rm -rf .next.previous
  cp -a .next .next.previous || exit 1
elif [ "$1" = --check ]; then
  exit 1
fi

if "$node" node_modules/next/dist/bin/next build; then
  rm -rf .next.previous
elif [ -d .next.previous ]; then
  echo 'The build failed. Starting the previous version.' >&2
  rm -rf .next
  mv .next.previous .next
else
  exit 1
fi
