/**
 * App.jsx — GeoSim ana uygulama
 * Tasarım seti: design/geosim-dashboard-set (16 ekran) + kayıtlı deneyler (17). Paylaşılan durum WorkspaceContext'te tutulur.
 */
import React from 'react';
import './styles/tokens.css';
import './styles/geosim.css';
import './styles/theme.css';
import { WorkspaceProvider, useWorkspace } from './app/WorkspaceContext';
import AppShell from './app/AppShell';
import { SIM_SCREENS } from './app/screens';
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
import Screen17Experiments from './screens/Screen17Experiments';

const SCREENS = {
  1: Screen01Workspaces, 2: Screen02AreaSelection, 3: Screen03HybridAnalysis, 4: Screen04Editor,
  5: Screen05Transfer, 6: Screen06ScenarioStudio, 7: Screen07TrafficSim, 8: Screen08Comparison,
  9: Screen09Experiments, 10: Screen10Reference, 11: Screen11Model, 12: Screen12Accuracy,
  13: Screen13Geometry, 14: Screen14Archive, 15: Screen15Performance, 16: Screen16Report,
  17: Screen17Experiments,
};

// Bir ekranda beklenmeyen hata olursa yalnız o ekran yerine kısa bir uyarı gösterilir; menü, harita verisi ve
// diğer ekranlar çalışmaya devam eder (aksi halde React bütün uygulamayı boş sayfaya çevirir).
class ScreenBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('Ekran hatası:', error, info?.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="gs-note warning" role="alert" style={{ maxWidth: 640 }}>
        <b>Bu ekran şu an açılamadı.</b>
        <p style={{ margin: '6px 0 10px' }}>Verileriniz korunuyor. Başka bir ekrana geçebilir ya da bu ekranı yeniden deneyebilirsiniz.</p>
        <button type="button" className="gs-button" onClick={() => this.setState({ error: null })}>Yeniden dene</button>{' '}
        <button type="button" className="gs-button" onClick={this.props.onHome}>Çalışma alanlarına dön</button>
      </div>
    );
  }
}

function CurrentScreen() {
  const { screen, setScreen, regionEpoch } = useWorkspace();
  const Screen = SCREENS[screen] ?? Screen01Workspaces;
  return <AppShell><ScreenBoundary key={SIM_SCREENS.includes(screen) ? `${screen}-${regionEpoch}` : screen} onHome={() => setScreen(1)}><Screen /></ScreenBoundary></AppShell>;
}

export default function App() {
  return (
    <WorkspaceProvider>
      <CurrentScreen />
    </WorkspaceProvider>
  );
}
