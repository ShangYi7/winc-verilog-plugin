# 更新紀錄

## 2027-01-01（0.15.3 發佈）

- 正式安裝改用 0.15.3 的六平台執行封裝。重新下載核對 SHA-256、大小、外掛程式與授權，並更新三語安裝連結。
- 修改檔案
  - `README.md`、`README.zh-CN.md`、`README.zh-TW.md`
  - `plugins/verilog/plugin.json`、`plugins/verilog/README.md`、`plugins/verilog/README.zh-CN.md`、`plugins/verilog/README.zh-TW.md`、`plugins/verilog/CHANGELOG.md`

## 2026-12-31（0.15.3）

- 普通 `.f` 檔案交回 Winc 的 Fortran 高亮。保留 `.fl`、`.flist`、`iverilog.f` 和 `verible.filelist` 的 Verilog 清單辨識與高亮。
- 刺激模擬各自使用專屬的暫存測試平台與 VCD。再次成功模擬時清除同一刺激檔的上一份暫存結果，也會依系統暫存區的紀錄清理已結束的插件程序所留下的波形。保留使用者修改或另存的檔案，以及舊版已存在的波形。
- 刺激診斷只更新新增或清除診斷所涉及的檔案，保留其他檔案的問題標示。
- 修改檔案
  - `plugins/verilog/plugin.json`、`plugins/verilog/grammars/verilog-filelist.syntax`、`plugins/verilog/auto-detect.mjs`
  - `plugins/verilog/stimulus-page.mjs`、`plugins/verilog/stimulus-model.mjs`、`plugins/verilog/run-testbench.mjs`、`plugins/verilog/waveform-settings.mjs`、`plugins/verilog/open-waveform.mjs`
  - `plugins/verilog/README.md`、`plugins/verilog/README.zh-TW.md`、`plugins/verilog/README.zh-CN.md`、`plugins/verilog/CHANGELOG.md`、`tests/stimulus.test.mjs`

## 2026-12-31（0.15.2）

- 還原 Winc 0.4.0 將繁中介面回報為簡中的執行時語系。讀取一般使用者設定的語言選擇，支援跟隨繁中系統，也保留明確選擇的簡中和英文。
- 繁中說明統一採用 `zh-TW` 檔名。移除插件頁的手動切換語言段落，並在專案首頁說明 Winc 0.4.0 的總覽、清單及 README 仍使用內建語系的限制。
- 修改檔案
  - `README.md`、`README.zh-CN.md`、`README.zh-Hant.md`（更名為 `README.zh-TW.md`）
  - `plugins/verilog/README.md`、`plugins/verilog/README.zh-CN.md`、`plugins/verilog/README.zh-Hant.md`（更名為 `plugins/verilog/README.zh-TW.md`）
  - `plugins/verilog/CHANGELOG.md`、`plugins/verilog/plugin.json`、`plugins/verilog/i18n.mjs`、`plugins/verilog/open-waveform.mjs`、`tests/i18n.test.mjs`
  - `plugins/verilog/locales/zh-TW.json`

## 2026-12-31（0.15.1）

- 從乾淨的原始碼資料夾載入時可直接啟動。Windows 和 Unix 啟動腳本優先使用 Winc 已解開的 Node.js 封裝，開發資料夾則使用 PATH 上的 Node.js。既有的 Verible 和測試平台入口維持原有的路徑規則。
- 外掛原創程式碼改採 MIT 授權，保留 Verible 和其他第三方的授權與聲明。重新加入已載入的開發外掛可核准新的啟動權限。
- 重新建置並下載六個平台的執行封裝，核對 SHA-256、檔案大小及 MIT、Node.js 與隨附 Verible 的授權檔。
- 修改檔案
  - `LICENSE`、`README.md`、`README.zh-Hant.md`、`README.zh-CN.md`
  - `plugins/verilog/LICENSE`、`plugins/verilog/plugin.json`、`plugins/verilog/start-verilog.cmd`、`plugins/verilog/start-verilog.sh`
  - `plugins/verilog/README.md`、`plugins/verilog/README.zh-Hant.md`、`plugins/verilog/README.zh-CN.md`、`plugins/verilog/CHANGELOG.md`
  - `tests/start-verilog.test.mjs`
  - `scripts/stage-winc-runtime.mjs`

## 2026-12-31（0.15.0）

- 發佈清單填入六套執行封裝的 SHA-256 與位元組數。Winc 主行程改用封裝內的 Node.js，手動編譯及測試平台指令沿用本機工具。
- 重新下載六套封裝核對校驗碼與授權。獨立 Windows x64 Winc 使用封裝內的 Node.js，在不依賴 `PATH` 上 Node.js 的情況下成功顯示即時診斷。44 項測試通過。
- 修改檔案
  - `.gitignore`、`README.md`、`README.zh-Hant.md`、`README.zh-CN.md`
  - `plugins/verilog/plugin.json`、`plugins/verilog/README.md`、`plugins/verilog/README.zh-Hant.md`、`plugins/verilog/README.zh-CN.md`、`plugins/verilog/CHANGELOG.md`

