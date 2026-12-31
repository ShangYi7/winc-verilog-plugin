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
| 格式化工具 | 三種外部工具已接上，缺少自動選擇和內建格式化 | Verilog／SystemVerilog 依序採用使用者設定、已安裝 Verible、隨附的 Windows x64 Verible、內建格式化。verilog-format 與 iStyle 可明確選用。Verilog-AMS 自動選內建。Doctor 顯示預計與上次使用的格式化工具。 |
| VCD、外部波形檢視 | 已有內建 VCD 與 VaporView WCP，FST 入口曾提前拒絕 | 補上 FST 路徑。支援 Surfer、GTKWave 和 VaporView WCP。VaporView 須由使用者啟用其 WCP 端點，內建 VCD 上限是 16 MiB。 |
| svls、Veridian、HDL Checker、Verible、vhdl_ls、tclsp | 已有，可各自設定 | Doctor 會找已安裝的執行檔。啟用和選擇由 Winc 語言伺服器設定控制，仍少了上游可多選語言伺服器的外掛設定。 |
| Doctor | 已有，會執行外部工具查版本 | 檔案樹可直接開啟 Doctor。透過檔案系統找工具與專案資料，僅 WSL 查詢會呼叫 WSL。顯示路徑類型、頂層及 testbench 候選、標頭檔、filelist 和波形路徑。 |
| Testbench 執行與模擬刺激編輯 | 已有，超出上游穩定版範圍 | Icarus 可從 `PATH` 或常見 Windows 安裝位置找到。未提供專案設定時，能找同層或專案根目錄的 `iverilog.f` 和常見 include 目錄。頂層有多個可能時，由使用者在設定或清單指定。 |

## Winc 0.4.0 的宿主行為

- 外掛準備了繁中、簡中與英文介面字串。執行期會遵從 Winc 語系，並辨識 `zh-TW` 設定。此版本 Winc 會將 `zh-TW` 折回 `zh-CN` 給外掛，宿主渲染的外掛名稱、選單與設定仍依宿主的語系配對。
- 外掛可以過濾經過其轉換流程的 LSP 候選。Winc 自己的個人或專案片段由 Winc 管理。外掛自己的片段全部經過語法檢查入口。
- 語言伺服器生命週期由 Winc 管理。Doctor 的工具清單表示檔案已找到，實際服務狀態請看 Winc 狀態列。
- 初版補全變更沿用既有檔案與執行程式權限。Winc 會為 `main.completion` 的轉換模式產生新版主行程啟動權限。隨附 Verible 及 Git 變更行的權限列於本頁末段。

## 驗證範圍

- 在獨立設定的 Winc 0.4.0，實際輸入 `mod`（同檔有 `mode`）、數字索引、延遲、實數、進位數字、註解、字串與含數字名稱。檢查候選首選、模板程式碼預覽、Tab 定位及 Enter 保留數字。
- 從 Winc 編輯器右鍵執行格式化，驗證自動使用內建、找到 Verible 後改用實際 Verible，以及明確指定內建大於自動選擇。Doctor 三語內容、上次格式化工具、設計頂層、測試平台、標頭資料夾與 filelist 透過獨立 Winc 頁面確認。批准主行程後，外掛概觀與設定沒有警告。點選皆針對測試視窗送出背景事件。
- `node --test 'tests/*.test.mjs'` 共 26 項通過。18 個階梯模板由 Icarus 編譯，另用 Icarus 和 VVP 驗證從子目錄的 testbench 找到根目錄 filelist 與 include。真實 Universal Ctags 端對端測試通過。`winc plugin check plugins/verilog` 回報 0 個錯誤、0 個警告。
- `verilog-format`、iStyle、其餘商用或選配 linter 用測試替身驗證呼叫方式。VaporView 用本機測試伺服器驗證協定。WSL 發行版已實際列出，WSL 內 Verilator／Slang、各廠商的原生程式、外部波形工具與每種語言伺服器仍待各自的實機工作區驗證。外部工具的原始診斷保留工具語言。
- 間距測試用 Icarus 編譯原始與格式化版本，再用 VVP 比對輸出。Windows 測試實際執行兩種替身啟動器，並確認不安全值在啟動前被拒絕。獨立 Winc 的「格式化文件」及「立即執行 Linter」也已點選驗證。
- 獨立 Winc 輸入 `candidate <= candidate + in_a` 時顯示完整名稱 `in_a`，同一運算式不顯示片段。輸入 `anx` 時依序顯示子序列 `an_x` 與近似候選 `any_value`。外掛將已比對的查詢交給 Winc，讓近似候選通過宿主的子序列篩選。

## 與 SystemVerilog and Verilog Formatter 3.5.0 的比較

