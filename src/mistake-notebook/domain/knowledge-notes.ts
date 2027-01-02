import type { Knowledge, KnowledgeNote, KnowledgeTopic, NotebookState } from "../types";
import { t } from "../i18n";

export const KNOWLEDGE_NOTE_SCHEMA = "knowledge-note/1";

export interface KnowledgeNoteMeta {
  note_id: string | null;
  topic_id: string | null;
  topic_path: string | null;
}

export interface ScannedKnowledgeNote extends KnowledgeNoteMeta {
  file_path: string;
  content?: string;
}

export interface LinkedKnowledgeNote {
  note_id: string;
  topic_id: string;
  topic_path: string;
  preferred_path: string;
  last_seen_path: string;
  external: boolean;
}

export interface KnowledgeNoteIssue {
  kind: "duplicate_note_id" | "duplicate_topic_link" | "ownership_mismatch" | "unknown_topic";
  message: string;
  note_paths: string[];
  note_ids: string[];
  topic_ids: string[];
}

export interface KnowledgeNoteReconciliation {
  knowledge: Knowledge;
  linked: LinkedKnowledgeNote[];
  missing: KnowledgeTopic[];
  unclaimed: ScannedKnowledgeNote[];
  orphans: ScannedKnowledgeNote[];
  conflicts: KnowledgeNoteIssue[];
  drift: Array<ScannedKnowledgeNote & { expected_topic_path: string }>;
}