- 加入 Winc Registry 要求的跨平台執行封裝建置。GitHub Actions 以固定版本 Node.js 封裝外掛程式與授權，並逐平台啟動主行程驗證。執行封裝先用獨立標籤發佈，待取得 SHA-256 後再寫入正式版本清單。
- 版本調為 `0.15.0`。這批加入未儲存診斷、隨附 Verible、選取與 Git 變更行格式化。已發佈的 `0.14.0` ZIP 仍可下載。
- 修改檔案
  - `.github/workflows/winc-runtime.yml`、`scripts/stage-winc-runtime.mjs`、`plugins/verilog/plugin.json`、`plugins/verilog/CHANGELOG.md`
  - `README.md`、`README.zh-Hant.md`、`README.zh-CN.md`、`plugins/verilog/README.md`、`plugins/verilog/README.zh-Hant.md`、`plugins/verilog/README.zh-CN.md`

- 重新計算連續簡單賦值、宣告和具名連線的欄寬，移除格式化器留下的不一致填補空白。空白行、註解或其他敘述會結束該組。加入 reset 七行測試，驗證範圍、重複格式化及 Icarus 編譯。
- 修改檔案
  - `plugins/verilog/builtin-formatter.mjs`、`plugins/verilog/formatter.mjs`、`plugins/verilog/formatter-scope.mjs`、`tests/linter-and-formatter.test.mjs`
  - `plugins/verilog/README.md`、`plugins/verilog/README.zh-Hant.md`、`plugins/verilog/README.zh-CN.md`、`plugins/verilog/PARITY.md`、`plugins/verilog/CHANGELOG.md`

- 保留同一連接埠宣告原本同列的名稱，例如 `input [3:0] x, y,` 與 `input clk, rst,`。格式化後先比對標頭語元，再將符合條件的名稱間換行換回空格。遇到註解或超過欄寬時保留格式化器的換行。
- 修改檔案
  - `plugins/verilog/formatter.mjs`、`plugins/verilog/formatter-ports.mjs`、`plugins/verilog/plugin.json`、`tests/linter-and-formatter.test.mjs`
  - `plugins/verilog/README.md`、`plugins/verilog/README.zh-Hant.md`、`plugins/verilog/README.zh-CN.md`、`plugins/verilog/CHANGELOG.md`、`plugins/verilog/PARITY.md`

- 修正從 Ctags Peek 或定義選單選取跨檔結果時，Winc 0.4.0 可能直接結束程序。Ctags 導覽只會在目前檔案自動定位，跨檔改顯示可輸入 Winc「前往檔案」的路徑與行號。
- 修改檔案
  - `plugins/verilog/open-waveform.mjs`、`plugins/verilog/i18n.mjs`、`tests/plugin-e2e.test.mjs`
  - `plugins/verilog/README.md`、`plugins/verilog/README.zh-Hant.md`、`plugins/verilog/README.zh-CN.md`、`plugins/verilog/PARITY.md`、`plugins/verilog/CHANGELOG.md`

- 在三語首頁和外掛說明放入獨立 Winc 的實機錄影。使用合成 SystemVerilog 範例錄下未儲存診斷、模糊補全、模板預覽、條件對齊、Ctags 定義預覽和雙游標波形操作，並將三支 GIF 納入外掛 ZIP。
- 檢查輸出的 GIF 畫格及六份 README 的連結。39 項測試通過，外掛檢查與打包皆為 0 個錯誤、0 個警告。
- 修改檔案
  - `README.md`、`README.zh-Hant.md`、`README.zh-CN.md`
  - `plugins/verilog/README.md`、`plugins/verilog/README.zh-Hant.md`、`plugins/verilog/README.zh-CN.md`
  - `plugins/verilog/images/preview-editing.gif`、`plugins/verilog/images/preview-format-peek.gif`、`plugins/verilog/images/preview-waveform.gif`
  - `plugins/verilog/plugin.json`、`plugins/verilog/CHANGELOG.md`

- 補上 GitHub 首頁與 Winc 外掛說明的英文、繁體中文和簡體中文入口，整理開發版安裝與更新、各項設定、權限、已驗證功能和目前限制。保留 `0.14.0` 版號，並標明已發佈 ZIP 與這個開發分支的差異。
- 收錄由獨立 Winc 和合成 SystemVerilog 範例擷取的預覽圖。補上外掛現有授權聲明與 Verible 第三方授權入口，打包時一併附上預覽與功能對照。
- 確認三語外掛說明都涵蓋 27 項設定，47 個相對連結有對應檔案。39 項測試通過，Winc 外掛檢查與打包皆為 0 個錯誤、0 個警告。
- 修改檔案
  - `README.md`、`README.zh-Hant.md`、`README.zh-CN.md`
  - `plugins/verilog/README.md`、`plugins/verilog/README.zh-Hant.md`、`plugins/verilog/README.zh-CN.md`
  - `plugins/verilog/LICENSE`、`plugins/verilog/images/preview.png`、`plugins/verilog/plugin.json`、`plugins/verilog/CHANGELOG.md`

