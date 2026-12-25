/**
 * 纯工具函数：文件夹列表解析、路径排除判断、日期与月份计算。
 * 对应反编译包中的 ne / xt / On / ms / bs / vs / hr / Tu。
 */

/** 把逗号分隔的文件夹配置拆成去空白后的数组 */
export function splitFolders(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 路径是否落在任一排除文件夹内（大小写不敏感，按「等于或子路径」匹配） */
export function pathMatchesFolders(path: string, folders: string[]): boolean {
  const lower = path.toLowerCase();
  return folders.some((folder) => {
    const prefix = folder.toLowerCase();
    return lower === prefix || lower.startsWith(prefix + "/");
  });
}

/** 从文本中提取第一个 YYYY-MM-DD 日期字符串 */
export function extractDate(text: string): string | undefined {
  const m = text.match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : undefined;
}

/** 把 Date 格式化为本地日期 YYYY-MM-DD */
export function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** 返回以当前月为结尾、连续 count 个月的 YYYY-MM 列表（从旧到新） */
export function recentMonths(count: number): string[] {
  const result: string[] = [];
  const cursor = new Date();
  cursor.setDate(1);
  for (let back = count - 1; back >= 0; back--) {
    const d = new Date(cursor.getFullYear(), cursor.getMonth() - back, 1);
    result.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return result;
}

/** 取 Date 所在的月份键 YYYY-MM */
export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** 取路径最后一段作为文件名（对应原包 Tu） */
export function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? path : path.slice(idx + 1);
}