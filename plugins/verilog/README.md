# Verilog

Edit Verilog and SystemVerilog in Winc, check unsaved code, run testbenches, and inspect waveforms. This guide describes the `feat/marketplace-verilog-parity` branch.

![Live diagnostics, fuzzy completion, and a template preview](images/preview-editing.gif)

![Conditional alignment and Ctags Peek](images/preview-format-peek.gif)

![Waveform cursors and zoom](images/preview-waveform.gif)

[Still image](images/preview.png)

## Install and update

1. Use Winc 0.4.x. In Settings → Plugins → Add Plugin, install the release ZIP. Winc downloads the verified runtime for your system. The separate **Check Current File** and **Run Testbench** commands still require Node.js and the relevant Icarus tools on `PATH`.
2. For development, put Node.js 24 on `PATH` and choose **Load Development Plugin** for `plugins/verilog`. Winc starts the source directly.
3. Open a workspace and a `.v` or `.sv` file. Completion and built-in formatting require no additional HDL tools. Windows x64 includes Verible for formatting and single-file syntax checks.
4. When upgrading from the older development plugin, remove it, add the same directory again, and approve the updated runtime, bundled tools and read-only Git commands.

Winc 0.4.0 can install the ZIP manually. Community code plugins require a later Winc version to appear in the catalog. [Release ZIP](https://github.com/ShangYi7/winc-verilog-plugin/releases/tag/v0.15.1) · [Runtime archives](https://github.com/ShangYi7/winc-verilog-plugin/releases/tag/runtime-v0.15.1)

## Using the plugin

- **Edit and complete code.** Type `mod` to suggest `module`, or press `Ctrl+Space`. Templates show a preview and let you move between placeholders with Tab. Suggestions include declarations, macros, package members, and named ports where applicable. Keywords follow the file extension. The plugin also registers or highlights VHDL, Tcl, UCF, SDC, XDC, UPF, and HDL file lists.
- **Lint while typing.** By default, diagnostics appear after a 600 ms pause. Linting on open or save is optional. Auto mode checks for installed tools and uses the bundled Verible syntax checker on Windows x64 if no linter is found. Results from older buffer revisions are discarded. With no source list, Icarus loads same-directory dependencies by module name when needed.
- **Format code.** Use Winc's editor menu to format a document or selection, or choose **Verilog: Format Git Changed Lines**. The Git command compares the current buffer, including unsaved text, with `HEAD`. Winc also supports formatting on save. Formatting trims trailing whitespace and can align consecutive single-line conditional assignments. Port names that share a declaration and already appear on one line stay together, provided the group has no comments and fits the column limit. A formatter error leaves the text intact. Selection and changed-line commands use the built-in formatter in place of iStyle or verilog-format.
- **Find definitions.** With Universal Ctags installed, use the editor menu to inspect a symbol, locate or peek a definition, or insert a named module instance. Peek lists workspace-relative paths and puts same-directory results first. A definition in the current file jumps directly. For a different file, use the displayed `path:line:column` in Winc's Go to File. This avoids a tab-opening crash in Winc 0.4.0. Enable Ctags completion to include symbols from unopened files.
- **Compile and simulate.** Put Icarus `iverilog` and `vvp` on `PATH`, then use the command palette to check a file or run a testbench. Open the stimulus editor from the file tree to save `.winc-stimulus.json`, generate `.winc-tb.sv`, or compare expected outputs. Testbenches can write files through system tasks such as `$dumpfile`.
- **View waveforms.** Open a local VCD from the file tree. The built-in viewer provides signal selection, radix controls, two cursors, and saved views. Saved views use a `.winc-view.json` file beside the waveform. Open FST in a compatible external viewer. For VaporView, enable its local WCP endpoint first.
- **Inspect tool detection.** Open Doctor from the file-tree context menu to see tool paths, the formatter selection, possible top modules and testbenches, include directories, file lists, and waveform paths. Check Winc's settings and status bar to see which language server is running.

File-list highlighting covers `.fl`, `.flist`, `iverilog.f`, and `verible.filelist`. Other `.f` files keep Winc's Fortran highlighting.

The stimulus editor runs each simulation in its own temporary folder. It keeps the last successful preview for each stimulus file in the current plugin process. Copy the VCD elsewhere if you want to keep it after the next successful run or a plugin restart.

## Settings

Formatting recalculates alignment for consecutive simple assignments, declarations, and named connections at the same indentation. Blank lines, comments, and other statements separate groups. The extra alignment skips strings, macros, overlong groups, and lines outside the requested range.

| Setting | Default and behavior |
| --- | --- |
| `defines`, `preprocessorHighlight` | No additional macros. Inactive regions are dimmed by default. Use values such as `DEBUG, WIDTH=8`. |
| `ctagsPath`, `ctagsCompletion` | Auto-detect Ctags. Indexing unopened files for completion is off. |
| `linter`, `linterPath`, `linterArguments`, `includeDirs` | Defaults to `auto`. The linter may be Icarus, Verilator, ModelSim, Vivado xvlog, Slang, Verible, or `none`. Specify an executable, arguments, or include paths as needed. |
| `lintWhileTyping`, `liveLintDelay`, `lintOnOpen`, `lintOnSave` | Live lint is on with a 600 ms pause, adjustable from 200 to 5000 ms. Lint on open and save is off. |
| `formatter`, `formatterPath`, `formatterArguments` | Defaults to `auto`. The explicit choice wins, then installed Verible, bundled Verible on Windows x64, then the built-in formatter. Verilog-AMS uses the built-in formatter in auto mode. |
| `formatterProjectFlags`, `formatterTimeout` | Read the closest in-workspace `.verible-format.flags` by default. Explicit style arguments take precedence. The default timeout is 2500 ms. Winc can stop waiting sooner during a save. |
| `builtinIndentSize`, `alignConditionalAssignments` | Follow the editor's indentation by default. Eligible single-line `if`, `else if`, and `else` assignments align by default. |
| `waveformViewer`, `wcpPort`, `externalWaveformViewerPath` | Defaults to `auto`. Options include the built-in viewer, VaporView, Surfer, GTKWave, or a custom executable. VaporView uses local port 54322 by default. |
| `languageServer`, `vhdlLanguageServer`, `tclLanguageServer` | Default to `none`. Install a compatible server and enable it in Winc's language server settings. |
| `useWsl`, `wslDistro` | WSL is off. On Windows, a selected Verilator or Slang can use the configured distribution. |

Use `winc-verilog.json` when files span directories or module names differ from file names. For example:

```json
{
  "version": 1,
  "top": "counter",
  "sources": ["rtl/types.sv", "rtl/counter.sv"],
  "includeDirs": ["include"],
  "defines": { "WIDTH": 8, "SIMULATION": null }
}
```

List sources in compile order. Paths are relative to the configuration file and stay in the project. `top` is optional. A `null` macro value defines only its name. Icarus also recognizes `iverilog.f` beside the file or at the workspace root. The testbench command adds the active testbench separately. Live lint accepts flat source lists, include directories, and macros. Use your project's build command for nested lists or custom invocations.

## Permissions and data

| Permission | Why the plugin uses it |
| --- | --- |
| Workspace files and edits | Read sources, project settings, and waveforms. Apply accepted completions or formatting and write stimulus or waveform view files when requested. |
| Main process and Node.js | Receive Winc's document events and implement completion, live lint, Ctags navigation, and waveform pages. |
| HDL tools, Ctags, and viewers | Run selected linters, formatters, language servers, Icarus, WSL, or waveform viewers according to settings. |
| Read-only Git commands | Use `rev-parse`, `--literal-pathspecs ls-tree`, and `cat-file blob` to compare `HEAD` with the current buffer. |

Live lint passes the unsaved buffer to a local tool through a temporary copy or standard input. VaporView's WCP mode passes the waveform path to its local endpoint.

## License, limits, and verification

- The original plugin code is licensed under MIT.
- Windows x64 includes the official CHIPS Alliance Verible formatter and syntax checker from `v0.0-4318-g18044dc8` under Apache License 2.0. Other platforms can use installed Verible or built-in formatting. Full lint rules and language-server support require their own tools.
- Live lint uses unsaved text from one file at a time. Other files are read from disk. Live lint skips buffers larger than 2 MiB. Windows batch launchers reject arguments the plugin cannot pass safely.
- The built-in viewer handles local digital VCD up to 16 MiB, 48 signals and 80,000 changes. It shows up to eight tracks at once. For mixed line endings, formatting only trims trailing whitespace if a formatter changes the line count.
- The main editing flows were tested in an isolated Winc on Windows x64. Verilator and Slang inside WSL, some commercial tools, external waveform viewers, and language servers have gaps in real-tool testing.

[Plugin license](LICENSE) · [Verible license, notices, and SHA-256](vendor/verible/NOTICE.md) · [Changelog](CHANGELOG.md) · [Verified behavior and feature comparison](PARITY.md)
