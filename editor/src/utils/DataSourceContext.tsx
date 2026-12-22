import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { DataSource } from './dataSource.ts';
import { queuedDataSource } from './saveQueue.ts';

const DataSourceContext = createContext<DataSource | null>(null);

export function DataSourceProvider({ ds, children }: { ds: DataSource; children: ReactNode }) {
  const tracked = useMemo(() => queuedDataSource(ds), [ds]);
  return <DataSourceContext.Provider value={tracked}>{children}</DataSourceContext.Provider>;
}

export function useDataSource(): DataSource {
  const ds = useContext(DataSourceContext);
  if (!ds) throw new Error('useDataSource must be used within DataSourceProvider');
  return ds;
}
