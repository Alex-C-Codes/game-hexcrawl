import { ABILITIES, fmtMod, isBlank, getTemplate, SYSTEMS, DEFAULT_SYSTEM } from '../lib/systems';
import '../pages/entry.css';

// Stat-block style preview for creatures, items and spells. Used by the entry
// editors and wherever a library entry is shown (document pop-ups, embeds).

export function Lines({ rows }) {
  const shown = rows.filter(([, val]) => !isBlank(val));
  if (!shown.length) return null;
  return (
    <div className="pv-lines">
      {shown.map(([label, val]) => (
        <div key={label}><b>{label}</b> {val}</div>
      ))}
    </div>
  );
}

export function Preview({ kind, name, description, stats, sections, custom, tpl }) {
  const subtitle = tpl.subtitle(stats);
  const { top, bottom } = tpl.lines(stats, sections);
  const hasAbilities = tpl.fields.some(f => f.kind === 'abilities');
  const d = tpl.derive?.(stats, sections);
  const ab = stats.abilities || {};
  const customRows = custom.filter(c => !isBlank(c.label) || !isBlank(c.value)).map(c => [c.label || '—', c.value]);

  return (
    <div className={`pv-block pv-${kind}`}>
      <div className="pv-name">{name || 'Untitled'}</div>
      {subtitle && <div className="pv-sub">{subtitle}</div>}
      {description && <div className="pv-desc">{description}</div>}
      <div className="pv-rule" />
      <Lines rows={top} />

      {hasAbilities && (
        <table className="pv-abilities">
          <thead><tr><th /><th /><th>MOD</th><th>SAVE</th><th /><th /><th>MOD</th><th>SAVE</th></tr></thead>
          <tbody>
            {[0, 1, 2].map(row => (
              <tr key={row}>
                {[ABILITIES[row], ABILITIES[row + 3]].map(([k, label]) => [
                  <th key={k + 'l'}>{label}</th>,
                  <td key={k + 's'}>{ab[k] ?? 10}</td>,
                  <td key={k + 'm'}>{fmtMod(d.mods[k])}</td>,
                  <td key={k + 'v'} className={stats.saves?.[k] ? 'prof' : ''}>{fmtMod(d.saveVals[k])}</td>,
                ])}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Lines rows={[...bottom, ...customRows]} />

      {(tpl.body?.(stats) || []).map((p, i) => {
        if (p.quickRef !== undefined) {
          return isBlank(p.quickRef) ? null : <div key={i} className="pv-quickref">{p.quickRef}</div>;
        }
        if (isBlank(p.text)) return null;
        return (
          <div key={i} className="pv-body">
            {String(p.text).split(/\n+/).map((para, j) => (
              <p key={j}>
                {j === 0 && p.title && <b><i>{p.title}. </i></b>}
                {para}
              </p>
            ))}
          </div>
        );
      })}

      {tpl.sections.map(sec => {
        const rows = (sections[sec.key] || []).filter(r => !isBlank(r.name) || !isBlank(r.text));
        if (!rows.length) return null;
        return (
          <div key={sec.key} className="pv-section">
            <div className="pv-section-title">{sec.label}</div>
            {rows.map(r => (
              <p key={r.id}>
                {!isBlank(r.name) && <b><i>{r.name.replace(/\.$/, '')}.</i></b>} {r.text}
              </p>
            ))}
          </div>
        );
      })}
    </div>
  );
}


// Preview straight from a saved library item
export function EntryPreview({ item }) {
  if (!item) return null;
  const d = item.data || {};
  const system = SYSTEMS[d.system] ? d.system : DEFAULT_SYSTEM;
  const tpl = getTemplate(system, item.type);
  return <Preview kind={item.type} name={item.name} description={d.description || ''} stats={d.stats || {}}
    sections={d.sections || {}} custom={d.custom || []} tpl={tpl} />;
}