- 修正 Icarus 檢查單一檔案時，把同資料夾的模組誤判為不存在。未指定專案來源或檔案清單時，透過模組庫按需載入與模組同名的來源，包含打字時的暫存內容。真正找不到的模組仍會提示。
- Peek 和定義選單會顯示相對於工作區的路徑，同資料夾的定義優先，方便分辨不同專案裡的同名模組。
- 修改檔案
  - `plugins/verilog/linter.mjs`、`plugins/verilog/run-testbench.mjs`、`plugins/verilog/ctags.mjs`、`plugins/verilog/open-waveform.mjs`
  - `plugins/verilog/README.md`、`plugins/verilog/PARITY.md`、`plugins/verilog/CHANGELOG.md`、`tests/linter-and-formatter.test.mjs`、`tests/ctags.test.mjs`

- 移除格式化行尾的空格、Tab 和全形空格，包含行尾註解。將換行符號配回原文件，選取與 Git 變更行只整理目標行。iStyle 和 verilog-format 沒有行範圍時，由內建格式化處理該次選取。
- 連續單行 `if`、`else if`、`else` 會預設對齊條件、賦值目標及運算子。遇到註解、字串、區塊、超過欄寬或只選到部分分支時維持原先排版。開關提供繁中、簡中及英文。
- 修改檔案
  - `plugins/verilog/builtin-formatter.mjs`、`plugins/verilog/formatter.mjs`、`plugins/verilog/i18n.mjs`、`plugins/verilog/plugin.json`
  - `plugins/verilog/locales/en-US.json`、`plugins/verilog/locales/zh-CN.json`、`plugins/verilog/locales/zh-TW.json`
  - `plugins/verilog/CHANGELOG.md`、`plugins/verilog/PARITY.md`、`plugins/verilog/README.md`、`tests/linter-and-formatter.test.mjs`

- 停止打字 600 毫秒後即可看到未儲存的 HDL 錯誤。外掛在背景檢查暫存版本，沿用原專案路徑，只有目前修訂的診斷會顯示。新增即時檢查開關和延遲的繁中、簡中與英文設定。
- Windows x64 自動模式找不到 linter 時使用隨附的官方 Verible 語法檢查工具，透過標準輸入接收程式碼。更新開發外掛時需核准該執行檔。
- 修改檔案
  - `plugins/verilog/live-lint.mjs`、`plugins/verilog/linter.mjs`、`plugins/verilog/open-waveform.mjs`、`plugins/verilog/plugin.json`、`plugins/verilog/i18n.mjs`
  - `plugins/verilog/locales/en-US.json`、`plugins/verilog/locales/zh-CN.json`、`plugins/verilog/locales/zh-TW.json`
  - `plugins/verilog/vendor/verible/verible-verilog-syntax.exe`、`plugins/verilog/vendor/verible/NOTICE.md`
  - `plugins/verilog/README.md`、`plugins/verilog/PARITY.md`、`plugins/verilog/CHANGELOG.md`、`tests/linter-and-formatter.test.mjs`

- Windows x64 隨附官方 Verible 格式化工具 `v0.0-4318-g18044dc8`，不需另行安裝。自動模式依序找已安裝的 Verible、隨附 Verible 和內建格式化。套用工作區內最近的 `.verible-format.flags`，設定裡的風格參數可覆寫。
- Winc 可格式化選取的行及 Git 變更行。Git 讀取 `HEAD` 比對未儲存內容，區間外的格式化差異不會套用。Doctor 顯示工具來源、路徑和逾時設定。更新開發外掛時需批准隨附執行檔和 Git 唯讀指令的權限。
- 修改檔案
  - `plugins/verilog/auto-detect.mjs`、`plugins/verilog/builtin-formatter.mjs`、`plugins/verilog/doctor.mjs`、`plugins/verilog/formatter.mjs`、`plugins/verilog/formatter-scope.mjs`、`plugins/verilog/formatter-style.mjs`、`plugins/verilog/i18n.mjs`、`plugins/verilog/open-waveform.mjs`、`plugins/verilog/plugin.json`
  - `plugins/verilog/locales/en-US.json`、`plugins/verilog/locales/zh-CN.json`、`plugins/verilog/locales/zh-TW.json`
  - `plugins/verilog/vendor/verible/LICENSE`、`plugins/verilog/vendor/verible/LICENSE-abseil`、`plugins/verilog/vendor/verible/LICENSE-re2`、`plugins/verilog/vendor/verible/NOTICE.md`、`plugins/verilog/vendor/verible/verible-verilog-format.exe`
  - `plugins/verilog/README.md`、`plugins/verilog/PARITY.md`、`plugins/verilog/CHANGELOG.md`、`tests/linter-and-formatter.test.mjs`