/** 只解析本插件需要的三个稳定字段；不把 YAML 解析失败扩大成整个库读取失败。 */
export function parseKnowledgeNoteMeta(markdown: string): KnowledgeNoteMeta {
  const text = String(markdown || "").replace(/^\uFEFF/, "");
  const block = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] ?? "";
  const read = (key: string): string | null => {
    const line = block.split(/\r?\n/).find(candidate => candidate.startsWith(`${key}:`));
    if (!line) return null;
    return line.slice(key.length + 1).trim().replace(/^["']|["']$/g, "") || null;
  };
  return { note_id: read("note_id"), topic_id: read("topic_id"), topic_path: read("topic_path") };
}

/** 只新增或替换插件元数据，不重排用户 frontmatter 的其他字段，不改正文。 */
export function withKnowledgeNoteMeta(markdown: string, meta: KnowledgeNoteMeta): string {
  const raw = String(markdown || "");
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const withoutBom = bom ? raw.slice(1) : raw;
  const block = withoutBom.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const values: Array<[string, string]> = [
    ["mn_schema", KNOWLEDGE_NOTE_SCHEMA],
    ["note_id", meta.note_id || ""],
    ["topic_id", meta.topic_id || ""],
    ["topic_path", meta.topic_path || ""],
  ];
  if (!block) {
    const lines = values.map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
    return `${bom}---\n${lines.join("\n")}\n---\n${withoutBom}`;
  }
  const keys = new Set(values.map(([key]) => key));
  const existing = block[1].split(/\r?\n/).filter(line => !keys.has(line.slice(0, line.indexOf(":")).trim()));
  const next = [...existing, ...values.map(([key, value]) => `${key}: ${JSON.stringify(value)}`)].filter(line => line.trim());
  return `${bom}---\n${next.join("\n")}\n---\n${withoutBom.slice(block[0].length)}`;
}

/**
 * 稳定 ID 对账：frontmatter 是关联证据，数据库登记表是可修复缓存。
 * 函数只产出下一份登记表和诊断，不碰文件系统。
 */
export function reconcileKnowledgeNotes(
  state: NotebookState,
  scanned: ScannedKnowledgeNote[],
  now: string,
): KnowledgeNoteReconciliation {
  const knowledge = state.knowledge;
  const topics = (knowledge.topics ?? []).filter(topic => topic.status === "active");
  const topicById = new Map(topics.map(topic => [topic.id, topic]));
  const existingNotes = knowledge.notes ?? [];
  const existingById = new Map(existingNotes.map(note => [note.id, note]));
  const conflicts: KnowledgeNoteIssue[] = [];
  const nextById = new Map<string, KnowledgeNote>();
  const linkedByTopic = new Map<string, KnowledgeNote>();
  const duplicateNoteIds = new Set<string>();
  const occupiedTopics = new Set<string>();

  const idCounts = new Map<string, ScannedKnowledgeNote[]>();
  for (const note of scanned) {
    if (!note.note_id) continue;
    idCounts.set(note.note_id, [...idCounts.get(note.note_id) ?? [], note]);
  }
  for (const [noteId, notes] of idCounts) {
    if (notes.length < 2) continue;
    duplicateNoteIds.add(noteId);
    const paths = notes.map(note => note.file_path).join(t("、"));
    const registeredTopicIds = [...new Set(notes
      .map(note => existingNotes.find(item => item.id === noteId)?.topic_id)
      .filter((id): id is string => Boolean(id)))];
    const topicDetail = registeredTopicIds.length ? t("；登记的知识点 ID：{ids}", { ids: registeredTopicIds.join(t("、")) }) : "";
    conflicts.push({
      kind: "duplicate_note_id",
      message: t("笔记 ID {noteId} 被多个文件使用：{paths}{topicDetail}。请核对内容后保留其中一篇，并移除其余文件的 note_id，或联系开发者处理；插件不会自动打开、新建或认领这些笔记。", { noteId, paths, topicDetail }),
      note_paths: notes.map(note => note.file_path),
      note_ids: [noteId],
      topic_ids: [...new Set(notes.map(note => note.topic_id).filter(Boolean))],
    });
  }

  for (const note of existingNotes) {
    if (duplicateNoteIds.has(note.id)) {
      nextById.set(note.id, note);
      // 重复 note_id 不建立链接，但主题仍视为已占用
      if (note.topic_id) occupiedTopics.add(note.topic_id);
      continue;
    }
    const scannedNote = scanned.find(candidate => candidate.note_id === note.id);
    if (!scannedNote) {
      nextById.set(note.id, note);
      continue;
    }
    if (scannedNote.topic_id !== note.topic_id) {
      conflicts.push({
        kind: "ownership_mismatch",
        message: t("笔记 {path} 的 topic_id 与登记表不一致", { path: scannedNote.file_path }),
        note_paths: [scannedNote.file_path],
        note_ids: [note.id],
        topic_ids: [...new Set([note.topic_id, scannedNote.topic_id].filter(Boolean))],
      });
      nextById.set(note.id, note);
      continue;
    }
    const pathChanged = scannedNote.file_path !== note.last_seen_path;
    const next: KnowledgeNote = {
      ...note,
      last_seen_path: scannedNote.file_path,
      last_seen_at: pathChanged ? now : note.last_seen_at,
    };
    nextById.set(next.id, next);
    if (linkedByTopic.has(next.topic_id)) {
      const previous = linkedByTopic.get(next.topic_id)!;
      conflicts.push({
        kind: "duplicate_topic_link",
        message: t("知识点有多个实体笔记"),
        note_paths: [previous.last_seen_path ?? previous.preferred_path, scannedNote.file_path],
        note_ids: [previous.id, next.id],
        topic_ids: [next.topic_id],
      });
    } else {
      linkedByTopic.set(next.topic_id, next);
    }
  }

  const unclaimed: ScannedKnowledgeNote[] = [];
  const orphans: ScannedKnowledgeNote[] = [];
  const drift: Array<ScannedKnowledgeNote & { expected_topic_path: string }> = [];
  for (const note of scanned) {
    if (note.note_id && duplicateNoteIds.has(note.note_id)) continue;
    const dupTopic = note.topic_id ? topicById.get(note.topic_id) : undefined;
    if (dupTopic && occupiedTopics.has(dupTopic.id) && !linkedByTopic.has(dupTopic.id)) {
      unclaimed.push(note);
      continue;
    }
    const registered = note.note_id ? nextById.get(note.note_id) : undefined;
    if (!registered) {
      const topic = note.topic_id ? topicById.get(note.topic_id) : undefined;
      if (!note.note_id || !note.topic_id) {
        unclaimed.push(note);
        continue;
      }
      if (!topic) {
        orphans.push(note);
        continue;
      }
      if (linkedByTopic.has(topic.id)) {
        conflicts.push({
          kind: "duplicate_topic_link",
          message: t("知识点 {path} 发现第二个实体笔记", { path: topic.path }),
          note_paths: [linkedByTopic.get(topic.id)!.last_seen_path ?? linkedByTopic.get(topic.id)!.preferred_path, note.file_path],
          note_ids: [linkedByTopic.get(topic.id)!.id, note.note_id],
          topic_ids: [topic.id],
        });
        continue;
      }
      const linked: KnowledgeNote = {
        id: note.note_id,
        topic_id: topic.id,
        preferred_path: topicNotePreferredPath(topic.path),
        last_seen_path: note.file_path,
        last_seen_at: now,
        created_at: now,
      };
      nextById.set(linked.id, linked);
      linkedByTopic.set(topic.id, linked);
      continue;
    }
    const topic = topicById.get(registered.topic_id);
    if (topic && note.topic_path && note.topic_path !== topic.path) {
      drift.push({ ...note, expected_topic_path: topic.path });
    }
  }

  const linked: LinkedKnowledgeNote[] = [];
  const missing: KnowledgeTopic[] = [];
  for (const topic of topics) {
    const note = linkedByTopic.get(topic.id);
    if (!note) {
      missing.push(topic);
      continue;
    }
    const actualPath = note.last_seen_path ?? note.preferred_path;
    linked.push({
      note_id: note.id,
      topic_id: topic.id,
      topic_path: topic.path,
      preferred_path: note.preferred_path,
      last_seen_path: actualPath,
      external: actualPath !== note.preferred_path,
    });
  }
  for (const note of existingNotes) {
    const topic = topicById.get(note.topic_id);
    if (topic || linked.some(item => item.note_id === note.id)) continue;
    conflicts.push({
      kind: "unknown_topic",
      message: t("登记表指向不存在的知识点"),
      note_paths: [note.last_seen_path ?? note.preferred_path],
      note_ids: [note.id],
      topic_ids: [note.topic_id],
    });
  }

  return {
    knowledge: { ...knowledge, notes: [...nextById.values()] },
    linked,
    missing,
    unclaimed,
    orphans,
    conflicts,
    drift,
  };
}

export function topicNotePreferredPath(path: string): string {
  const parts = path.split("/").map(part => part.trim()).filter(Boolean);
  return ["知识点", ...(parts.length ? parts : ["未分类"])].join("/") + ".md";
}
