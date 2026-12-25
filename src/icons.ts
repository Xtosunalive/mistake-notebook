import { addIcon } from "obsidian";
import { lucideIconSvg } from "./ui/lucide-icon";

/** 插件自注册的家形图标 ID（用于视图标签、功能带图标） */
export const HOME_ICON_ID = "j-dashboard-home";

/** 把家形图标注册进 Obsidian 图标库（使用与 cheeses 一致的 Lucide house） */
export function registerHomeIcon(): void {
  addIcon(HOME_ICON_ID, lucideIconSvg("house"));
}