- 修正 `wire in_a = (...)` 經過含括號或逗號的初值後，在 `case` 運算式中漏掉補全的情況。宣告拆分會分辨巢狀逗號，候選依完整相符、前綴、子序列與單一誤打排序。片段只出現在指令起始處，運算式續行也不顯示片段。
- 修改檔案
  - `plugins/verilog/completion.mjs`、`plugins/verilog/CHANGELOG.md`
  - `tests/completion-and-syntax.test.mjs`

- 內建格式化補上行尾、運算子、逗號與關鍵字的空白。逐行比對修改前後的語元，保留跳脫識別字、數值、巨集、註解和字串。用 Icarus 編譯原始及格式化版本，並以 VVP 比對模擬輸出。
- Windows 可從含空白的路徑執行只有 `.bat` 或 `.cmd` 的 linter。批次啟動器遇到 `%`、`&` 等不安全值會顯示三語錯誤，並在啟動前停止。
- 修改檔案
  - `plugins/verilog/builtin-formatter.mjs`、`plugins/verilog/auto-detect.mjs`、`plugins/verilog/linter.mjs`、`plugins/verilog/i18n.mjs`、`plugins/verilog/CHANGELOG.md`、`plugins/verilog/PARITY.md`
  - `tests/linter-and-formatter.test.mjs`

- 輸入 `mod` 時，外掛把 `module` 排在同樣只符合前綴的 `mode`、`modport` 和 `macromodule` 前。片段統一經過外掛補全入口，Winc 在數字、註解與字串內收不到外掛的關鍵字和片段候選。測試逐個用 Icarus 驗證 18 個 Verilog 與 SystemVerilog 階梯模板。
- Doctor 可從檔案樹直接打開。排除測試平台的實例引用後，待測模組仍可列為設計頂層。Winc 只傳簡中語系時，外掛的執行期介面會辨識設定中的繁中標籤。新增 `.vho` 與 `.tm` 對應，並記錄上游功能差距與更新所需的啟動權限。
- 修改檔案
  - `plugins/verilog/auto-detect.mjs`、`plugins/verilog/completion.mjs`、`plugins/verilog/doctor.mjs`、`plugins/verilog/formatter.mjs`、`plugins/verilog/i18n.mjs`、`plugins/verilog/linter.mjs`、`plugins/verilog/plugin.json`、`plugins/verilog/run-testbench.mjs`
  - `plugins/verilog/README.md`、`plugins/verilog/PARITY.md`、`plugins/verilog/CHANGELOG.md`
  - `tests/completion-and-syntax.test.mjs`、`tests/waveform-router-and-doctor.test.mjs`

## 2026-12-30（開發中）

- 新增免外部工具的內建縮排。格式化會保留行尾與換行格式，遇到可能因空白而改變內容的巨集時保留原文。自動模式偵測外部格式化工具，並記錄上次使用的工具。Doctor 列出安裝位置、WSL 發行版、標頭資料夾、檔案清單及波形候選。Icarus 模擬可找專案根目錄的 `iverilog.f`，外部波形入口可接收 FST。開檔、存檔檢查與跨檔 Ctags 補全需啟用才執行。
- Winc 初始化時讀取語系。外掛的補全說明、診斷、設定、波形、刺激與專案錯誤提供繁中、簡中和英文文案。
- 修改檔案
  - `plugins/verilog/auto-detect.mjs`、`plugins/verilog/builtin-formatter.mjs`、`plugins/verilog/completion.mjs`、`plugins/verilog/ctags.mjs`、`plugins/verilog/doctor.mjs`、`plugins/verilog/formatter.mjs`、`plugins/verilog/i18n.mjs`、`plugins/verilog/linter.mjs`、`plugins/verilog/open-waveform.mjs`、`plugins/verilog/plugin.json`、`plugins/verilog/preprocessor.mjs`、`plugins/verilog/project-settings.mjs`、`plugins/verilog/run-testbench.mjs`
  - `plugins/verilog/locales/en-US.json`、`plugins/verilog/locales/zh-CN.json`、`plugins/verilog/locales/zh-TW.json`、`plugins/verilog/snippets/verilog.json`、`plugins/verilog/snippets/verilog-ams.json`
  - `plugins/verilog/stimulus-model.mjs`、`plugins/verilog/stimulus-page.mjs`、`plugins/verilog/waveform-data.mjs`、`plugins/verilog/waveform-settings.mjs`、`plugins/verilog/waveform-viewer-router.mjs`、`plugins/verilog/CHANGELOG.md`
  - `tests/completion-and-syntax.test.mjs`、`tests/linter-and-formatter.test.mjs`、`tests/plugin-e2e.test.mjs`、`tests/waveform-router-and-doctor.test.mjs`

