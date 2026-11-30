import { useState } from 'react';
import { adjustRations, totalEaten } from '../lib/session';

// Ration tally for a session. Used in the DM panel (full) and in player view
// (compact, floating over the map). `day` is the current day index (0 = Day 1).
export default function RationsWidget({ rations, day, onChange, compact }) {
  const [open, setOpen] = useState(!compact);
  const today = rations.byDay[day] || 0;
  const low = rations.stock != null && rations.stock < rations.perDay;
  const days = Object.keys(rations.byDay).map(Number).filter(d => rations.byDay[d] > 0).sort((a, b) => b - a).slice(0, 7);

  const reset = () => {
    if (confirm('Reset the ration tally? Rations already eaten will be cleared. Food in packs is not changed.')) onChange({ ...rations, byDay: {} });
  };

  const summary = (
    <span>
      <b style={{ color: '#c9a84c', fontWeight: 'normal' }}>Rations</b> · today {today}/{rations.perDay}
      {rations.stock != null && <span className={low ? 'adv-error' : ''}> · {rations.stock} left</span>}
    </span>
  );

  if (compact && !open) {
    return <button className="rations-pill" onClick={() => setOpen(true)} title="Ration tally">{summary}</button>;
  }

  return (
    <div className={compact ? 'rations-float' : ''}>
      {compact && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          {summary}<span style={{ flex: 1 }} />
          <button className="adv-btn small" onClick={() => setOpen(false)}>Hide</button>
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: '0.8rem' }}>
        <span>Day {day + 1}: <b style={{ color: '#e0d8c8', fontWeight: 'normal' }}>{today}</b> eaten</span>
        <button className="adv-btn small" disabled={!today} onClick={() => onChange(adjustRations(rations, day, -1))}>−</button>
        <button className="adv-btn small" onClick={() => onChange(adjustRations(rations, day, 1))}>+</button>
        <button className="adv-btn small" disabled={today >= rations.perDay}
          onClick={() => onChange(adjustRations(rations, day, rations.perDay - today))}>Eat today’s meals</button>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: '0.78rem', marginTop: 8 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Per day
          <input type="number" min={0} max={99} value={rations.perDay} style={{ width: 52, marginTop: 0, padding: '3px 6px' }}
            onChange={e => onChange({ ...rations, perDay: Math.max(0, Number(e.target.value) || 0) })} />
        </label>
        {rations.stock == null ? (
          <button className="adv-btn small" onClick={() => onChange({ ...rations, stock: rations.perDay * 5 })}>Track food in packs</button>
        ) : (
          <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>In packs
            <input type="number" min={0} max={9999} value={rations.stock} style={{ width: 64, marginTop: 0, padding: '3px 6px' }}
              onChange={e => onChange({ ...rations, stock: Math.max(0, Number(e.target.value) || 0) })} />
            <button className="adv-btn small" title="Stop tracking food in packs" onClick={() => onChange({ ...rations, stock: null })}>×</button>
          </label>
        )}
      </div>
      {low && <div className="adv-error" style={{ marginTop: 6 }}>{rations.stock === 0 ? 'Out of food!' : 'Not enough food for another full day.'}</div>}
      <label className="adv-radio" style={{ padding: '6px 0 0' }}>
        <input type="checkbox" checked={rations.auto} onChange={e => onChange({ ...rations, auto: e.target.checked })} />
        <span className="adv-muted">Eat automatically at midnight (tops each day up to {rations.perDay})</span>
      </label>
      {!!days.length && (
        <div className="adv-muted" style={{ marginTop: 6 }}>
          {days.map(d => `Day ${d + 1}: ${rations.byDay[d]}`).join(' · ')}{Object.keys(rations.byDay).length > 7 ? ' …' : ''} · total {totalEaten(rations)}
        </div>
      )}
      <button className="adv-btn small" style={{ marginTop: 8 }} onClick={reset}>Reset tally</button>
    </div>
  );
}
