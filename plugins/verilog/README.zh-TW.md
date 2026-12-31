# Verilog

在 Winc 編輯 Verilog 與 SystemVerilog、即時檢查未儲存的程式碼、執行測試平台，也可以在同一個視窗查看波形。這份說明適用於 `feat/marketplace-verilog-parity`。

![Winc 即時診斷、模糊補全與模板預覽](images/preview-editing.gif)

![條件對齊與 Ctags 定義預覽](images/preview-format-peek.gif)

![波形游標與縮放](images/preview-waveform.gif)

[靜態截圖](images/preview.png)

## 安裝與更新

1. 使用 Winc 0.4.x，從「設定 → 插件 → 新增插件」安裝發佈 ZIP。Winc 會下載並驗證對應平台的執行環境。「檢查目前檔案」和「執行測試平台」指令仍需要將 Node.js 和對應的 Icarus 工具加入 `PATH`。
2. 開發時將 Node.js 24 加入 `PATH`，再選擇載入 `plugins/verilog` 開發資料夾。Winc 會直接啟動原始碼。
3. 開啟工作區，再開啟 `.v` 或 `.sv` 檔。基本補全和內建格式化不需要額外的 HDL 工具。Windows x64 隨附 Verible 格式化和單檔語法檢查。
4. 更新若涉及權限變更，請先在 Winc 移除原本的開發外掛，再選同一資料夾重新加入並核准權限。這個分支較舊的安裝可能會要求核准主行程、隨附 Verible 與 Git 唯讀指令。

