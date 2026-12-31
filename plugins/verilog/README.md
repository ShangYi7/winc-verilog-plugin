# verilog

[與 VS Code HDL 外掛的功能比較](PARITY.md)

在 Winc 編輯 Verilog、SystemVerilog、Verilog-AMS、VHDL、Tcl 與約束／清單檔案時，提供多語言語法高亮、完整標準保留字與符號補全、程式碼片段、前處理器非作用區域淡化、Universal Ctags 導覽與模組實例化、多 Linter 即時／手動診斷、多 Formatter 格式化、多外部 LSP 整合、VCD 內建／外部波形檢視、模擬刺激編輯、testbench 執行與只讀環境診斷（Doctor）。

## 語法高亮與副檔名

- **內建語言沿用與擴充**：Verilog / SystemVerilog（`.v`、`.vh`、`.vl`、`.sv`、`.svh`、`.svp`）、VHDL（`.vhd`、`.vhdl`、`.vho`）、Tcl（`.tcl`、`.tk`、`.do`、`.tm`）。
- **插件原創 Winc `.syntax` 語法定義**：Verilog-AMS（`.vams`、`.va`）、UCF（`.ucf`）、SDC（`.sdc`）、XDC（`.xdc`）、UPF（`.upf`）、Verilog filelist（`.f`、`.fl`、`.flist`、`verible.filelist`、`iverilog.f`）。

## 完整標準保留字補全與程式碼片段

- 依副檔名嚴格分流保留字表：`.v`／`.vh`／`.vl` 涵蓋完整 IEEE 1364-2005 保留字（不混入 SystemVerilog 專屬字）；`.sv`／`.svh`／`.svp` 涵蓋完整 IEEE 1800-2017 SystemVerilog 保留字；`.vams`／`.va` 涵蓋 Verilog-AMS 保留字。
- 輸入前綴（如 `ass`）時優先提示純關鍵字（`assign`），接受後將 `ass` 完整替換為 `assign`，不重複前綴也不誤展開模板；常用關鍵字優先於只符合前綴的訊號，例如 `mod` 首選 `module`。
- Verilog 與 SystemVerilog 提供基礎模組、組合與時序區塊、計數器、FSM、testbench 與參數化模組。候選先顯示程式碼，插入後可以用 Tab 在欄位間移動。

## 前處理器巨集與非作用區域淡化

