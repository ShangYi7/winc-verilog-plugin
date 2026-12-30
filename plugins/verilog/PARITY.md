# 與 VS Code HDL 外掛的功能比較

比較對象是 `mshr-h/vscode-verilog-hdl-support` 1.29.1。外掛只用來核對功能，Winc 版沿用本專案的程式、語法與片段。上游原始碼採 MIT 授權，其內含第三方元件另有聲明。 [功能清單](https://github.com/mshr-h/vscode-verilog-hdl-support) · [1.29.1 功能宣告](https://raw.githubusercontent.com/mshr-h/vscode-verilog-hdl-support/main/package.json) · [上游授權](https://github.com/mshr-h/vscode-verilog-hdl-support/blob/main/LICENSE) · [第三方聲明](https://github.com/mshr-h/vscode-verilog-hdl-support/blob/main/THIRD_PARTY_NOTICES.md)

| 功能 | 接手時 | 本次交付 |
| --- | --- | --- |
| Verilog、SystemVerilog、VHDL、Verilog-AMS、UCF、SDC、XDC、Tcl、UPF、filelist 高亮 | 已有，少 `.vho` 和 `.tm` | 補副檔名。`.fl`、`.flist` 及已知清單檔名可用。 |
| Verilog、SystemVerilog、Verilog-AMS 片段 | 已有，部分觸發字重複，進階模板未編譯驗證 | 候選顯示程式碼預覽，依方言提供模板或片段。18 個 Verilog／SystemVerilog 階梯模板通過 Icarus，區塊與型別片段以所在語法情境編譯。入口是一般補全或 `Ctrl+Space`。 |
| 關鍵字、巨集、系統常式、目前與已開啟檔案符號補全 | 已有，數字可能得到整份候選 | 常用保留字優先。數字、註解與字串由同一入口排除。名稱內含數字的符號仍可補全。 |
| 非作用前處理器區域 | 已有 | 支援檔內巨集、外掛設定、專案巨集與巢狀條件。透明度由 Winc 主題的註解色決定，少了 VS Code 上游的獨立透明度設定。 |
| Universal Ctags 補全、文件符號、Hover、跳轉、Peek、模組實例化 | 已有 | 編輯器選單保留各項操作，Doctor 找得到 Ctags 路徑。未開啟檔案的 Ctags 補全須由使用者啟用。模組實例可編輯參數和具名埠口。 |
| Icarus、ModelSim、Verilator、Vivado `xvlog`、Slang、Verible lint | 已有，大多只靠 `PATH` | 可指定工具或路徑，加入本機自動偵測。開檔與儲存時執行須啟用。Windows 支援 `.cmd`／`.bat` 與含空白的路徑。批次啟動器遇到 `%`、`&` 等無法安全傳遞的值時會以目前語言提示，原生程式仍可使用這些路徑。 |
| WSL | 較弱，只列發行版 | Doctor 可列出發行版。選用 Verilator 或 Slang 且開啟 WSL 後會查找該環境的工具，並轉換外掛傳入的來源與 include 路徑。這條執行路徑仍待對應 WSL 工具實測。 |
| 格式化工具 | 三種外部工具已接上，缺少自動選擇和內建格式化 | 自動選擇 Verible、verilog-format 或 iStyle。SystemVerilog 與 Verilog-AMS 自動模式只選 Verible 或內建。內建模式整理行首、行尾與常用語元間距，保留註解、字串、跳脫識別字、數值、混合換行及可能受空白影響的巨集。Doctor 顯示預計與上次使用的格式化工具。 |
| VCD、外部波形檢視 | 已有內建 VCD 與 VaporView WCP，FST 入口曾提前拒絕 | 補上 FST 路徑。支援 Surfer、GTKWave 和 VaporView WCP。VaporView 須由使用者啟用其 WCP 端點，內建 VCD 上限是 16 MiB。 |
| svls、Veridian、HDL Checker、Verible、vhdl_ls、tclsp | 已有，可各自設定 | Doctor 會找已安裝的執行檔。啟用和選擇由 Winc 語言伺服器設定控制，仍少了上游可多選語言伺服器的外掛設定。 |
| Doctor | 已有，會執行外部工具查版本 | 檔案樹可直接開啟 Doctor。透過檔案系統找工具與專案資料，僅 WSL 查詢會呼叫 WSL。顯示路徑類型、頂層及 testbench 候選、標頭檔、filelist 和波形路徑。 |
| Testbench 執行與模擬刺激編輯 | 已有，超出上游穩定版範圍 | Icarus 可從 `PATH` 或常見 Windows 安裝位置找到。未提供專案設定時，能找同層或專案根目錄的 `iverilog.f` 和常見 include 目錄。頂層有多個可能時，由使用者在設定或清單指定。 |

## Winc 0.4.0 的宿主行為

- 外掛準備了繁中、簡中與英文介面字串。執行期會遵從 Winc 語系，並辨識 `zh-TW` 設定。此版本 Winc 會將 `zh-TW` 折回 `zh-CN` 給外掛，宿主渲染的外掛名稱、選單與設定仍依宿主的語系配對。
- 外掛可以過濾經過其轉換流程的 LSP 候選。Winc 自己的個人或專案片段由 Winc 管理。外掛自己的片段全部經過語法檢查入口。
- 語言伺服器生命週期由 Winc 管理。Doctor 的工具清單表示檔案已找到，實際服務狀態請看 Winc 狀態列。
- 此版未新增清單中的檔案或執行程式權限。Winc 會為 `main.completion` 的轉換模式產生新版主行程啟動權限，更新既有開發外掛時請允許重新啟動權限。若設定畫面沒有重新授權入口，移除後重新以開發外掛加入。

## 驗證範圍

- 在獨立設定的 Winc 0.4.0，實際輸入 `mod`（同檔有 `mode`）、數字索引、延遲、實數、進位數字、註解、字串與含數字名稱。檢查候選首選、模板程式碼預覽、Tab 定位及 Enter 保留數字。
- 從 Winc 編輯器右鍵執行格式化，驗證自動使用內建、找到 Verible 後改用實際 Verible，以及明確指定內建大於自動選擇。Doctor 三語內容、上次格式化工具、設計頂層、測試平台、標頭資料夾與 filelist 透過獨立 Winc 頁面確認。批准主行程後，外掛概觀與設定沒有警告。點選皆針對測試視窗送出背景事件。
- `node --test 'tests/*.test.mjs'` 共 26 項通過。18 個階梯模板由 Icarus 編譯，另用 Icarus 和 VVP 驗證從子目錄的 testbench 找到根目錄 filelist 與 include。真實 Universal Ctags 端對端測試通過。`winc plugin check plugins/verilog` 回報 0 個錯誤、0 個警告。
- `verilog-format`、iStyle、其餘商用或選配 linter 用測試替身驗證呼叫方式。VaporView 用本機測試伺服器驗證協定。WSL 發行版已實際列出，WSL 內 Verilator／Slang、各廠商的原生程式、外部波形工具與每種語言伺服器仍待各自的實機工作區驗證。外部工具的原始診斷保留工具語言。
- 間距測試用 Icarus 編譯原始與格式化版本，再用 VVP 比對輸出。Windows 測試實際執行兩種替身啟動器，並確認不安全值在啟動前被拒絕。獨立 Winc 的「格式化文件」及「立即執行 Linter」也已點選驗證。此次沿用既有主行程權限。
