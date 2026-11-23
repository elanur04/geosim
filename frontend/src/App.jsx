/**
 * App.jsx — GeoSim ana uygulama
 * Tasarım seti: design/geosim-dashboard-set (16 ekran). Paylaşılan durum WorkspaceContext'te tutulur.
 */
import React from 'react';
import './styles/geosim.css';
import { WorkspaceProvider, useWorkspace } from './app/WorkspaceContext';
import AppShell from './app/AppShell';
import Screen01Workspaces from './screens/Screen01Workspaces';
import Screen02AreaSelection from './screens/Screen02AreaSelection';
import Screen03HybridAnalysis from './screens/Screen03HybridAnalysis';
import Screen04Editor from './screens/Screen04Editor';
import Screen05Transfer from './screens/Screen05Transfer';
import Screen06ScenarioStudio from './screens/Screen06ScenarioStudio';
import Screen07TrafficSim from './screens/Screen07TrafficSim';
import Screen08Comparison from './screens/Screen08Comparison';
import Screen09Experiments from './screens/Screen09Experiments';
import Screen10Reference from './screens/Screen10Reference';
import Screen11Model from './screens/Screen11Model';
import Screen12Accuracy from './screens/Screen12Accuracy';
import Screen13Geometry from './screens/Screen13Geometry';
import Screen14Archive from './screens/Screen14Archive';
import Screen15Performance from './screens/Screen15Performance';
import Screen16Report from './screens/Screen16Report';

const SCREENS = {
  1: Screen01Workspaces, 2: Screen02AreaSelection, 3: Screen03HybridAnalysis, 4: Screen04Editor,
  5: Screen05Transfer, 6: Screen06ScenarioStudio, 7: Screen07TrafficSim, 8: Screen08Comparison,
  9: Screen09Experiments, 10: Screen10Reference, 11: Screen11Model, 12: Screen12Accuracy,
  13: Screen13Geometry, 14: Screen14Archive, 15: Screen15Performance, 16: Screen16Report,
};

function CurrentScreen() {
  const { screen } = useWorkspace();
  const Screen = SCREENS[screen] ?? Screen01Workspaces;
  return <AppShell><Screen /></AppShell>;
}

export default function App() {
  return (
    <WorkspaceProvider>
      <CurrentScreen />
    </WorkspaceProvider>
  );
}