- 於插件設定 `defines`（例如 `SIMULATION=1, DEBUG`）或專案 `winc-verilog.json` 的 `defines`，結合檔案內的 `` `define ``／`` `undef ``，自動計算巢狀 `` `ifdef / `ifndef / `elsif / `else / `endif `` 的未啟用區塊。
- 透過 Winc 原生 `winc/setColors` 與 `winc/setDecorations` 即時淡化非作用區域並標示未啟用原因，可由 `preprocessorHighlight` 設定開關。

## Universal Ctags 符號導覽與模組實例化

- 需安裝 [Universal Ctags](https://ctags.io/) 並設於 `PATH`（或於 `ctagsPath` 指定路徑）。
- **跨檔補全**：開啟 `ctagsCompletion` 後，打字時可搜尋未開啟檔案的 Ctags 符號。
- **編輯器選單入口**：「Verilog：前往文件符號（Ctags）」、「Verilog：查看游標處符號資訊（Hover / Ctags）」、「Verilog：跳轉到符號定義（Ctags）」、「Verilog：預覽符號定義（Peek / Ctags）」及「Verilog：選擇模組並插入實例（Ctags）」（支援 ANSI 與非 ANSI 埠口解析，以 snippet 插入具名參數與具名埠口連線）。

## 多 Linter 與多 Formatter

- **可選 Linter**（設定 `linter`）：`iverilog`、`verilator`、`modelsim`（`vlog`）、`xvlog`（Vivado）、`slang`、`verible`（`verible-verilog-lint`）、`auto` 或 `none`。可設定開檔（`lintOnOpen`）、儲存（`lintOnSave`）自動執行，亦可透過「Verilog：立即執行 Linter 檢查」手動重跑；支援 `includeDirs`、巨集與安全參數過濾，`xvlog`／`vlog` 自動於獨立暫存目錄執行並清理。
- **可選 Formatter**（設定 `formatter`）：Verilog／SystemVerilog 的 `auto` 依序採用已安裝的 Verible、隨附的 Windows x64 Verible 和內建格式化。可明確選 `builtin`、Verible、verilog-format 或 iStyle，並在 Doctor 查看選用結果。Verilog-AMS 自動使用內建格式化。
- **共用 Verible 風格**：在工作區內建立 `.verible-format.flags`，每行一個風格旗標，例如 `--indentation_spaces=4`、`--port_declarations_alignment=align`。外掛從目前檔案向上找最近的風格檔，並讓 `formatterArguments` 覆寫同名旗標。

## 多外部語言伺服器（LSP）

- 可於設定分別選擇：`languageServer`（`verible-verilog-ls`、`svls`、`veridian`、`hdl_checker`、`none`）、`vhdlLanguageServer`（`vhdl_ls`、`hdl_checker`、`none`）與 `tclLanguageServer`（`tclsp`、`none`）。

## VCD 內建與外部波形檢視器

- 設定 `waveformViewer` 支援 `auto`（本機 ≤ 16 MiB VCD 使用內建互動分頁，FST 或超大 VCD 自動改用外部檢視器）、`builtin`、`vaporview`（透過官方 WCP v0 loopback `127.0.0.1:<wcpPort>` 傳送 `load`，無需額外啟動 VS Code）、`surfer`、`gtkwave`、`custom`（搭配 `externalWaveformViewerPath`）。
- 提供「Verilog：開啟波形（依設定自動選擇）」、「Verilog：使用內建波形檢視器開啟」、「Verilog：使用外部波形檢視器開啟」，內建波形分頁亦提供「外部檢視器」一鍵切換按鈕。

## 環境診斷（Doctor）

- 從檔案樹右鍵開啟 Doctor，可唯讀查看外部工具、WSL、目前設定、頂層模組、testbench、標頭資料夾、filelist 和波形路徑。

## 安裝

1. 確認 `node` 可以從 `PATH` 執行。基本補全、預覽和內建格式化使用外掛已提供的程式。
2. 在 Winc 0.4.x 開啟「設定 → 插件 → 新增插件 → 載入開發插件」，選取 `plugins/verilog` 並啟用。更新既有開發外掛時，依提示重新允許主行程啟動，或移除後重新載入。
3. 開啟 Verilog 專案資料夾，再打開一份 `.v` 或 `.sv` 檔。Windows x64 隨附 Verible 格式化與語法檢查工具。完整 Verible lint 規則及語言伺服器另需安裝對應工具。 [Verible 發行頁](https://github.com/chipsalliance/verible/releases)

## 使用

- **打字自動補全與程式碼片段**。在 `.v`、`.vh`、`.sv`、`.svh` 編輯時一打字就會自動彈出補全清單，也能隨時按 `Ctrl+Space` 手動叫出。
  - **Verilog／SystemVerilog 依副檔名分流**：即使 Winc 將兩者都歸類為 Verilog 語言，插件仍依檔案副檔名區分。`.v` 與 `.vh` 只顯示 Verilog 共用關鍵字、系統任務與 Verilog 模板（如 `always_seq_tpl`、`always_comb_tpl`），不會混入 `logic`、`always_ff`、`always_comb`、`interface` 等 SystemVerilog 專屬關鍵字，也不會誤濾你在 `.v` 中自訂的同名訊號（例如 `wire logic;`）。`.sv` 與 `.svh` 則提供完整的 SystemVerilog 關鍵字、系統函式、模板與 `pkg::` 套件成員補全。
  - **候選排序與觸發**：輸入前綴（例如 `alw`）時，普通關鍵字（如 `always`，接受後只插入 `always`）優先排在模板之前；檔案內宣告的訊號、參數、模組、巨集與跨檔模組也會即時列入候選。輸入 `.` 可在模組實例化中提示具名埠口連線，輸入 `` ` `` 可補全編譯器指令與 `` `define `` 巨集，輸入 `$` 可補全系統任務與函式，輸入 `:`（`::`）可在 SystemVerilog 補全套件成員。在註解或字串內打字不會誤彈出提示。
  - **必要相依性與權限**：`verible-verilog-ls` 本身不提供 LSP 補全，本功能透過 Winc 0.4.x 原生 `main.completion` 實作，不影響既有的 Verible 診斷與格式化（若同時使用其他支援補全的語言伺服器，Winc 會自動合併兩邊候選）。動態補全需要 `node` 在 `PATH` 裡；從舊版升級時，請到「設定 → 插件」核准新版啟用權限後即會生效。
- **格式化**。從 Winc 的「格式化」指令整理文件，Windows 和 Linux 預設是 `Ctrl+Alt+L`。若 Winc 設有其他格式化工具，先把該語言列改回自動，以使用本外掛的格式化工具。若想在儲存時整理，再開啟「儲存時 → 格式化」。
  - 選取程式碼後可使用 Winc 的「格式化選取範圍」。只想整理本次改動時，在編輯器右鍵選「Verilog：格式化 Git 變更行」。外掛比較目前緩衝區與 `HEAD`，因此也會納入未儲存的變更。
  - 格式化會移除行尾空格、Tab 和全形空格，包含 `//` 註解的尾端。混合換行的文件若外部工具要重排行數，外掛只清理行尾。iStyle 和 verilog-format 的範圍格式化由內建引擎執行。
  - 預設對齊連續、同縮排且只有單行賦值的 `if`、`else if`、`else`。可在設定關閉。只選部分分支、含註解或字串、包含區塊或超過欄寬時，略過這項對齊。
