# Verilog

在 Winc 编辑 Verilog 与 SystemVerilog、实时检查未保存的代码、运行测试平台，也可以在同一个窗口查看波形。这份说明适用于 `feat/marketplace-verilog-parity`。

![Winc 实时诊断、模糊补全与模板预览](images/preview-editing.gif)

![条件对齐与 Ctags 定义预览](images/preview-format-peek.gif)

![波形光标与缩放](images/preview-waveform.gif)

[静态截图](images/preview.png)

## 安装与更新

1. 使用 Winc 0.4.x，从「设置 → 插件 → 新增插件」安装发布 ZIP。Winc 会下载并验证对应平台的运行环境。「检查当前文件」和「运行测试平台」命令仍需要将 Node.js 和对应的 Icarus 工具加入 `PATH`。
2. 开发时将 Node.js 24 加入 `PATH`，再选择加载 `plugins/verilog` 开发文件夹。Winc 会直接启动源码。
3. 打开工作区，再打开 `.v` 或 `.sv` 文件。基本补全和内置格式化不需要额外的 HDL 工具。Windows x64 随附 Verible 格式化和单文件语法检查。
4. 更新若涉及权限变化，请先在 Winc 移除原本的开发插件，再选同一文件夹重新加入并核准权限。这个分支较早的安装可能会要求核准主进程、随附 Verible 与 Git 只读命令。

