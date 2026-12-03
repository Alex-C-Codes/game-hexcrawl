import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { lastGrapheme } from '../lib/locations';

// A button showing an emoji; click it for a grid to choose from, sorted for
// fantasy maps, plus a box to type or paste any other emoji.
const GROUPS = [
  ['Colours', '🔴 🟠 🟡 🟢 🔵 🟣 🟤 ⚫ ⚪ 🟥 🟧 🟨 🟩 🟦 🟪 🟫 ⬛ ⬜ 🔶 🔷 🔸 🔹 ❤️ 🧡 💛 💚 💙 💜 🤎 🖤 🤍'],
  ['Creatures', '🐉 🐲 🦖 🦕 🐍 🦂 🕷 🦇 🐺 🦊 🐻 🦁 🐗 🦅 🦉 🐦‍⬛ 🦈 🐙 🦑 🐊 🐸 🦄 🐴 🐂 🐐 🐀 🐛 🦋 🐝 🪲 🦴 💀 ☠️ 👻 👹 👺 🧌 👽 🤖 🧟 🧛 🧜 🧚 🧞 🧙 🧝 🧔 👑 🥷 🗡'],
  ['Places', '🏰 🏯 🏛 ⛪ 🕌 🛕 🗼 🏘 🏠 🛖 🏚 🏕 ⛺ 🏟 🏗 🏭 ⚓ 🛶 ⛵ 🚢 🗿 🪦 ⛩ 🕳 🌉 🛤 🚂 ⛏ 🗺 🧭 🚪 🪜 🏴 🏳️ 🚩 🎪'],
  ['Land and sky', '⛰ 🏔 🌋 🗻 🏜 🏝 🏞 🌲 🌳 🌴 🌵 🍄 🌾 🌿 🍂 🪨 💧 🌊 ❄️ 🔥 ☁️ ⛈ 🌩 🌪 🌫 🌈 ☀️ 🌙 ⭐ 🌟 ✨ ☄️ 🌑 🌕 🪐 🌌'],
  ['Treasure and magic', '💎 💍 👑 🪙 💰 🏺 ⚱️ 🗝 🔑 📜 📖 📕 🕯 🔮 🪄 🧪 ⚗️ 🧿 🪬 ☯️ ✡️ 🔯 ♾️ 🛡 ⚔️ 🏹 🪓 🔨 ⚒ 🗡 🧲 ⚙️ 🎭 🎲 🃏 🧩 🔔 🎺'],
  ['Marks', '❗ ❓ ❕ ❔ ‼️ ⚠️ 🚫 ⛔ ✅ ❌ ⭕ 🔺 🔻 💠 🔘 🎯 📍 📌 🔖 🏷 ⚑ ✳️ ❇️ 🆕 🔥 💥 💫 💤 ♠️ ♥️ ♦️ ♣️ ①  ②  ③  ④  ⑤'],
].map(([name, list]) => [name, list.split(/\s+/).filter(Boolean)]);

export default function EmojiPicker({ value, onChange, title = 'Choose an emoji', allowNone = false, className = '' }) {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState(0);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const boxRef = useRef(null);

  // Opens as a floating panel beside the button (so scrolling lists don't cut it off)
  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const w = 300, h = 290;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    const top = r.bottom + h + 8 < window.innerHeight ? r.bottom + 4 : Math.max(8, r.top - h - 4);
    setPos({ left, top });
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const away = e => { if (!boxRef.current?.contains(e.target) && !btnRef.current?.contains(e.target)) setOpen(false); };
    const esc = e => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc); };
  }, [open]);

  const pick = e => { onChange(e); setOpen(false); };
  return (
    <>
      <button type="button" ref={btnRef} className={`emoji-btn ${className}${open ? ' open' : ''}`} title={title} onClick={() => setOpen(o => !o)}>
        {value || <span className="emoji-btn-empty">＋</span>}
      </button>
      {open && pos && (
        <div ref={boxRef} className="emoji-pop" style={{ left: pos.left, top: pos.top }}>
          <div className="emoji-pop-tabs">
            {GROUPS.map(([name, list], i) => (
              <button key={name} type="button" className={i === group ? 'on' : ''} title={name} onClick={() => setGroup(i)}>{list[0]}</button>
            ))}
          </div>
          <div className="emoji-pop-name">{GROUPS[group][0]}</div>
          <div className="emoji-pop-grid">
            {GROUPS[group][1].map((e, i) => (
              <button key={e + i} type="button" className={e === value ? 'on' : ''} onClick={() => pick(e)}>{e}</button>
            ))}
          </div>
          <div className="emoji-pop-foot">
            <input placeholder="Or type / paste any emoji" onChange={ev => { const g = lastGrapheme(ev.target.value.trim()); if (g) pick(g); }} />
            {allowNone && value && <button type="button" className="adv-btn small" onClick={() => pick('')}>None</button>}
          </div>
        </div>
      )}
    </>
  );
}
