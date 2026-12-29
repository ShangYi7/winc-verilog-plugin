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

Winc 把 `.v`、`.vh`、`.sv`、`.svh` 都歸到 Verilog。標頭檔若只有一小段語法，Verible 可能無法單獨格式化。

## 執行 testbench

安裝 Icarus Verilog 與 Node.js，把 `iverilog`、`vvp` 和 `node` 加到 `PATH`。開啟 testbench，在指令面板執行「Verilog：執行目前的 testbench」，確認後就會開始編譯和模擬。成功時會跳出輸出視窗。編譯失敗時，可從「問題」面板跳到錯誤位置。

若 testbench 需要其他模組，在 testbench 同一層放一個 `iverilog.f`，用 Icarus 的命令檔格式列出相依檔案。路徑從 testbench 所在的資料夾算起，目前開啟的 testbench 會自動加入編譯。若需要指定頂層模組，可在清單中用 `-s` 指定。

模擬會在 testbench 所在的資料夾執行。`$dumpfile` 等系統任務可能寫入檔案，請執行你信任的 testbench。編譯與模擬各自最多執行 30 秒。

## 開啟波形

在本機安裝 [GTKWave](https://github.com/gtkwave/gtkwave)，把 `gtkwave` 執行檔所在的資料夾加到 `PATH`，再重新啟動 Winc。

- 在檔案樹對 `.vcd` 或 `.fst` 按右鍵，選「Verilog：開啟波形」。
- 也可以留在 testbench，從右鍵選單或指令面板執行同一個指令。插件會優先開啟同資料夾、同名的波形。若沒有同名檔且資料夾只有一份波形，就直接開啟它。有多份候選時，請到檔案樹選擇。

GTKWave 開啟後，在左邊展開模組、選取訊號，再按 `Append` 加到波形面板。

如果目前的 testbench 沒有輸出波形，可在測試模組的 `initial` 區塊加上 `$dumpfile("tb.vcd");` 和 `$dumpvars(0, tb);`，其中 `tb` 換成實際的模組名稱。重新執行 testbench 產生波形後再開啟。
