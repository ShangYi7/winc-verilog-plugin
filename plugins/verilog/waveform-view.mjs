export const MAX_VISIBLE = 8;

const PALETTE = {
  background: 0x1b1713,
  grid: 0x443529,
  label: 0xc6b5a2,
  high: 0xcce566,
  unknown: 0x5ebef4,
  cursor: 0xe7e7ec,
  cursorB: 0xfa9b60,
};
const DIGITS = ["75557", "26227", "71747", "71717", "55711", "74717", "74757", "71111", "75757"];

/** 訊號欄與時間尺共用同一套座標，避免拖曳時偏移。 */
export function timelineLayout(width, height) {
  const left = Math.min(132, Math.floor(width * 0.24));
  const top = Math.min(32, Math.floor(height / 4));
  return { left, top, span: Math.max(1, width - left - Math.min(24, width / 10) - 1) };
}

// NOTE: Winc 畫布只接收像素。每個字元由五欄位元組成，保留 Verilog 的大小寫差異。
const glyphs = new Map(Array.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_.$-", (letter, index) => [
  letter, Buffer.from([
    "3e5149453e","00427f4000","4261514946","2141454b31","1814127f10","2745454539","3c4a494930","0171090503","3649494936","064949291e",
    "7e1111117e","7f49494936","3e41414122","7f4141221c","7f49494941","7f09090901","3e4141497a","7f0808087f","00417f4100","2040413f01",
    "7f08142241","7f40404040","7f020c027f","7f0408107f","3e4141413e","7f09090906","3e4151215e","7f09192946","4649494931","01017f0101",
    "3f4040403f","1f2040201f","7f2018207f","6314081463","0708700807","6151494543",
    "2054545478","7f48444438","3844444420","384444487f","3854545418","087e090102","0c5252523e","7f08040478","00447d4000","2040443d00",
    "7f10284400","00417f4000","7c04180478","7c08040478","3844444438","7c14141408","081414187c","7c08040408","4854545420","043f444020",
    "3c4040207c","1c2040201c","3c4030403c","4428102844","0c5050503c","4464544c44","4040404040","0060600000","244a7f4a12","0808080808",
  ][index], "hex"),
]));

/** 將文字限制在欄寬內，完整名稱仍能在選取資訊讀取。 */
function caption(rectangle, text, left, center, color, size, limit) {
  const count = Math.max(0, Math.floor(limit / (6 * size)));
  const label = text.length > count ? text.slice(0, Math.max(0, count - 2)) + ".." : text;
  for (const [index, letter] of [...label].entries()) {
    const columns = glyphs.get(letter);
    if (!columns) continue;
    for (const [column, mask] of columns.entries()) {
      for (let bit = 0; bit < 7; bit++) {
        if (!(mask & (1 << bit))) continue;
        const x = left + (index * 6 + column) * size;
        const y = center + (bit - 3.5) * size;
        rectangle(x, y, x + size - 1, y + size - 1, color);
      }
    }
  }
}

export function ticksLabel(trace, time) {
  const scale = /^(1|10|100)(s|ms|us|ns|ps|fs)$/.exec(trace.timescale);
  if (!scale) return `${time} ticks`;
  const units = ["fs", "ps", "ns", "us", "ms", "s"];
  const input = units.indexOf(scale[2]);
  const factor = Number(scale[1]);
  const shift = Math.min(units.length - input - 1, Math.floor(Math.log10(Math.max(1, trace.end * factor)) / 3));
  return `${Number((time * factor / 1000 ** shift).toPrecision(9))} ${units[input + shift]}`;
}

/**
 * 在已排序的變化紀錄中尋找指定時間的值，點選或縮放時不用逐筆重掃。
 * @param {{time: number, value: string}[]} entries 訊號變化
 * @param {number} time VCD 時間
 * @returns {number} 最後一筆變化的索引，尚無變化時為 -1
 */
function indexAt(entries, time) {
  let left = 0;
  let right = entries.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (entries[middle].time <= time) left = middle + 1;
    else right = middle;
  }
  return left - 1;
}

/**
 * 用選定進位顯示游標數值。含 X 或 Z 時保留各位元的原始狀態。
 * @param {object} signal 數位訊號
 * @param {number} time VCD 時間
 * @param {"bin"|"hex"|"unsigned"|"signed"} radix 數值進位
 * @returns {string} 顯示文字
 */
