export interface BatchFailure<T> {
  item: T;
  error: string;
}

export interface BatchResult<T> {
  succeeded: T[];
  failures: Array<BatchFailure<T>>;
}

export async function runBatch<T>(items: T[], operation: (item: T) => Promise<void>): Promise<BatchResult<T>> {
  const succeeded: T[] = [];
  const failures: Array<BatchFailure<T>> = [];
  for (const item of items) {
    try {
      await operation(item);
      succeeded.push(item);
    } catch (error) {
      failures.push({ item, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { succeeded, failures };
}

export function batchResultMessage(action: string, result: BatchResult<unknown>): string {
  const succeeded = result.succeeded.length;
  const failed = result.failures.length;
  if (!failed) return `${action}完成：${succeeded} 题`;
  return `${action}部分完成：${succeeded} 题成功，${failed} 题未完成。未完成项已保留，可重试。`;
}
