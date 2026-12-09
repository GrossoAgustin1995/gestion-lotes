#!/bin/sh
set -e
npx esbuild src/app.js --bundle --format=esm --minify --target=es2020 --outfile=public/app.js
sed "s/__VERSION__/lotes-$(date +%Y%m%d%H%M%S)/" sw.template.js > public/sw.js