export function valueAt(signal, time, radix = "bin") {
  const value = signal.entries[indexAt(signal.entries, time)]?.value ?? "x";
  if (radix !== "bin" && value.length <= signal.bits && signal.bits <= 256 && /^[01]+$/.test(value)) {
    const number = BigInt(`0b${value}`);
    if (radix === "hex") return `0x${number.toString(16).toUpperCase().padStart(Math.ceil(signal.bits / 4), "0")}`;
    if (radix === "signed") return BigInt.asIntN(signal.bits, number).toString();
    if (radix === "unsigned") return number.toString();
  }
  const padding = /^[xz]/.test(value) ? value[0] : "0";
  const prefix = Math.min(64, Math.max(0, signal.bits - value.length));
  const text = padding.repeat(prefix) + value.slice(0, 64);
  return (text.length > 64 || signal.bits > 64 ? `${text.slice(0, 64)}…` : text).toUpperCase();
}

export function visibleSignals(state) {
  return [...state.selected].map((index) => state.trace.signals[index]);
}

export function nearestEdge(signal, time, tolerance) {
  const index = indexAt(signal.entries, time);
  const before = signal.entries[index]?.time;
  const after = signal.entries[index + 1]?.time;
  const nearest = before === undefined || (after !== undefined && after - time < time - before) ? after : before;
  return nearest !== undefined && Math.abs(time - nearest) <= tolerance ? nearest : time;
}

export function adjustRange(state, start, span) {
  const total = Math.max(1, state.trace.end);
  const width = Math.min(total, Math.max(1, Math.round(span)));
  state.start = Math.min(total - width, Math.max(0, Math.round(start)));
  state.stop = state.start + width;
}

export function zoom(state, factor, time = (state.marker === "B" ? state.cursorB : state.cursor) ?? (state.start + state.stop) / 2) {
  const width = state.stop - state.start;
  const anchor = Math.max(state.start, Math.min(state.stop, time));
  adjustRange(state, anchor - (anchor - state.start) * factor, width * factor);
}

/**
 * 畫出當前時間區間。只遍歷可見區間的變化，讓移動游標和縮放不用重畫整份 VCD。
 * @param {object} state 目前分頁的波形、顯示範圍和游標
 * @param {number} width Winc 要求的像素寬度
 * @param {number} height Winc 要求的像素高度
 * @returns {Buffer} RGBA 畫布
 */
