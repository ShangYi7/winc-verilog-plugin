# 更新紀錄

## 2026-12-29（0.2.0）

- 修復 Winc 將 testbench 指令名稱、執行確認與缺少工具的提示顯示為問號的問題。將設定檔中損壞的字串改回 UTF-8 繁體中文。
  - 修改檔案 `plugins/verilog/plugin.json`、`plugins/verilog/CHANGELOG.md`
- 修復 testbench 正常呼叫 `$finish` 時，被「問題」面板當成編譯錯誤的問題。模擬指令只把 Icarus 的錯誤與警告格式列為診斷。
  - 修改檔案 `plugins/verilog/plugin.json`、`plugins/verilog/CHANGELOG.md`
- 新增「Verilog：執行目前的 testbench」。Winc 用 `iverilog` 編譯、用 `vvp` 執行，並顯示模擬輸出和編譯錯誤。
- `run-testbench.mjs` 讀取同層的 `iverilog.f`，將編譯產物放入每次執行專用的暫存目錄，結束後清除。
- 修改檔案
  - `plugins/verilog/plugin.json`
  - `plugins/verilog/run-testbench.mjs`
  - `plugins/verilog/README.md`
  - `plugins/verilog/CHANGELOG.md`

## 2026-12-29（0.1.0）

- 在 Winc 的 Verilog 格式化工具清單加入 Verible，並由 `verible-verilog-ls` 提供即時診斷。
- 新增「Verilog：檢查目前檔案」。用 `iverilog -g2012 -tnull` 檢查獨立模組，並擷取錯誤檔案與行號。
- 修改檔案
  - `plugins/verilog/plugin.json`
  - `plugins/verilog/README.md`
  - `plugins/verilog/CHANGELOG.md`
