// "Harita ve yol düzenleme" ekranının iki sekmesi. Yol çizimi yalnız ilk sekmededir; ikincisi mevcut haritayı düzeltir.
import React from 'react';
import { useWorkspace } from './WorkspaceContext';

const TABS = [
  { id: 6, title: 'Yol kapat / yol ekle', hint: 'Değişikliği yapın, trafiğe etkisini ölçün' },
  { id: 4, title: 'Haritayı düzelt', hint: 'Bina ekleyin; bina ve yolları taşıyın, silin, bilgisini düzeltin' },
];

export default function EditTabs() {
  const ws = useWorkspace();
  const open = id => {
    if (id === ws.screen) return;
    if (ws.editor.mode !== 'select') ws.editor.cancelDrawing(); // yarım kalan çizim öteki sekmeye taşınmasın
    ws.setScreen(id);
  };
  return (
    <div className="gs-edittabs" role="tablist" aria-label="Düzenleme türü">
      {TABS.map(t => (
        <button key={t.id} type="button" role="tab" aria-selected={ws.screen === t.id} className={ws.screen === t.id ? 'active' : ''} onClick={() => open(t.id)}>
          <b>{t.title}</b><small>{t.hint}</small>
        </button>
      ))}
    </div>
  );
}
