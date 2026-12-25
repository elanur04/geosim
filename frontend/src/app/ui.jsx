// Tasarım setindeki tekrar eden arayüz parçaları.
import React from 'react';

export const Button = ({ primary, block, small, danger, className = '', ...props }) => (
  <button type="button" className={`gs-button${primary ? ' primary' : ''}${block ? ' block' : ''}${small ? ' sm' : ''}${danger ? ' danger' : ''} ${className}`} {...props} />
);

export const Pill = ({ tone, children }) => <span className={`gs-pill${tone ? ` ${tone}` : ''}`}>{children}</span>;

export function Panel({ title, action, children, className = '', style }) {
  return (
    <section className={`gs-panel ${className}`} style={style}>
      {(title || action) && <div className="gs-panelhead"><h3>{title}</h3>{action}</div>}
      {children}
    </section>
  );
}

// icon: lucide bileşeni; metric: kartın vurgu rengi (blue | teal | violet | amber)
export const Stat = ({ label, value, hint, tone, icon: Icon, metric }) => (
  <div className="gs-stat" data-metric={metric}>
    <span>{Icon && <Icon size={17} aria-hidden="true" />}{label}</span>
    <strong className={tone ? `gs-${tone}` : ''}>{value}</strong>
    <small>{hint}</small>
  </div>
);

export const Stats = ({ children, compact, className = '' }) => (
  <div className={`gs-stats${compact ? ' compact' : ''}${className ? ` ${className}` : ''}`}>{children}</div>
);

export const Detail = ({ label, children, tone }) => (
  <div className="gs-detail"><span>{label}</span><b className={tone ? `gs-${tone}` : ''}>{children}</b></div>
);

export const Note = ({ tone, children }) => <div className={`gs-note${tone ? ` ${tone}` : ''}`}>{children}</div>;

const CHECK_MARK = { ok: '✓', warn: '!', fail: '×', wait: '○' };
const CHECK_TONE = { ok: 'gs-green', warn: 'gs-amber', fail: 'gs-red', wait: 'gs-muted' };
export const Check = ({ state = 'ok', title, children }) => (
  <div className="gs-check">
    <span className={CHECK_TONE[state]}>{CHECK_MARK[state]}</span>
    <div><b>{title}</b>{children && <small>{children}</small>}</div>
  </div>
);

export const Field = ({ label, children }) => <label className="gs-field"><span>{label}</span>{children}</label>;

export const Select = ({ value, onChange, options, ...rest }) => (
  <select className="gs-input" value={value} onChange={e => onChange(e.target.value)} {...rest}>
    {options.map(o => (typeof o === 'object'
      ? <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>
      : <option key={o} value={o}>{o}</option>))}
  </select>
);

export function Segment({ value, onChange, options }) {
  return (
    <div className="gs-segment" role="tablist">
      {options.map(o => (
        <button key={o.value} type="button" role="tab" aria-selected={value === o.value} disabled={o.disabled}
          className={value === o.value ? 'chosen' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Steps({ items, current }) {
  return (
    <div className="gs-steps">
      {items.map((label, i) => (
        <React.Fragment key={label}>
          {i > 0 && <i>→</i>}
          {i < current ? <b>{i + 1} · {label}</b> : i === current ? <b className="current">{i + 1} · {label}</b> : <span>{i + 1} · {label}</span>}
        </React.Fragment>
      ))}
    </div>
  );
}

export const Legend = ({ items }) => (
  <div className="gs-legend">
    {items.map(([label, color]) => <span key={label}><i style={{ background: color }} />{label}</span>)}
  </div>
);

export const Progress = ({ value }) => (
  <div className="gs-progress"><span style={{ width: `${Math.max(0, Math.min(1, value || 0)) * 100}%` }} /></div>
);

export const Empty = ({ children, action }) => <div className="gs-empty">{children}{action && <div>{action}</div>}</div>;

export function Dialog({ eyebrow, title, subtitle, onClose, children, footer, narrow }) {
  // Dinleyici bir kez bağlanır, güncel onClose'u ref'ten okur: her çizimde sökülüp takılınca (simülasyon oynarken saniyede
  // onlarca kez) Esc olayı kaçıyordu. Yakalama aşamasında durdurulur; Esc arkadaki ekranın kısayollarını tetiklemez.
  const closeRef = React.useRef(onClose), boxRef = React.useRef(null);
  React.useEffect(() => { closeRef.current = onClose; });
  React.useEffect(() => {
    const before = document.activeElement;
    if (!boxRef.current?.contains(before)) boxRef.current?.focus();
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeRef.current(); } };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); before?.focus?.(); };
  }, []);
  return (
    <div className="gs-dialog-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={boxRef} tabIndex={-1} className={`gs-dialog${narrow ? ' narrow' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="gs-dialoghead">
          <div><div className="gs-eyebrow">{eyebrow}</div><h2>{title}</h2></div>
          <button type="button" aria-label="Kapat" onClick={onClose}>×</button>
        </div>
        {subtitle && <p>{subtitle}</p>}
        {children}
        {footer && <div className="gs-dialogfooter">{footer}</div>}
      </div>
    </div>
  );
}

export function downloadFile(name, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