- 依真實工具實測結果修正 `hdl_checker`、`tclsp` 與 `verilog-format` 整合細節：
  - 於 `plugin.json` 移除 `hdl_checker` 無效的 `--lsp` 參數並補上 `rootMarkers`（`.hdl_checker.config`、`_hdl_checker.config`），實測 `hdl_checker 0.7.5` 預設以 LSP stdio 啟動並正常推送 `textDocument/publishDiagnostics`。
  - 於 `doctor.mjs` 將 `tclsp` 探測參數由 `--version` 修正為 `--help`（實測官方 `tclint` 提供的 `tclsp` 不接受 `--version`）。
  - 於 `formatter.mjs` 支援 `verilog-format` 的 `formatterPath` 直接指向官方 `verilog-format.jar` 時自動透過 `java -jar` 執行（並維持暫存檔隔離不修改原檔）。
- 修正重複補全模板並補齊 `auto` 波形模式 VaporView WCP 優先與回落內建：
  - 從 `snippets/verilog.json` 移除與 `completion.mjs` 重複的 `assign_stmt`、`always_pos`、`always_star`，消除實機補全彈窗出現重複模板項目，經真實隔離 Winc 0.4.0 GUI 實測確認 `.v` 與 `.sv` 輸入 `ass` 皆以 `assign` 藍色預選首列、按 `Enter` 精準替換，且未儲存自訂變數即時彈出與接受正常。
  - 於 `waveform-viewer-router.mjs` 與 `open-waveform.mjs` 新增 `probeWcpEndpoint` 與 `resolveWaveformViewer`，於 `auto` 模式下優先探測已設定且可用的 VaporView WCP v0 端點，不可用或載入失敗時自動回落至 Winc 內建 VCD 檢視器。
- 強化未儲存文件自訂變數即時補全與 VaporView WCP v0 loopback 波形整合：
  - 於 `completion.mjs` 補齊逗號多筆 `parameter`/`localparam`、`function`/`task` 形式參數與 `for` 迴圈區域變數擷取，確保 `.v`/`.sv` 未儲存編輯中的自訂變數於 Ctags 未安裝時仍可依可見範圍優先補全並精準替換。
  - 於 `waveform-viewer-router.mjs`、`open-waveform.mjs` 與 `plugin.json` 新增 VaporView 官方 WCP v0 loopback（`127.0.0.1:<wcpPort>`，NUL 結尾 JSON `greeting` + `load`）支援，無需強行啟動 VS Code 即可直接載入波形。
  - 於 `tests/completion-and-syntax.test.mjs` 與 `tests/waveform-router-and-doctor.test.mjs` 補齊未儲存自訂變數與 WCP v0 loopback TCP 端對端驗證。
- 新增 VCD 內建／外部波形檢視器自動選擇與各入口、6 種外部 LSP 設定與只讀 Doctor 診斷工具：
  - 建立 `waveform-viewer-router.mjs` 支援 `auto`、`builtin`、`surfer`、`gtkwave`、`custom` 模式，本機 16 MiB 以內 VCD 自動用內建互動檢視器、FST 或超大 VCD 自動轉外部檢視器；提供「開啟波形（依設定自動選擇）」、「使用內建波形檢視器開啟」、「使用外部波形檢視器開啟」與內建波形頁的「外部檢視器」按鈕。
  - 於 `plugin.json` 的 `contributes.languageServers` 註冊 `verible-verilog-ls`、`svls`、`veridian`、`hdl_checker`、`vhdl_ls` 與 `tclsp` 共 6 種可選外部 LSP，並以設定項條件切換。
  - 建立 `doctor.mjs` 與專屬 `doctor` 頁面，只讀檢查所有外部工具、Universal Ctags、WSL、專案設定與 `includeDirs`，確保絕不修改任何 HDL 檔案。
- 新增多 Linter 與多 Formatter 引擎：
  - 建立 `linter.mjs` 支援可選 Icarus（`iverilog`）、Verilator（`verilator`）、ModelSim（`vlog`）、Vivado（`xvlog`）、Slang（`slang`）與 Verible（`verible-verilog-lint`），於開檔、儲存自動執行並提供右鍵／指令「Verilog：立即執行 Linter 檢查」手動重跑；整合 `includeDirs`、巨集定義與安全參數過濾（拒絕 shell 注入字元），`xvlog` 與 `vlog` 自動於獨立暫存目錄執行並清理，並透過 `winc/setDiagnostics` 推送至 Winc 問題面板。
  - 建立 `formatter.mjs` 並接上 Winc 原生 `main.formatting`（`winc/format`），支援可選 `verible-verilog-format`、`verilog-format`（安全暫存檔隔離）與 `iStyle`。
