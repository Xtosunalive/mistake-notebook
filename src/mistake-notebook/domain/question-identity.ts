import { choiceOptions } from "./grading";

/** 题号模式：Q12 后接可选标点和空白；"12、" "12)" "12]" "12." 仅当后面不是（可含空白的）数字时才算题号。 */
const QUESTION_NO = /^(?:q\d+(?=\s|[.、)）\]]|$)\s*[.、)）\]]?\s*|\d+\s*[、)）\]](?!\s*\d)\s*|\d+\s*\.(?!\s*\d)\s*)/i;

function toHalfWidth(text: string): string {
  let out = "";
  for (const char of text) {
    if (char === "　") {
      out += " ";
      continue;
    }
    const code = char.codePointAt(0) ?? 0;
    out += code >= 0xff01 && code <= 0xff5e ? String.fromCharCode(code - 0xfee0) : char;
  }
  return out;
}

function normalizeIdentity(text: string, stripQuestionNo: boolean, stripTrailingPunctuation = true): string {
  let value = toHalfWidth(text.trim()).replace(/[‘’“”]/g, char => (char === "“" || char === "”") ? "\"" : "'");
  if (stripQuestionNo) value = value.replace(QUESTION_NO, "");
  value = value.replace(/_{3,}/g, "___");
  value = value.replace(/\s+/g, (match, offset: number, source: string) => {
    const before = offset > 0 ? source[offset - 1] : "";
    const after = offset + match.length < source.length ? source[offset + match.length] : "";
    return /[A-Za-z0-9]/.test(before) && /[A-Za-z0-9]/.test(after) ? " " : "";
  });
  return stripTrailingPunctuation ? value.replace(/[。.]$/, "") : value;
}

/** 仅用于题目判重，永不落盘：保留大小写与符号，忽略选项标签，选项按顺序参与比较。 */
export function questionKey(stem: string, options: string[]): string {
  return JSON.stringify([
    normalizeIdentity(stem, true),
    choiceOptions(options).map(option => normalizeIdentity(option.text, false, false)),
  ]);
}