比較基準是 `bmpenuelas/systemverilog-formatter-vscode` 的 `4d59628`。它將排版交給 Verible，外掛本身處理設定、執行、選取範圍與 Git 差異。此處的對接由本專案實作，隨附執行檔直接取自 CHIPS Alliance 的官方發行版。 [上游清單](https://github.com/bmpenuelas/systemverilog-formatter-vscode/blob/4d5962897335c2acb1e7873dbf930fd3d0c79784/package.json) · [上游整合原始碼](https://github.com/bmpenuelas/systemverilog-formatter-vscode/tree/4d5962897335c2acb1e7873dbf930fd3d0c79784/src) · [上游 MIT 授權](https://github.com/bmpenuelas/systemverilog-formatter-vscode/blob/4d5962897335c2acb1e7873dbf930fd3d0c79784/LICENSE) · [隨附 Verible 授權及 SHA-256](vendor/verible/NOTICE.md)

| 上游功能 | Winc 版 |
| --- | --- |
| 自動依作業系統選擇隨附 Verible，可覆寫建置或執行檔 | 隨附官方 Windows x64 Verible `v0.0-4318-g18044dc8`，自動優先使用已安裝的 Verible，並尊重明確設定。其他平台可使用已裝的 Verible 或免安裝的內建格式化。 |
| Verible 排版與風格旗標 | 採用 Verible 的連接埠、宣告、賦值、參數和具名連線對齊，支援縮排、換行及已知風格旗標。內建模式另可跟隨 Winc 縮排或指定 1 到 8 格。 |
| 共用旗標檔、參數覆寫與信任限制 | 讀取工作區內最近的 `.verible-format.flags`，可停用，且顯式參數優先。僅接受已知排版旗標，拒絕巢狀旗標檔、輸出改寫及程序控制旗標。 |
| 格式化整份文件、選取範圍與儲存時格式化 | 使用 Winc 原生指令與儲存時設定。選取範圍以行為單位，任何超出目標行的格式化結果會被拒絕。 |
| 格式化 Git 變更行，包括未儲存內容 | 編輯器右鍵可與 `HEAD` 比較。只讀 Git 中的原檔並套用目標行，純刪除無須格式化。 |
| 格式化工具資訊與逾時 | Doctor 顯示工具、來源、路徑與上次使用的引擎。外掛執行時限可設 100 到 15000 毫秒，Winc 儲存時維持宿主較短時限。 |
| 格式化錯誤不改文檔、按需檢視診斷 | 失敗回到 Winc 的本地化錯誤提示，文檔保持原樣。自動模式遇到執行檔啟動失敗時改用下一個可用引擎。 |
| 差異編輯、版本檢查與取消 | 發送變更行的區塊編輯，Winc 檢查文件版本。範圍差異超限時保留原文。Winc 可取消等候，正在執行的外掛子行程由逾時上限結束。 |

此批新增隨附 Verible 的執行權，以及限定 `rev-parse`、`ls-tree`、`cat-file blob` 的 Git 執行權。更新既有開發外掛時請移除再加入並核對授權。二進位增加 1,700,864 位元組，Winc 插件 ZIP 中的二進位壓縮後為 652,528 位元組。

在 `PATH` 沒有 Verible 的獨立 Winc 0.4.0，從選單驗證選取範圍、Git 變更行及儲存時格式化，並確認語法錯誤保留原文。選單操作使用背景滑鼠事件。測試套件共 32 項通過，包含 Windows 發行檔雜湊、風格覆寫、逾時、Icarus 編譯及範圍外修改拒絕。`winc plugin check plugins/verilog` 回報 0 個錯誤、0 個警告。

## 未儲存內容的即時檢查

Winc 0.4.0 透過 `winc/documentChanged` 傳送編輯內容和修訂號，也接受 `winc/setDiagnostics` 帶修訂號的診斷。在兩份獨立設定的 Winc 中，使用背景鍵盤刪除字元，分別確認 Icarus 和隨附 Verible 在儲存前標出錯誤。Icarus 測試補回字元後提示清除，兩份測試的磁碟原檔維持不變。

預設延遲 600 毫秒，可關閉或調整。檢查一次處理一份未儲存內容，其他來源仍讀取磁碟版本。不支援巢狀工具清單或需要自訂命令的建置。尚在輸入的 EOF 診斷會適度略過，其他明確的語法錯誤仍會顯示。Windows x64 新增官方 Verible 語法檢查工具及其單一執行權，更新開發外掛需移除再加入。 [授權及 SHA-256](vendor/verible/NOTICE.md)

語法檢查執行檔增加 1,797,632 位元組，Winc 外掛 ZIP 壓縮後佔 703,062 位元組。即時檢查回歸測試確認舊修訂不會發布，停用後不再排程，正確使用 Icarus 檔案清單與標頭，並清理暫存副本。

## 行尾空白與條件對齊

所有格式化入口會修剪已格式化行的行尾空白。包含半形空格、Tab 和 U+3000 全形空格。字串、可能改變語意的巨集續行與加密原文保留。範圍格式化時 iStyle 和 verilog-format 交給內建工具處理。

格式化前

```systemverilog
if (!rst) {VGA_R, VGA_G, VGA_B} <= C_BLACK;
else if (!in_field) {VGA_R, VGA_G, VGA_B} <= C_WHITE;
else if (on_grid) {VGA_R, VGA_G, VGA_B} <= C_GRID;
else if (is_block) {VGA_R, VGA_G, VGA_B} <= C_WHITE;
else {VGA_R, VGA_G, VGA_B} <= C_BLACK;
```

格式化後

```systemverilog
if      (!rst)      {VGA_R, VGA_G, VGA_B} <= C_BLACK;
else if (!in_field) {VGA_R, VGA_G, VGA_B} <= C_WHITE;
else if (on_grid)   {VGA_R, VGA_G, VGA_B} <= C_GRID;
else if (is_block)  {VGA_R, VGA_G, VGA_B} <= C_WHITE;
else                {VGA_R, VGA_G, VGA_B} <= C_BLACK;
```

條件對齊維持整組原縮排。含註解、字串或區塊的分支，以及會超過欄寬或只選取組內部分行的範圍，都略過額外對齊。`case` 的行排列沿用 Verible 的 `--case_items_alignment`，外掛只額外對齊明確的 `if`／`else` 鏈。

獨立 Winc 使用背景滑鼠事件執行全文、選取、Git 變更行與儲存時格式化。選取模式回報只改一行，Git 模式清理變更行並保留未變更的註解空白。比對儲存後的檔案確認上述對齊、註解開頭與原本的 CRLF。全部 37 項測試通過，含 Icarus 編譯範例。Winc 外掛檢查及打包皆為 0 個錯誤、0 個警告。

## 資料夾內的模組與同名定義

沒有專案來源或檔案清單時，Icarus 會在原檔同層按需載入和模組同名的來源。即時檢查仍使用未存檔的主檔副本，只有必要的相依模組會加入檢查。Peek 顯示工作區相對路徑，同資料夾的定義優先。此變更沿用既有 Icarus 與 Ctags 權限。

在獨立 Winc 以複製的 HDL 重現兩筆缺少模組的誤報。修正後開檔與儲存皆無誤報，刻意拼錯模組名稱會在未儲存時標示，改回正名後提示清除。Peek 顯示七個定義各自的路徑，當前專案排第一。39 項測試通過，Winc 外掛檢查回報 0 個錯誤、0 個警告。

### Winc 0.4.0 的 Ctags 跨檔導航

獨立 Winc 以 Enter 和滑鼠選取 Peek 的跨檔結果時，都在收到 `winc/openFile` 後於 `top_bar.rs:368` 發生陣列索引越界並結束程序。同檔定位和只接收選取結果的對照組仍正常。只傳檔案路徑或延後開檔也可重現。外掛因此只在目前檔案定位，跨檔改提供 `路徑:行:欄`，可輸入 Winc 原生「前往檔案」。 [Winc 0.4.0 分頁列程式碼](https://github.com/DEEIX-AI/Winc/blob/v0.4.0/crates/winc-app/src/view/workspace/top_bar.rs#L368) · [Winc 前往檔案說明](https://winc.si/manual/opening-files/)

修正後用同樣的 Enter 與滑鼠測試保留的未存檔內容。四種組合都保留原程序和視窗，同檔跳到定義行，跨檔顯示位置並維持目前文件。40 項測試通過，外掛檢查回報 0 個錯誤、0 個警告，既有權限維持不變。

## 保留同一行的連接埠

格式化會保留同一方向宣告中原本排在同一行的名稱，例如 `input [3:0] x, y,`、`input clk, rst,` 和 `output VGA_HS, VGA_VS,`。外掛先比對格式化前後的標頭語元，只將名稱間的換行換成空格。遇到註解或超過欄寬時保留格式化器的結果，範圍模式只處理目標行。

獨立 Winc 已用背景滑鼠驗證全文、選取範圍、Git 變更行及儲存時格式化。儲存結果通過 Icarus 編譯。43 項測試通過，外掛檢查與打包皆為 0 個錯誤、0 個警告。

## 以欄位重新對齊連續列

在獨立 Winc 用背景滑鼠驗證全文、選取、Git 變更行及儲存時格式化。reset 區塊的七列 `<=` 對齊同一欄，儲存結果由 Icarus 編譯。44 項測試通過，含各格式化器入口的語元比對、保留範圍外的內容和重複格式化。