- 新增 Universal Ctags 整合與獨立 Ctags LSP 工具：建立 `ctags.mjs` 與 `ctags-lsp.mjs`，提供跨檔 Ctags 符號補全整合（接入 `completion.mjs`）、文件符號快速跳轉（`winc/showPick`）、游標符號資訊（Hover）、跳轉定義（Go to Definition）、定義預覽（Peek 選單與專屬 `peek` 頁面）及「選擇模組並插入實例」（支援 ANSI 與非 ANSI 埠口解析並透過 `winc/applyEdit` 含 snippet 插入具名參數與具名埠口連線）。
- 新增可設定巨集與 `` `ifdef / `ifndef / `elsif / `else / `endif `` 非作用區域淡化功能：建立 `preprocessor.mjs` 支援從插件設定 `defines`、`winc-verilog.json` 與檔內 `` `define / `undef `` 追蹤巢狀條件編譯，並透過 Winc 原生 `winc/setColors` 與 `winc/setDecorations` 即時淡化非作用區塊；於 `plugin.json` 新增完整設定項目清單並於 `open-waveform.mjs` 接入 `winc/initialize` 與 `winc/settingsChanged`。
- 補齊 10 種 HDL 與約束／清單檔案語法高亮與副檔名對應：延用 Winc 內建 `verilog`（補 `.vl`、`.svp`）、`vhdl`、`tcl`（補 `.do`），並新增原創 Winc `.syntax` 語法定義供 Verilog-AMS（`.vams`、`.va`）、UCF（`.ucf`）、SDC（`.sdc`）、XDC（`.xdc`）、UPF（`.upf`）與 Verilog filelist（`.f`、`.fl`、`.flist`、`verible.filelist`、`iverilog.f`）使用。
- 補齊完整標準保留字補全與程式碼片段：於 `completion.mjs` 完整納入 IEEE 1364-2005 Verilog-2005 保留字、IEEE 1800-2017 SystemVerilog 專屬保留字與 Verilog-AMS 保留字，並依副檔名嚴格分流；調整高頻核心關鍵字權重與模板標籤，確保輸入 `ass` 時優先出現純關鍵字 `assign` 且接受後精準替換為 `assign`，不重複前綴也不誤展開模板；新增 `snippets/verilog-ams.json` 並擴充 `snippets/verilog.json`。
- 修改檔案
  - plugins/verilog/waveform-viewer-router.mjs
  - plugins/verilog/doctor.mjs
  - plugins/verilog/linter.mjs
  - plugins/verilog/formatter.mjs
  - plugins/verilog/ctags.mjs
  - plugins/verilog/ctags-lsp.mjs
  - plugins/verilog/preprocessor.mjs
  - plugins/verilog/open-waveform.mjs
  - plugins/verilog/grammars/verilog-ams.syntax
  - plugins/verilog/grammars/ucf.syntax
  - plugins/verilog/grammars/sdc.syntax
  - plugins/verilog/grammars/xdc.syntax
  - plugins/verilog/grammars/upf.syntax
  - plugins/verilog/grammars/verilog-filelist.syntax
  - plugins/verilog/snippets/verilog-ams.json
  - plugins/verilog/snippets/verilog.json
  - plugins/verilog/completion.mjs
  - plugins/verilog/plugin.json
  - plugins/verilog/README.md
  - plugins/verilog/CHANGELOG.md
  - tests/completion-and-syntax.test.mjs
  - tests/preprocessor.test.mjs
  - tests/ctags.test.mjs
  - tests/linter-and-formatter.test.mjs
  - tests/waveform-router-and-doctor.test.mjs
  - tests/plugin-e2e.test.mjs

## 2026-12-30（0.14.0）

- 新增 Verilog／SystemVerilog 打字自動補全與程式碼片段，補足 `verible-verilog-ls` 不提供 LSP `textDocument/completion` 的缺口，並保留既有診斷、格式化、模擬與波形功能。
- 新增 `completion.mjs` 實作 Winc `main.documents` 文件追蹤與 `winc/completion` 補全引擎：依檔案副檔名嚴格區分 Verilog（`.v`、`.vh`）與 SystemVerilog（`.sv`、`.svh`），避免在 `.v` 顯示 `logic`、`always_ff`、`always_comb`、`interface` 等 SV 專屬項目，同時保留 `.v` 中使用者自訂的同名識別符；調整 `sortText` 讓輸入 `alw` 時第一筆為純關鍵字 `always`，其後才列模板與延伸關鍵字；支援目前與跨檔符號、實例化 `.port` 具名連線、`` ` `` 編譯器指令與巨集、`$` 系統任務、`.sv` 套件 `::` 成員、中文註解同行字元欄位換算，以及註解／字串內抑制誤觸發。
- 新增 `snippets/verilog.json` 提供 Verilog 與 SystemVerilog 共通的靜態程式碼片段（透過 `contributes.snippets` 載入，不含 SV 專屬語法），方言專屬模板改由 `completion.mjs` 動態提供。
- 更新 `open-waveform.mjs` 接入 `completionProvider` 並將 JSON-RPC 訊息上限調高至 20 MiB 以容納 Winc 16 MiB 文件同步；更新 `plugin.json` 宣告 `main.documents`、`main.completion`（觸發字元 `.`、`` ` ``、`$`、`:`）與 `contributes.snippets`。
- 修改檔案
  - plugins/verilog/completion.mjs
  - plugins/verilog/snippets/verilog.json
  - plugins/verilog/open-waveform.mjs
  - plugins/verilog/plugin.json
  - plugins/verilog/README.md
  - plugins/verilog/CHANGELOG.md

## 2026-12-30（0.13.0）

- 刺激分頁顯示 Icarus 錯誤與警告的位置，也將診斷送至 Winc 問題面板，供點選跳轉。沒有可定位的檔案時保留工具訊息；`vvp` 結束碼為 0 時一併擷取 stdout 中的 `$warning`、`$error` 與 `$readmemh` 失敗。
- 依編譯與執行各自的工作目錄解析診斷路徑，並以系統編碼（含 Windows CP950）分段解碼工具輸出，解決中文目錄與檔名的診斷亂碼問題，讓 Winc 問題面板可正確定位相依檔與標頭。
- 修正 `check-module` 與 `run-testbench` 的問題比對規則與診斷正規化，排除正常的 `$finish`／`$stop` 與警告延續行誤報。
- 執行刺激分頁產生的 testbench 時改以命令列直接傳入待測模組並略過 `` `include ``，修復 Windows CP950 下中文檔名無法編譯的問題。
- 修改檔案
  - plugins/verilog/diagnostics.mjs
  - plugins/verilog/run-testbench.mjs
  - plugins/verilog/stimulus-page.mjs
  - plugins/verilog/plugin.json
  - plugins/verilog/README.md
  - plugins/verilog/CHANGELOG.md