- **即時診斷**。在「設定 → 語言伺服器」確認選用 `verible-verilog-ls`，並依提示啟用。試著移除一個分號，再到「問題」面板查看訊息。
- **編譯檢查**。安裝 [Icarus Verilog](https://steveicarus.github.io/iverilog/) 並把 `iverilog` 加到 `PATH`。在 `.v` 或 `.sv` 檔的指令面板執行「Verilog：檢查目前檔案」。Winc 會先儲存檔案再檢查。這適合能獨立編譯的模組。多檔專案與自訂編譯參數請走專案自己的編譯指令。
- **打字時檢查**。預設暫停輸入 600 毫秒後檢查目前未儲存的檔案，顯示在編輯器及問題面板。可在外掛設定關閉或設定 200 到 5000 毫秒的延遲。它沿用選定的 linter，或在自動模式找不到已安裝工具時使用 Windows x64 隨附的單檔語法檢查。外掛在背景處理，原檔不會被儲存，且只套用當前版本的結果。
- 即時檢查可用專案的來源清單與標頭搜尋路徑。另支援直接指定的平面 `-f`、`-F`、`-c` 清單和 Icarus 的 `iverilog.f`，內容限來源路徑、`+incdir+`、`+define+` 與單行註解。任意工具旗標、巢狀清單及多檔未儲存內容請用專案的編譯流程。更新開發外掛時需移除再加入，以核准隨附語法檢查的執行權。
- 未指定來源或清單時，Icarus 會按需從目前檔案的原資料夾載入與模組同名的來源。跨資料夾或檔名和模組名稱不同時，請使用專案來源清單。Peek 會顯示工作區相對路徑，同層定義優先。

Winc 把 `.v`、`.vh`、`.sv`、`.svh` 都歸到 Verilog。標頭檔若只有一小段語法，Verible 可能無法單獨格式化。

## 執行 testbench

安裝 Icarus Verilog 與 Node.js，把 `iverilog`、`vvp` 和 `node` 加到 `PATH`。開啟 testbench，在指令面板執行「Verilog：執行目前的 testbench」，確認後就會開始編譯和模擬。成功時會跳出輸出視窗。編譯失敗時，可從「問題」面板跳到錯誤位置。

若 testbench 需要其他模組，在 testbench 同一層或專案根目錄放 `iverilog.f`，以 Icarus 命令檔格式列出相依檔案。路徑從清單所在資料夾算起，目前開啟的 testbench 會另外加入編譯。若需要指定頂層模組，可在清單中用 `-s` 指定。

模擬會在 testbench 所在的資料夾執行。`$dumpfile` 等系統任務可能寫入檔案，請執行你信任的 testbench。編譯與模擬各自最多執行 30 秒。

## 開啟波形

波形直接在 Winc 的互動分頁顯示。和執行 testbench 一樣，`node` 要在 `PATH` 裡。載入新版時，Winc 會要求工作區檔案存取權，插件用它來尋找及讀取 VCD。

- 在檔案樹開啟 `.vcd`，或透過「開啟方式」選「Verilog 波形」。
- 也可以留在 testbench，從右鍵選單選「Verilog：開啟波形」。插件優先使用同資料夾的同名 VCD。若沒有同名檔且資料夾只有一份 VCD，就直接開啟。有多份候選時，請到檔案樹指定。
- 按「選擇訊號」挑選要看的軌道。用「放大」「縮小」或捲動波形區調整時間範圍，點波形後可以在表格查看該時間的數值。重新模擬後，按「重新讀取」更新。
- 在「選擇訊號」搜尋訊號名稱或階層。已顯示的軌道可用「上移」「下移」排列。
- 從進位選單切換二進位、十六進位、有號或無號十進位。含 X、Z 的數值會保留各位元狀態。
- 按「游標 A／B」選擇要移動的游標，再點波形。表格會同時顯示兩個時間點的值，上方會顯示時間差。可以開關格線與邊緣吸附。
- 按「儲存檢視」會把順序、進位、縮放範圍、游標、格線及吸附設定寫到 VCD 旁的 `<檔名>.winc-view.json`。下次打開同一份 VCD 會載入這份設定。

這版支援本機 VCD 的數位訊號，來源檔上限為 16 MiB 或 80,000 筆變化。最多可選 48 條訊號、同時顯示 8 條。原本是 FST 的 testbench 請改為輸出 VCD。

如果目前的 testbench 沒有輸出波形，可在測試模組的 `initial` 區塊加上 `$dumpfile("tb.vcd");` 和 `$dumpvars(0, tb);`，其中 `tb` 換成實際的模組名稱。重新執行 testbench 產生波形後再開啟。

## 編輯模擬輸入

1. 在檔案樹對待測的 `.v` 或 `.sv` 按右鍵，選「Verilog：編輯模擬刺激」。插件會在原始碼旁建立 `.winc-stimulus.json`，之後可以直接重開它。
2. 從「時間設定」修改待測模組名稱、結束時間和格線間距，按「套用設定」。加入第一條軌道後，按「新增訊號」繼續輸入埠名稱與位寬，最多 8 條，每條最多 64 位元。時間以整數 ns 表示。
3. 點左側名稱切換軌道，或在波形上拖曳選取時間。按「指定區間」可填入起點與終點。從「管理軌道」排序或移除訊號。可開關格線吸附，並在選取區間填 0、1、X、Z、自訂匯流排數值、時脈、計數、亂數或反相。每次只改選到的區間，區間後會接回原值。可復原、重做、移除或重新排列軌道。
4. 儲存後按「產生 testbench」。Winc 會打開 `<原始檔名>.winc-tb.sv`，用「Verilog：執行目前的 testbench」跑模擬，再開啟同名 VCD 看結果。

### 在波形分頁完成模擬

- 「挑選模組訊號」可選同一來源檔的模組，勾選要新增的輸入及要優先顯示的輸出。已有刺激軌道時，切換模組前需先移除原軌道。
- 「複製與貼上」可複製目前的時間區間，從起點貼到相同位寬的軌道，或連續貼上多次。
- 時間軸上方可放大、縮小、左右移動、全覽或跳到指定時間。
- 「輸出驗證」可設定待測模組的訊號名稱、時間及二進位或十六進位預期值。例如在 50 ns 比對 `q` 是否為 `1010`（`0xA`）。
- 編譯或模擬若回報檔名與行號，刺激分頁會列出位置，從 Winc「問題」面板點選該筆即可跳轉。沒有明確位置時會顯示工具訊息。
- 「執行模擬」使用目前分頁的刺激和參數，產生 testbench 並透過 Icarus 編譯與執行。成功後開啟 VCD，優先顯示選取的輸出，並將游標移至第一個未通過的時間。

刺激檔採用本插件自己的格式。可按「從模組匯入輸入埠」加入 ANSI 宣告中的純量或固定數字位寬輸入。也支援以模組參數預設值計算位寬，例如 `[WIDTH-1:0]`。可使用十進位整數、括號、加減乘除及餘數。從「時間設定」輸入參數覆寫（例如 `WIDTH=8, DEPTH=16`）並套用，匯入和 testbench 都會使用同一組值。清空覆寫欄可回到預設值。若新位寬與既有軌道衝突，需先移除該軌道再套用。巨集、函式、外部參數和舊式埠宣告可手動加入，模組與測試檔應在同一個資料夾。產生的 testbench 已引入來源檔，如果同層有 `iverilog.f`，請在清單裡只列其他相依檔案。縮短結束時間會裁掉範圍外的刺激，可以用「復原」取回。

## 專案設定

在 Verilog 檔案的右鍵選單選「Verilog：建立或尋找專案設定」，插件會顯示最近的 `winc-verilog.json` 路徑。如果沒有設定，插件會在目前檔案旁建立範本。接著在檔案樹開啟該檔。想共用多個子資料夾的設定，可把這份檔案放在共同的專案根目錄。

```json
{
  "version": 1,
  "top": "counter",
  "sources": ["rtl/types.sv", "rtl/counter.sv", "rtl/wrapper.sv"],
  "includeDirs": ["include"],
  "defines": { "WIDTH": 8, "SIMULATION": null }
}
```

- `sources` 依編譯順序列出來源，例如先列套件再列使用套件的模組。路徑相對於設定檔，且須位於專案內。
- `top` 可省略。它指定 Icarus 專案檢查的頂層。模擬使用 testbench 作為頂層，刺激分頁仍使用所選的待測模組。
- `includeDirs` 指定標頭搜尋資料夾。`defines` 可填整數、單行文字或 `null`，其中 `null` 只定義名稱。
- 「檢查專案或目前檔案」和兩種 Icarus 模擬入口共用這份設定。未設置時，檢查目前檔案，模擬仍沿用同層的 `iverilog.f`。Verible 即時診斷仍使用它自己的設定。