Winc 0.4.0 可以手动安装 ZIP。社区代码插件需要高于 0.4.0 的 Winc，才会显示在目录中。 [发布 ZIP](https://github.com/ShangYi7/winc-verilog-plugin/releases/tag/v0.15.3) · [跨平台运行包](https://github.com/ShangYi7/winc-verilog-plugin/releases/tag/runtime-v0.15.3)

## 使用方式

- **编辑与补全**。输入 `mod` 可选 `module`，也可按 `Ctrl+Space`。模板会先显示插入内容，可用 Tab 在字段间移动。声明、宏、包成员及具名端口可依语境补全。关键字依扩展名区分 Verilog、SystemVerilog 和 Verilog-AMS。插件也提供 VHDL、Tcl、UCF、SDC、XDC、UPF 及 HDL 文件列表的语言对应或高亮。
- **输入时检查**。默认停下 600 毫秒后检查未保存的文件，错误会标到编辑器。可另外启用打开文件或保存时的 lint。自动模式会找已安装的工具，Windows x64 找不到 linter 时会用随附 Verible 做语法检查。运行结果若已落后于当前修订就丢弃。Icarus 在未指定来源时按需加载同文件夹、与模块同名的来源。
- **整理代码**。从编辑器菜单运行全文格式化、格式化选择范围或「Verilog：格式化 Git 变更行」，也可打开 Winc 的保存时格式化。Git 变更行与 `HEAD` 比较，包含尚未保存的修改。格式化可清理行尾空白、对齐符合条件的单行 `if` 赋值分支，遇到工具错误会保留原文。同一声明中原本在一行的端口名称，例如 `input [3:0] x, y,`，在没有注释且未超出列宽时会保留在同一行。iStyle 和 verilog-format 的范围操作使用内置格式化。
- **查找定义**。安装 Universal Ctags 后，可以从编辑器菜单定位或预览定义、查看符号和插入具名模块实例。Peek 显示工作区相对路径，同一文件夹的定义排在前面。同一文件可以直接跳转；跨文件时，请把显示的 `路径:行:列` 输入 Winc 的「转到文件」，以避开 Winc 0.4.0 打开新标签页时的崩溃。启用跨文件补全后，插件才会索引未打开的文件。
- **编译、模拟与刺激**。把 Icarus 的 `iverilog` 和 `vvp` 加入 `PATH`，再用命令面板检查当前文件或运行测试平台。可从文件树打开刺激编辑，建立 `.winc-stimulus.json`、产生 `.winc-tb.sv` 并比较预期输出。运行测试平台可能透过 `$dumpfile` 等系统任务写入文件。
- **打开波形**。文件树可直接打开本地 VCD。内置页面可选信号、切换进制、移动双光标和保存视图；视图设置存于波形旁的 `.winc-view.json`。FST 可交给支持的外部查看器。选用 VaporView 时，请先启用其本地 WCP 端点。
- **找外部工具**。从文件树右键打开 Doctor，查看工具路径、格式化选择、顶层与测试平台候选、头文件目录、文件列表和波形。语言服务器实际启用状况请看 Winc 设置与状态列。

文件列表高亮适用于 `.fl`、`.flist`、`iverilog.f` 和 `verible.filelist`。其他 `.f` 文件沿用 Winc 的 Fortran 高亮。

激励编辑器会为每次仿真建立独立的临时文件夹，并为每份激励文件保留当前插件进程中最后一次成功的预览。如需在下次成功仿真或重启插件后继续使用该波形，请将 VCD 复制到其他位置。

## 设置

格式化会重新对齐相同缩进的连续简单赋值、声明和具名连接。空行、注释或其他语句会分隔分组。字符串、宏、超出列宽和范围外的行会跳过额外对齐。

| 设置 | 默认与用途 |
| --- | --- |
| `defines`、`preprocessorHighlight` | 宏默认空白，非作用区域默认淡化。可填 `DEBUG, WIDTH=8`。 |
| `ctagsPath`、`ctagsCompletion` | 路径默认自动检测，未打开文件的 Ctags 补全默认关闭。 |
| `linter`、`linterPath`、`linterArguments`、`includeDirs` | 默认 `auto`，可选 Icarus、Verilator、ModelSim、Vivado xvlog、Slang、Verible 或 `none`。可指定可运行文件、参数与头文件搜寻路径。 |
| `lintWhileTyping`、`liveLintDelay`、`lintOnOpen`、`lintOnSave` | 输入时默认打开，延迟 600 毫秒，可调为 200 至 5000 毫秒。打开文件和保存时的 lint 默认关闭。 |
| `formatter`、`formatterPath`、`formatterArguments` | 默认 `auto`。顺序为明确指定的工具、已安装的 Verible、随附的 Windows x64 Verible、内置。Verilog-AMS 自动选用内置。 |
| `formatterProjectFlags`、`formatterTimeout` | 默认读取工作区内最近的 `.verible-format.flags`，明确指定的风格参数优先。默认超时 2500 毫秒；Winc 保存时可能更早停止等候。 |
| `builtinIndentSize`、`alignConditionalAssignments` | 内置格式化默认跟随编辑器缩排。符合安全条件的单行 `if`、`else if`、`else` 赋值默认对齐。 |
| `waveformViewer`、`wcpPort`、`externalWaveformViewerPath` | 默认 `auto`，可选内置、VaporView、Surfer、GTKWave 或自定义可运行文件。VaporView 默认使用本地连接埠 54322。 |
| `languageServer`、`vhdlLanguageServer`、`tclLanguageServer` | 默认 `none`。安装兼容服务器后从 Winc 的语言服务器设置启用。 |
| `useWsl`、`wslDistro` | 默认关闭。在 Windows 可指定 WSL 发行版，供指定的 Verilator 或 Slang 使用。 |

跨文件夹或文件名和模块名称不同时，建立 `winc-verilog.json`。例如：

```json
{
  "version": 1,
  "top": "counter",
  "sources": ["rtl/types.sv", "rtl/counter.sv"],
  "includeDirs": ["include"],
  "defines": { "WIDTH": 8, "SIMULATION": null }
}
```

依编译顺序列出来源。路径相对于配置文件，且须在项目内。`top` 可省略。`null` 只定义宏名称。Icarus 也识别同一目录或工作区根目录的 `iverilog.f`。测试平台命令会另外加入当前的测试平台；实时检查接受平面来源列表、头文件目录和宏，需要嵌套列表或自定义命令的构建请使用项目自己的编译流程。

## 权限与资料

| 权限 | 用途 |
| --- | --- |
| 工作区文件、编辑 | 读取来源、项目设置与波形，套用你接受的补全或格式化，及在使用刺激编辑、波形视图设置时保存相关文件。 |
| 主进程与 Node.js | 接收 Winc 的文件事件，处理补全、实时诊断、Ctags 导航和波形页面。 |
| 运行 HDL 工具、Ctags 与波形查看器 | 依设置运行所选的 linter、格式化工具、语言服务器、Icarus、WSL 或外部波形查看器。 |
| Git 只读命令 | `rev-parse`、`--literal-pathspecs ls-tree` 及 `cat-file blob` 用于读取 `HEAD` 并与当前缓冲区比较。 |

实时检查会把一份未保存的缓冲区交给本地工具。外部 linter 可读取临时副本，随附语法工具使用标准输入。VaporView 的 WCP 模式会把波形路径送到本地端点。

## 许可、限制与验证

- 插件的原创代码采用 MIT 许可。
- Windows x64 随附 CHIPS Alliance Verible `v0.0-4318-g18044dc8` 的格式化与语法检查程序，许可为 Apache License 2.0。其他平台可用已安装的 Verible 或内置格式化。随附语法工具只检查单文件语法，完整 lint 规则与语言服务器需另装。
- 实时检查一次只用当前文件的未保存内容，其他来源仍从磁盘读取。超过 2 MiB 的缓冲区会略过实时检查。Windows 批次 linter 遇到无法安全传递的参数时会拒绝启动。
- 内置波形限本地数字 VCD，每个文件上限 16 MiB、48 个信号及 80,000 次变化，同时显示最多 8 条轨道。混合换行且须重排行数时，格式化只清理行尾。
- 已在 Windows x64 的独立 Winc 验证主要编辑流程。WSL 内的 Verilator／Slang、部分商用工具、外部波形查看器与语言服务器的真实环境验证仍有缺口。

[插件许可](LICENSE) · [Verible 许可、第三方声明与 SHA-256](vendor/verible/NOTICE.md) · [更新记录](CHANGELOG.md) · [验证范围与功能对照](PARITY.md)