## 2026-12-30（0.12.1）

- 修復從檔案樹按「Verilog：開啟專案設定」時，Winc 0.4.0 可能因分頁索引越界而關閉。右鍵動作改為建立或尋找設定檔並顯示其路徑，使用者可從檔案樹直接開啟。
- 修改檔案
  - plugins/verilog/plugin.json
  - plugins/verilog/open-waveform.mjs
  - plugins/verilog/README.md
  - plugins/verilog/CHANGELOG.md

## 2026-12-30（0.12.0）

- 多檔案專案可以共用來源順序、頂層、include 路徑與巨集。新增右鍵入口開啟或建立 `winc-verilog.json`，Icarus 檢查、執行 testbench 和刺激分頁模擬共用同一份設定。
- 產生的 testbench 會在專案清單已編譯待測來源時略過重複 include。未設定專案時，既有的同層 `iverilog.f` 模擬流程仍可使用。
- 修改檔案
  - plugins/verilog/project-settings.mjs
  - plugins/verilog/open-waveform.mjs
  - plugins/verilog/run-testbench.mjs
  - plugins/verilog/stimulus-model.mjs
  - plugins/verilog/plugin.json
  - plugins/verilog/README.md
  - plugins/verilog/CHANGELOG.md

## 2026-12-30（0.11.0）

- 由刺激分頁執行 Icarus 並直接開啟 VCD。按照指定時間讀取輸出值，列出驗證失敗及實際值，將波形游標移到第一筆失敗。
- 可選來源模組、勾選輸入軌道與監看輸出。時間軸新增縮放、平移和跳轉，選取區間可複製、貼上和重複。
- 修改檔案
  - plugins/verilog/stimulus-model.mjs
  - plugins/verilog/stimulus-page.mjs
  - plugins/verilog/run-testbench.mjs
  - plugins/verilog/waveform-view.mjs
  - plugins/verilog/plugin.json
  - plugins/verilog/README.md
  - plugins/verilog/CHANGELOG.md

## 2026-12-30（0.10.0）

- 模擬刺激分頁可覆寫模組整數參數。將設定儲存到刺激檔，在匯入時重新計算位寬，並在生成的 testbench 使用具名參數。
- 若設定會改變既有軌道的位寬，停止套用並指出衝突的訊號，保留已編輯的刺激。
- 修改檔案
  - plugins/verilog/stimulus-model.mjs
  - plugins/verilog/stimulus-page.mjs
  - plugins/verilog/plugin.json
  - plugins/verilog/README.md
  - plugins/verilog/CHANGELOG.md

## 2026-12-30（0.9.0）

