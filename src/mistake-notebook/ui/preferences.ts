import type { App } from "obsidian";

/** Obsidian 1.8.7 起按库存储。旧宿主在键中加入库名，旧版全局键只迁移一次。 */
export class Preferences {
  constructor(private app: App) {}

  read(key: string, legacy = key, canMigrate?: (value: unknown) => boolean): unknown {
    try {
      const stored = this.app.loadLocalStorage && this.app.saveLocalStorage
        ? this.app.loadLocalStorage(key)
        : JSON.parse(window.localStorage.getItem(this.app.vault.getName() + ":" + key) || "null");
      if (stored != null) return stored;
      const raw = window.localStorage.getItem(legacy);
      if (!raw) return null;
      const value = JSON.parse(raw);
      if (canMigrate && !canMigrate(value)) return null;
      if (this.write(key, value)) window.localStorage.removeItem(legacy);
      return value;
    } catch {
      return null;
    }
  }

  write(key: string, value: unknown): boolean {
    try {
      if (this.app.loadLocalStorage && this.app.saveLocalStorage) {
        this.app.saveLocalStorage(key, value);
      } else {
        const scopedKey = this.app.vault.getName() + ":" + key;
        if (value === null) window.localStorage.removeItem(scopedKey);
        else window.localStorage.setItem(scopedKey, JSON.stringify(value));
      }
      return true;
    } catch {
      return false;
    }
  }
}