Winc 0.4.0 可手動安裝 ZIP。社群程式碼外掛需要比 0.4.0 更新的 Winc，才會顯示於目錄。 [發佈 ZIP](https://github.com/ShangYi7/winc-verilog-plugin/releases/tag/v0.15.3) · [跨平台執行封裝](https://github.com/ShangYi7/winc-verilog-plugin/releases/tag/runtime-v0.15.3)

## 使用方式

- **編輯與補全**。輸入 `mod` 可選 `module`，也可按 `Ctrl+Space`。模板會先顯示插入內容，可用 Tab 在欄位間移動。宣告、巨集、套件成員及具名埠口可依語境補全。關鍵字依副檔名區分 Verilog、SystemVerilog 和 Verilog-AMS。外掛也提供 VHDL、Tcl、UCF、SDC、XDC、UPF 及 HDL 檔案清單的語言對應或高亮。
- **打字時檢查**。預設停下 600 毫秒後檢查未儲存的檔案，錯誤會標到編輯器。可另外啟用開檔或存檔時的 lint。自動模式會找已安裝的工具，Windows x64 找不到 linter 時會用隨附 Verible 做語法檢查。執行結果若已落後於目前修訂就丟棄。Icarus 在未指定來源時按需載入同資料夾、與模組同名的來源。
- **整理程式碼**。從編輯器選單執行全文格式化、格式化選取範圍或「Verilog：格式化 Git 變更行」，也可開啟 Winc 的儲存時格式化。Git 變更行與 `HEAD` 比對，包含尚未存檔的修改。格式化可清理行尾空白、對齊符合條件的單行 `if` 賦值鏈，遇到工具錯誤會保留原文。同一宣告原本同列的連接埠名稱，例如 `input [3:0] x, y,`，在沒有註解且未超過欄寬時會留在同一行。iStyle 和 verilog-format 的範圍操作使用內建格式化。
- **找定義**。安裝 Universal Ctags 後，可從編輯器選單定位或預覽定義、檢視符號及插入具名模組實例。Peek 顯示工作區相對路徑，同資料夾的定義排在前面。同檔可直接跳轉；跨檔時請將顯示的 `路徑:行:欄` 輸入 Winc 的「前往檔案」，以避開 Winc 0.4.0 新開分頁時的崩潰。只在開啟跨檔補全設定時，補全才會索引未開啟的檔案。
- **編譯、模擬與刺激**。把 Icarus 的 `iverilog` 和 `vvp` 加入 `PATH`，再用指令面板檢查目前檔案或執行測試平台。可從檔案樹開啟刺激編輯，建立 `.winc-stimulus.json`、產生 `.winc-tb.sv` 並比對預期輸出。執行測試平台可能透過 `$dumpfile` 等系統任務寫檔。
- **開啟波形**。檔案樹可直接開啟本機 VCD。內建分頁可選訊號、切換進位、移動雙游標和儲存檢視；檢視設定存於波形旁的 `.winc-view.json`。FST 可交給支援的外部檢視器。選用 VaporView 時，請先啟用其本機 WCP 端點。
- **找外部工具**。從檔案樹右鍵開啟 Doctor，查看工具位置、格式化選擇、頂層與測試平台候選、標頭目錄、檔案清單和波形。語言伺服器實際啟用狀況請看 Winc 設定與狀態列。

檔案清單高亮適用於 `.fl`、`.flist`、`iverilog.f` 與 `verible.filelist`。其他 `.f` 檔案沿用 Winc 的 Fortran 高亮。

刺激編輯器會為每次模擬建立獨立的暫存資料夾，並為每份刺激檔保留目前插件程序中最後一次成功的預覽。若要在下一次成功模擬或重新啟動插件後繼續使用該波形，請把 VCD 複製到其他位置。

## 設定

格式化會重新對齊同縮排的連續簡單賦值、宣告和具名連線。空白行、註解或其他敘述會分隔群組。字串、巨集、超出欄寬及範圍外的行會跳過額外對齊。

| 設定 | 預設與用途 |
| --- | --- |
| `defines`、`preprocessorHighlight` | 巨集預設空白，非作用區域預設淡化。可填 `DEBUG, WIDTH=8`。 |
| `ctagsPath`、`ctagsCompletion` | 路徑預設自動偵測，未開啟檔案的 Ctags 補全預設關閉。 |
| `linter`、`linterPath`、`linterArguments`、`includeDirs` | 預設 `auto`，可選 Icarus、Verilator、ModelSim、Vivado xvlog、Slang、Verible 或 `none`。可指定執行檔、參數與標頭搜尋路徑。 |
| `lintWhileTyping`、`liveLintDelay`、`lintOnOpen`、`lintOnSave` | 打字時預設開啟，延遲 600 毫秒，可調為 200 至 5000 毫秒。開檔和存檔時的 lint 預設關閉。 |
| `formatter`、`formatterPath`、`formatterArguments` | 預設 `auto`。順序為明確指定的工具、已安裝的 Verible、隨附的 Windows x64 Verible、內建。Verilog-AMS 自動選用內建。 |
| `formatterProjectFlags`、`formatterTimeout` | 預設讀取工作區內最近的 `.verible-format.flags`，明確指定的風格參數優先。預設逾時 2500 毫秒；Winc 儲存時可能更早停止等候。 |
| `builtinIndentSize`、`alignConditionalAssignments` | 內建格式化預設跟隨編輯器縮排。符合安全條件的單行 `if`、`else if`、`else` 賦值預設對齊。 |
| `waveformViewer`、`wcpPort`、`externalWaveformViewerPath` | 預設 `auto`，可選內建、VaporView、Surfer、GTKWave 或自訂執行檔。VaporView 預設使用本機連接埠 54322。 |
| `languageServer`、`vhdlLanguageServer`、`tclLanguageServer` | 預設 `none`。安裝相容伺服器後從 Winc 的語言伺服器設定啟用。 |
| `useWsl`、`wslDistro` | 預設關閉。在 Windows 可指定 WSL 發行版，供選用的 Verilator 或 Slang 使用。 |

跨資料夾或檔名和模組名稱不同時，建立 `winc-verilog.json`。例如：

```json
{
  "version": 1,
  "top": "counter",
  "sources": ["rtl/types.sv", "rtl/counter.sv"],
  "includeDirs": ["include"],
  "defines": { "WIDTH": 8, "SIMULATION": null }
}
```

依編譯順序列出來源。路徑相對於設定檔，且須在專案內。`top` 可省略。`null` 只定義巨集名稱。Icarus 也識別同層或工作區根目錄的 `iverilog.f`。測試平台指令會另外加入目前的測試平台；即時檢查接受平面來源清單、標頭目錄和巨集，需要巢狀清單或自訂命令的建置請使用專案自己的編譯流程。

## 權限與資料

| 權限 | 用途 |
| --- | --- |
| 工作區檔案、編輯 | 讀取來源、專案設定與波形，套用你接受的補全或格式化，及在使用刺激編輯、波形檢視設定時儲存相關檔案。 |
| 主行程與 Node.js | 接收 Winc 的文件事件，處理補全、即時診斷、Ctags 導覽和波形分頁。 |
| 執行 HDL 工具、Ctags 與波形檢視器 | 依設定執行所選的 linter、格式化工具、語言伺服器、Icarus、WSL 或外部波形檢視器。 |
| Git 唯讀指令 | `rev-parse`、`--literal-pathspecs ls-tree` 及 `cat-file blob` 用於讀取 `HEAD` 並與目前緩衝區比對。 |

即時檢查會把一份未存檔的緩衝區交給本機工具。外部 linter 可讀取暫存副本，隨附語法工具使用標準輸入。VaporView 的 WCP 模式會把波形路徑送到本機端點。

## 授權、限制與驗證

- 外掛的原創程式碼採用 MIT 授權。
- Windows x64 隨附 CHIPS Alliance Verible `v0.0-4318-g18044dc8` 的格式化與語法檢查程式，授權為 Apache License 2.0。其他平台可用已安裝的 Verible 或內建格式化。隨附語法工具只檢查單檔語法，完整 lint 規則與語言伺服器需另裝。
- 即時檢查一次只用目前文件的未儲存內容，其他來源仍從磁碟讀取。超過 2 MiB 的緩衝區會略過即時檢查。Windows 批次 linter 遇到無法安全傳遞的參數時會拒絕啟動。
- 內建波形限本機數位 VCD，每檔上限 16 MiB、48 條訊號及 80,000 筆變化，同時顯示最多 8 條軌道。混合換行且須重排行數時，格式化只清理行尾。
- 已在 Windows x64 的獨立 Winc 驗證主要編輯流程。WSL 內的 Verilator／Slang、部分商用工具、外部波形檢視器與語言伺服器的實機驗證仍有缺口。

[外掛授權](LICENSE) · [Verible 授權、第三方聲明與 SHA-256](vendor/verible/NOTICE.md) · [更新紀錄](CHANGELOG.md) · [驗證範圍與功能對照](PARITY.md)
