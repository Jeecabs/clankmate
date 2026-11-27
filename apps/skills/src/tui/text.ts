const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const WIDE =
  /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1f300}-\u{1f64f}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]/u;

function charWidth(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  const combining =
    (code >= 0x300 && code <= 0x36f) ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x20d0 && code <= 0x20ff) ||
    (code >= 0xfe00 && code <= 0xfe0f);
  if (combining) return 0;
  if (code < 32 || (code >= 0x7f && code < 0xa0)) return 0;
  return WIDE.test(char) ? 2 : 1;
}

export function width(text: string): number {
  let total = 0;
  for (const char of text.replace(ANSI, "")) total += charWidth(char);
  return total;
}

/** Cuts plain text to `max` columns, ending with an ellipsis when it had to cut. */
export function truncate(text: string, max: number): string {
  if (max <= 0) return "";
  if (width(text) <= max) return text;
  let out = "";
  let used = 0;
  let styled = false;
  for (const token of text.split(/(\x1b\[[0-9;?]*[A-Za-z])/)) {
    if (token.startsWith("\x1b[")) {
      out += token;
      styled = true;
      continue;
    }
    for (const char of token) {
      const next = charWidth(char);
      if (used + next > max - 1) return out + "…" + (styled ? "\x1b[0m" : "");
      out += char;
      used += next;
    }
  }
  return out + "…" + (styled ? "\x1b[0m" : "");
}

export function fit(text: string, size: number): string {
  const cut = truncate(text, size);
  return cut + " ".repeat(Math.max(0, size - width(cut)));
}

export function fitRight(text: string, size: number): string {
  const cut = truncate(text, size);
  return " ".repeat(Math.max(0, size - width(cut))) + cut;
}

function head(text: string, max: number): string {
  let out = "";
  let used = 0;
  for (const char of text) {
    const next = charWidth(char);
    if (used + next > max && out) break;
    out += char;
    used += next;
  }
  return out;
}

export function wrap(text: string, size: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      while (width(word) > size) {
        if (line) lines.push(line);
        line = "";
        const part = head(word, size);
        lines.push(part);
        word = word.slice(part.length);
      }
      if (!line) line = word;
      else if (width(line) + 1 + width(word) <= size) line += " " + word;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

const color = !process.env.NO_COLOR && process.stdout.isTTY;
const sgr = (open: string, close: string) => (text: string) =>
  color && text ? `\x1b[${open}m${text}\x1b[${close}m` : text;

export const style = {
  bold: sgr("1", "22"),
  dim: sgr("2", "22"),
  italic: sgr("3", "23"),
  inverse: sgr("7", "27"),
  underline: sgr("4", "24"),
  red: sgr("31", "39"),
  green: sgr("32", "39"),
  yellow: sgr("33", "39"),
  blue: sgr("34", "39"),
  magenta: sgr("35", "39"),
  cyan: sgr("36", "39"),
  gray: sgr("90", "39"),
  selected: sgr("48;5;236", "49"),
};
