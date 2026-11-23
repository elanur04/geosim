import React, { createContext, useContext } from 'react';
import useGeoWorkspace from './useGeoWorkspace';

const WorkspaceContext = createContext(null);

export function WorkspaceProvider({ children }) {
  const value = useGeoWorkspace();
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace yalnızca WorkspaceProvider içinde kullanılabilir.');
  return ctx;
}
