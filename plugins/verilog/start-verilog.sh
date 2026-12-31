#!/bin/sh

# Winc 安裝 ZIP 時才會解開執行封裝，開發資料夾直接執行原始碼。
plugin_dir=${0%/*}
if [ -x "$plugin_dir/.winc-bin/node" ] && [ -f "$plugin_dir/.winc-bin/app/open-waveform.mjs" ]; then
  exec "$plugin_dir/.winc-bin/node" "$plugin_dir/.winc-bin/app/open-waveform.mjs"
fi
exec node "$plugin_dir/open-waveform.mjs"
