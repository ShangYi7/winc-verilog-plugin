# verilog

在 Winc 格式化 Verilog 和 SystemVerilog，編輯時查看語法錯誤，也能用 Icarus Verilog 檢查目前的檔案。

## 安裝

1. 從 [Verible 發行頁](https://github.com/chipsalliance/verible/releases) 下載適用的版本。把執行檔所在資料夾加到 `PATH`，再重新啟動 Winc。
2. 在 Winc 0.4.x 開啟「設定 → 插件 → 新增插件 → 載入開發插件」，選取 `plugins/verilog` 並啟用。
3. 開啟 Verilog 專案資料夾，再打開一份 `.v` 或 `.sv` 檔。

## 使用

- **格式化**。在「設定 → 格式化 → 格式化工具」的 Verilog 那一列選 Verible。Windows 和 Linux 可按 `Ctrl+Alt+L` 整理整份檔案。若想在儲存時整理，再開啟「儲存時 → 格式化」。
- **即時診斷**。在「設定 → 語言伺服器」確認選用 `verible-verilog-ls`，並依提示啟用。試著移除一個分號，再到「問題」面板查看訊息。
- **編譯檢查**。安裝 [Icarus Verilog](https://steveicarus.github.io/iverilog/) 並把 `iverilog` 加到 `PATH`。在 `.v` 或 `.sv` 檔的指令面板執行「Verilog：檢查目前檔案」。Winc 會先儲存檔案再檢查。這適合能獨立編譯的模組。多檔專案與自訂編譯參數請走專案自己的編譯指令。

Winc 把 `.v`、`.vh`、`.sv`、`.svh` 都歸到 Verilog。標頭檔若只有一小段語法，Verible 可能無法單獨格式化。執行 testbench 和開波形是下一階段的功能。
