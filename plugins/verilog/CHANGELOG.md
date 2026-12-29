# 更新紀錄

## 2026-12-29（0.2.0）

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
