# Winc Verilog

[English](README.md) · [繁體中文](README.zh-Hant.md) · 简体中文

这个 [Winc](https://winc.si) 插件可以编辑 Verilog 和 SystemVerilog、在输入时提示错误、运行 Icarus 测试平台，以及查看波形。安装、设置和所需权限请看[插件说明](plugins/verilog/README.zh-CN.md)。

![Winc 实时诊断、模糊补全与模板预览](plugins/verilog/images/preview-editing.gif)

[条件对齐与 Ctags 定义预览](plugins/verilog/images/preview-format-peek.gif) · [波形光标与缩放](plugins/verilog/images/preview-waveform.gif) · [静态截图](plugins/verilog/images/preview.png)

## 开发

[v0.15.0 发布页](https://github.com/ShangYi7/winc-verilog-plugin/releases/tag/v0.15.0)提供手动安装 ZIP。以下步骤用于开发。

```sh
git clone --branch feat/marketplace-verilog-parity https://github.com/ShangYi7/winc-verilog-plugin.git
```

1. 安装 Winc 0.4.x，并把 Node.js 24 加入 `PATH`。准备官方 Node.js 的 `LICENSE`，运行下方命令后再加载 `plugins/verilog`。修改源码后，先停用插件再重新构建。
2. 把 Icarus Verilog 和 Universal Ctags 加入 `PATH`，再运行 `node --test 'tests/*.test.mjs'`。部分测试会实际运行这两个工具。
3. 运行 `winc plugin check plugins/verilog` 检查插件清单。

```sh
node scripts/stage-winc-runtime.mjs plugins/verilog/.winc-bin NODE-LICENSE
```

[官方 Node.js 许可](https://github.com/nodejs/node/blob/v24.21.0/LICENSE)

## 打包

运行 `winc plugin pack plugins/verilog -o winc-verilog.zip` 生成本地 ZIP。仓库中包含固定版本的 Windows x64 Verible。可查阅[更新记录](plugins/verilog/CHANGELOG.md)、[许可](plugins/verilog/LICENSE)和[验证范围及限制](plugins/verilog/PARITY.md)。
