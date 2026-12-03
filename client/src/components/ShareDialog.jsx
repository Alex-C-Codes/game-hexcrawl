import { useEffect, useState } from 'react';
import { getShares, setShare, removeShare, myEmail, getById, setPublic } from '../lib/storage';

const ROLE_LABELS = { view: 'Can view', edit: 'Can edit' };

// Share an item with people by email (owner only).
export default function ShareDialog({ itemId, itemName, kindLabel = 'document', onClose }) {
  const [shares, setShares] = useState(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('edit');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isPublic, setIsPublic] = useState(null);    // null while loading
  const [pubCopied, setPubCopied] = useState(false);
  const publicUrl = `${window.location.origin}/d/${itemId}`;

  const load = () => getShares(itemId).then(setShares).catch(e => {
    setShares([]);
    setError(/item_shares|relation|schema cache/i.test(e.message || '')
      ? 'Sharing isn’t set up in the database yet. Run the “sharing” migration in db/supabase/schema.sql first.'
      : e.message);
  });
  useEffect(() => { load(); }, [itemId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { getById(itemId).then(it => setIsPublic(!!it?.isPublic)).catch(() => setIsPublic(false)); }, [itemId]);

  const togglePublic = async on => {
    setIsPublic(on); setError('');
    try { await setPublic(itemId, on); }
    catch (err) {
      setIsPublic(!on);
      setError(/is_public|column|schema cache/i.test(err.message || '')
        ? 'Public links aren’t set up in the database yet. Run the “public links” migration in db/supabase/schema.sql first.'
        : err.message);
    }
  };
  const copyPublic = () => {
    navigator.clipboard?.writeText(publicUrl).then(() => { setPubCopied(true); setTimeout(() => setPubCopied(false), 1800); });
  };

  const add = async e => {
    e.preventDefault();
    const addr = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) { setError('That doesn’t look like an email address.'); return; }
    if (addr === await myEmail()) { setError('That’s you — you already own this.'); return; }
    setBusy(true); setError('');
    try { await setShare(itemId, addr, role); setEmail(''); await load(); }
    catch (err) { setError(err.message); }
    setBusy(false);
  };
  const change = async (addr, r) => { try { await setShare(itemId, addr, r); load(); } catch (err) { setError(err.message); } };
  const drop = async addr => { try { await removeShare(itemId, addr); load(); } catch (err) { setError(err.message); } };
  const copyLink = () => {
    navigator.clipboard?.writeText(`${window.location.origin}/create/document?id=${itemId}`).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); });
  };

  return (
    <div className="doc-modal" onClick={onClose}>
      <div className="doc-modal-box share-box" onClick={e => e.stopPropagation()}>
        <h2>Share “{itemName}”</h2>
        <p className="adv-muted share-hint">
          People open it by logging in with the email you add here. If they haven’t signed up yet, it’s waiting for them when they do.
          Maps and items this {kindLabel} links to become viewable for them too, so links and map pictures work.
        </p>
        <form className="share-add" onSubmit={add}>
          <input type="email" placeholder="name@example.com" value={email} onChange={e => setEmail(e.target.value)} autoFocus />
          <select value={role} onChange={e => setRole(e.target.value)}>
            <option value="edit">Can edit</option>
            <option value="view">Can view</option>
          </select>
          <button className="adv-btn small primary" disabled={busy || !email.trim()}>Share</button>
        </form>
        {error && <div className="share-error">{error}</div>}
        <div className="share-list">
          {shares === null && <div className="adv-muted">Loading…</div>}
          {shares?.length === 0 && !error && <div className="adv-muted">Only you can open this right now.</div>}
          {shares?.map(s => (
            <div key={s.email} className="share-row">
              <span className="share-email">{s.email}</span>
              <select value={s.role} onChange={e => change(s.email, e.target.value)}>
                {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <button className="adv-btn small" onClick={() => drop(s.email)} title="Stop sharing with this person">Remove</button>
            </div>
          ))}
        </div>
        <div className="share-public">
          <label className="share-public-toggle">
            <input type="checkbox" checked={!!isPublic} disabled={isPublic === null} onChange={e => togglePublic(e.target.checked)} />
            <span><b>Anyone with the link can read it</b> — no login needed</span>
          </label>
          {isPublic && (
            <div className="share-public-link">
              <input readOnly value={publicUrl} onFocus={e => e.target.select()} />
              <button className="adv-btn small" onClick={copyPublic}>{pubCopied ? 'Copied' : 'Copy'}</button>
              <a className="adv-btn small" href={publicUrl} target="_blank" rel="noopener noreferrer">Open</a>
            </div>
          )}
          {isPublic && <div className="adv-muted share-public-note">Readers see the document and the maps and items it links to (read only), always as last saved. Turn this off to stop the link working.</div>}
        </div>
        <div className="share-foot">
          <button className="adv-btn small" onClick={copyLink}>{copied ? 'Link copied' : 'Copy link'}</button>
          <span className="adv-muted">This link opens for the people listed here{isPublic ? ' (use the public link for everyone else)' : ''}.</span>
          <span style={{ flex: 1 }} />
          <button className="adv-btn small primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
