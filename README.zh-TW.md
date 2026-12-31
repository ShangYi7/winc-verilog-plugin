# Winc Verilog

[English](README.md) · 繁體中文 · [简体中文](README.zh-CN.md)

這個 [Winc](https://winc.si) 外掛可以編輯 Verilog 和 SystemVerilog、在打字時提示錯誤、執行 Icarus 測試平台，以及檢視波形。安裝、設定與各項權限請看[外掛說明](plugins/verilog/README.zh-TW.md)。

![Winc 即時診斷、模糊補全與模板預覽](plugins/verilog/images/preview-editing.gif)

[條件對齊與 Ctags 定義預覽](plugins/verilog/images/preview-format-peek.gif) · [波形游標與縮放](plugins/verilog/images/preview-waveform.gif) · [靜態截圖](plugins/verilog/images/preview.png)

## 開發

Winc 0.4.0 即使已啟用繁體中文語言包，仍會用 `zh-CN` 選擇外掛總覽、設定名稱與 README。可在 GitHub 直接開啟上方的繁中說明。外掛執行時會另外辨識繁中介面，套用繁中的選單、訊息與模板說明。

[v0.15.0 發佈頁](https://github.com/ShangYi7/winc-verilog-plugin/releases/tag/v0.15.3)提供手動安裝 ZIP。下列步驟用於開發。

```sh
git clone --branch feat/marketplace-verilog-parity https://github.com/ShangYi7/winc-verilog-plugin.git
```

1. 安裝 Winc 0.4.x，把 Node.js 24 加入 `PATH`，再從 Winc 載入剛複製的 `plugins/verilog` 開發資料夾。
2. 把 Icarus Verilog 和 Universal Ctags 加入 `PATH`，再執行 `node --test 'tests/*.test.mjs'`，其中部分測試會實際執行這兩套工具。
3. 執行 `winc plugin check plugins/verilog` 檢查外掛清單。

## 打包

執行 `winc plugin pack plugins/verilog -o winc-verilog.zip` 產生本機 ZIP。Windows x64 的 Verible 執行檔已固定版本並收錄於儲存庫。另可查閱[更新紀錄](plugins/verilog/CHANGELOG.md)、[授權](plugins/verilog/LICENSE)及[驗證範圍與限制](plugins/verilog/PARITY.md)。
