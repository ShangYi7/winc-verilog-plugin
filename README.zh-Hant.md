# Winc Verilog

[English](README.md) · 繁體中文 · [简体中文](README.zh-CN.md)

這個 [Winc](https://winc.si) 外掛可以編輯 Verilog 和 SystemVerilog、在打字時提示錯誤、執行 Icarus 測試平台，以及檢視波形。安裝、設定與各項權限請看[外掛說明](plugins/verilog/README.zh-Hant.md)。

![Winc 即時診斷、模糊補全與模板預覽](plugins/verilog/images/preview-editing.gif)

[條件對齊與 Ctags 定義預覽](plugins/verilog/images/preview-format-peek.gif) · [波形游標與縮放](plugins/verilog/images/preview-waveform.gif) · [靜態截圖](plugins/verilog/images/preview.png)

## 開發

本文件說明 `feat/marketplace-verilog-parity` 的功能。外掛清單的版號仍是 `0.14.0`。GitHub 上已發佈的 [v0.14.0 ZIP](https://github.com/ShangYi7/winc-verilog-plugin/releases/tag/v0.14.0) 是同版號較早的建置。

```sh
git clone --branch feat/marketplace-verilog-parity https://github.com/ShangYi7/winc-verilog-plugin.git
```

1. 安裝 Winc 0.4.x，將 Node.js 22 以上加入 `PATH`，供開發與測試使用。選取 `plugins/verilog` 載入為開發外掛。
2. 把 Icarus Verilog 和 Universal Ctags 加入 `PATH`，再執行 `node --test 'tests/*.test.mjs'`，其中部分測試會實際執行這兩套工具。
3. 執行 `winc plugin check plugins/verilog` 檢查外掛清單。

## 打包

執行 `winc plugin pack plugins/verilog -o winc-verilog.zip` 產生本機 ZIP。Windows x64 的 Verible 執行檔已固定版本並收錄於儲存庫。另可查閱[更新紀錄](plugins/verilog/CHANGELOG.md)、[授權](plugins/verilog/LICENSE)及[驗證範圍與限制](plugins/verilog/PARITY.md)。