export function drawFrame(state, width, height) {
  const pixels = Buffer.alloc(width * height * 4);
  const rgba = (rgb) => Buffer.from([rgb & 255, (rgb >>> 8) & 255, rgb >>> 16, 255]);
  const colors = Object.fromEntries(Object.entries(PALETTE).map(([key, value]) => [key, rgba(value)]));
  pixels.fill(colors.background);
  const rectangle = (left, top, right, bottom, color) => {
    const x1 = Math.max(0, Math.round(left));
    const x2 = Math.min(width - 1, Math.round(right));
    if (x2 < x1) return;
    for (let row = Math.max(0, Math.round(top)); row <= Math.min(height - 1, Math.round(bottom)); row++) {
      pixels.fill(color, (row * width + x1) * 4, (row * width + x2 + 1) * 4);
    }
  };
  const signals = visibleSignals(state);
  const editing = Number.isInteger(state.activeTrack);
  const inset = Math.min(24, width / 8);
  const { left, top, span } = editing ? timelineLayout(width, height)
    : { left: inset, top: 0, span: Math.max(1, width - inset * 2 - 1) };
  const x = (time) => left + (time - state.start) / (state.stop - state.start) * span;
  const band = (height - top) / Math.max(1, signals.length);
  if (editing) {
    const y = top + state.activeTrack * band;
    rectangle(0, 0, width - 1, top - 1, rgba(0x2d231c));
    rectangle(0, y, width - 1, y + band - 1, rgba(0x2b2218));
    rectangle(0, y, 3, y + band - 1, colors.high);
    rectangle(left - 1, 0, left - 1, height - 1, colors.grid);
    caption(rectangle, "ns", 14, top / 2, colors.label, 2, left);
    const lower = Math.min(state.cursor, state.cursorB);
    const upper = Math.max(state.cursor, state.cursorB);
    if (upper > state.start && lower < state.stop && lower < upper) {
      rectangle(x(Math.max(lower, state.start)), y, x(Math.min(upper, state.stop)), y + band - 1, rgba(0x443321));
      rectangle(x(Math.max(lower, state.start)), top - 2, x(Math.min(upper, state.stop)), top - 1, colors.cursorB);
    }
    // NOTE: 只略過太密的標籤，吸附仍使用原始格線。
    const tickSize = span > 400 && top >= 24 && state.stop < 10000 ? 2 : 1;
    const spacing = Math.max(44, String(state.stop).length * 6 * tickSize + 14);
    const stride = state.gridStep * Math.max(1, Math.ceil(spacing * (state.stop - state.start) / span / state.gridStep));
    for (let tick = Math.ceil(state.start / stride) * stride; tick < state.stop; tick += stride) {
      if (tick && x(state.stop) - x(tick) < spacing) break;
      caption(rectangle, String(tick), x(tick) - String(tick).length * 3 * tickSize, top / 2, colors.label, tickSize, spacing);
    }
    const end = String(state.stop);
    caption(rectangle, end, Math.min(width - end.length * 6 * tickSize, x(state.stop) - end.length * 3 * tickSize), top / 2, colors.label, tickSize, spacing);
  }
  if (state.grid) {
    const window = state.stop - state.start;
    const step = state.gridStep ? state.gridStep * Math.max(1, Math.ceil(window / state.gridStep / 40)) : window / 8;
    const first = state.gridStep ? Math.ceil(state.start / step) * step : state.start;
    for (let tick = first, count = 0; tick <= state.stop && count < 42; tick += step, count++) {
      const column = x(tick);
      rectangle(column, top, column, height - 1, colors.grid);
    }
  }
  for (const [row, signal] of signals.entries()) {
    const center = top + (row + 0.5) * band;
    const amplitude = Math.max(1, Math.min(editing ? 22 : 8, band * 0.24));
    const scale = band >= 26 ? 2 : 1;
    if (editing) {
      const size = signal.name.length * 12 <= left - 20 && band >= 24 ? 2 : 1;
      caption(rectangle, signal.name, 14, center, row === state.activeTrack ? colors.high : colors.label, size, left - 20);
    } else for (const [line, bits] of [...DIGITS[row + 1]].entries()) {
      for (let column = 0; column < 3; column++) {
        if ((Number(bits) & (4 >> column)) !== 0) {
          const left = Math.round((inset - 3 * scale) / 2) + column * scale;
          const top = Math.round(center - 2.5 * scale) + line * scale;
          rectangle(left, top, left + scale - 1, top + scale - 1, colors.label);
        }
      }
    }
    rectangle(0, top + (row + 1) * band - 1, width - 1, top + (row + 1) * band - 1, colors.grid);
    const entries = signal.entries;
    let index = indexAt(entries, state.start);
    let time = state.start;
    let previous;
    while (time < state.stop) {
      const value = entries[index]?.value ?? "x";
      const until = Math.min(entries[index + 1]?.time ?? state.stop, state.stop);
      const unknown = /[xz]/.test(value);
      const color = unknown ? colors.unknown : editing && row !== state.activeTrack ? colors.cursorB : colors.high;
      const left = x(time);
      const right = x(until);
      if (editing && right - left > 20 && (signal.bits > 1 || unknown)) {
        const label = valueAt(signal, time, "hex");
        const size = signal.bits > 1 && amplitude >= 12 && label.length * 12 + 10 <= right - left ? 2 : 1;
        const baseline = signal.bits === 1 ? center - 7 : center;
        if (label.length * 6 * size + 8 <= right - left) {
          caption(rectangle, label, (left + right) / 2 - label.length * 3 * size, baseline, color, size, right - left);
        }
      }
      if (signal.bits > 1) {
        rectangle(left, center - amplitude, right, center - amplitude, color);
        rectangle(left, center + amplitude, right, center + amplitude, color);
        rectangle(left, center - amplitude, left, center + amplitude, color);
      } else {
        const level = unknown ? center : center + (value === "1" ? -amplitude : amplitude);
        rectangle(left, level, right, level + Number(editing), color);
        if (previous !== undefined) rectangle(left, Math.min(previous, level), left, Math.max(previous, level), color);
        previous = level;
      }
      time = until;
      index++;
    }
  }
  for (const [cursor, color] of [[state.cursor, colors.cursor], [state.cursorB, colors.cursorB]]) {
    if (cursor !== null && cursor >= state.start && cursor <= state.stop) {
      const at = x(cursor);
      rectangle(at, top, at, height - 1, color);
    }
  }
  return pixels;
}
