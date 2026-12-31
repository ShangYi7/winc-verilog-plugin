# Winc Verilog

English · [繁體中文](README.zh-Hant.md) · [简体中文](README.zh-CN.md)

A [Winc](https://winc.si) plugin for editing Verilog and SystemVerilog, checking code as you type, running Icarus testbenches, and viewing waveforms. See the [plugin guide](plugins/verilog/README.md) for installation, settings, and permissions.

![Live diagnostics, fuzzy completion, and a template preview](plugins/verilog/images/preview-editing.gif)

[Conditional alignment and Ctags Peek](plugins/verilog/images/preview-format-peek.gif) · [Waveform cursors and zoom](plugins/verilog/images/preview-waveform.gif) · [Still image](plugins/verilog/images/preview.png)

## Development

The [v0.15.0 release](https://github.com/ShangYi7/winc-verilog-plugin/releases/tag/v0.15.0) provides a ZIP for manual installation. The steps here are for development.

```sh
git clone --branch feat/marketplace-verilog-parity https://github.com/ShangYi7/winc-verilog-plugin.git
```

1. Install Winc 0.4.x and put Node.js 24 on `PATH` for development. Stage the local runtime using the official Node.js `LICENSE`, then load `plugins/verilog` as a development plugin. To rebuild after editing the source, disable the plugin first.
2. Run `node --test 'tests/*.test.mjs'` with Icarus Verilog and Universal Ctags on `PATH` for the real-tool tests.
3. Run `winc plugin check plugins/verilog` to validate the manifest.

```sh
node scripts/stage-winc-runtime.mjs plugins/verilog/.winc-bin NODE-LICENSE
```

[Official Node.js license](https://github.com/nodejs/node/blob/v24.21.0/LICENSE)

## Packaging

Run `winc plugin pack plugins/verilog -o winc-verilog.zip` to build a local ZIP. The pinned Windows x64 Verible binaries are already in the repository. See the [changelog](plugins/verilog/CHANGELOG.md), [license](plugins/verilog/LICENSE), and [test coverage and limitations](plugins/verilog/PARITY.md).
