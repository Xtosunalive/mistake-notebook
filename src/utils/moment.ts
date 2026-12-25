import { moment as obsidianMoment } from "obsidian";

/**
 * Obsidian 暴露的 moment 实例。
 * obsidian.d.ts 将其标注为命名空间类型 `typeof Moment`，在 TS 下不可直接调用，
 * 这里做一次类型收窄，统一从本文件导入。
 */
export const moment = obsidianMoment as unknown as (...args: any[]) => any;
