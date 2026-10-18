export interface SqlResult<T> {
  rows: T[];
  rowCount?: number | null;
  affectedRows?: number;
}

export interface SqlClient {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<SqlResult<T>>;
}

export function affectedRows(result: SqlResult<unknown>): number {
  return result.rowCount ?? result.affectedRows ?? 0;
}