- 匯入輸入埠時可依模組參數預設值算出位寬。支援參數相依、括號、十進位整數運算，無法求值時顯示訊號名稱與原因。
- 修改檔案
  - plugins/verilog/stimulus-model.mjs
  - plugins/verilog/plugin.json
  - plugins/verilog/README.md
  - plugins/verilog/CHANGELOG.md

## 2026-12-30（0.8.0）

- 模擬刺激分頁可從待測模組匯入輸入軌道。讀取 ANSI 埠宣告及固定數字位寬，略過同名軌道，並把整次匯入視為一次可復原的操作。
- 修改檔案
  - plugins/verilog/stimulus-model.mjs
  - plugins/verilog/stimulus-page.mjs
  - plugins/verilog/plugin.json
  - plugins/verilog/README.md
  - plugins/verilog/CHANGELOG.md

## 2026-12-30（0.7.1）

- 模擬刺激分頁原本需要對照編號找訊號，且設定欄占用波形上方空間。改為直接顯示軌道名稱、時間尺、匯流排十六進位值與選取底色。
- 時間設定、新增訊號、軌道管理與精確區間改成按需展開。繪圖與拖曳共用座標，點名稱會保留選取區間。
- 修改檔案
  - `plugins/verilog/stimulus-page.mjs`
  - `plugins/verilog/waveform-view.mjs`
  - `plugins/verilog/plugin.json`
  - `plugins/verilog/README.md`
  - `plugins/verilog/CHANGELOG.md`

## 2026-12-30（0.7.0）

- 新增模擬刺激分頁，可設定結束時間、格線、輸入軌道與位寬，並對指定時間區間套用固定值、時脈、計數、亂數或反相。
- 刺激檔可儲存、重新開啟、復原和重做，能產生 Icarus 可執行的 SystemVerilog testbench。
- 修改檔案
  - `plugins/verilog/plugin.json`
  - `plugins/verilog/open-waveform.mjs`
  - `plugins/verilog/waveform-view.mjs`
  - `plugins/verilog/stimulus-model.mjs`
  - `plugins/verilog/stimulus-page.mjs`
  - `plugins/verilog/README.md`
  - `plugins/verilog/CHANGELOG.md`

## 2026-12-29（0.6.0）

- 波形分頁新增訊號搜尋、軌道排序、數值進位選擇、A／B 游標量測、邊緣吸附與格線開關。
- 「儲存檢視」把目前的軌道順序、時間區間及顯示選項寫入 VCD 旁的 `.winc-view.json`，重開 VCD 時載入。
- 修改檔案
  - `plugins/verilog/plugin.json`
  - `plugins/verilog/open-waveform.mjs`
  - `plugins/verilog/waveform-view.mjs`
  - `plugins/verilog/waveform-settings.mjs`
  - `plugins/verilog/README.md`
  - `plugins/verilog/CHANGELOG.md`

## 2026-12-29（0.5.0）

- VCD 直接在 Winc 開啟互動波形分頁。可選擇訊號、縮放和平移時間軸、以游標查看數值，以及重新讀取模擬結果。
- `open-waveform.mjs` 接上 Winc 的檔案分頁與畫布協定。`waveform-data.mjs` 讀取和解析 VCD，`waveform-view.mjs` 繪製可見範圍。取消產生 PDF。
- 修改檔案
  - `plugins/verilog/plugin.json`
  - `plugins/verilog/open-waveform.mjs`
  - `plugins/verilog/waveform-data.mjs`
  - `plugins/verilog/waveform-view.mjs`
  - `plugins/verilog/README.md`
  - `plugins/verilog/CHANGELOG.md`

## 2026-12-29（0.4.0）

- 「Verilog：開啟波形」會將 VCD 的數位訊號畫成靜態時間軸，並在 Winc 預覽分頁開啟。移除 GTKWave 執行權限與安裝需求。
- 預覽圖放在來源檔旁，重新執行時只更新插件產生的檔案。FST 會顯示改用 VCD 的提示。
- 修改檔案
  - `plugins/verilog/plugin.json`
  - `plugins/verilog/open-waveform.mjs`
  - `plugins/verilog/README.md`
  - `plugins/verilog/CHANGELOG.md`

## 2026-12-29（0.3.0）

- 在 Winc 的檔案樹和編輯器選單新增「Verilog：開啟波形」。可將選取的 `.vcd` 或 `.fst` 交給 GTKWave，也可從 testbench 尋找同資料夾的波形。
- `open-waveform.mjs` 優先使用同名波形。沒有同名檔且只有一份波形時直接開啟，多份時請使用者指定。
- 修改檔案
  - `plugins/verilog/plugin.json`
  - `plugins/verilog/open-waveform.mjs`
  - `plugins/verilog/README.md`
  - `plugins/verilog/CHANGELOG.md`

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
