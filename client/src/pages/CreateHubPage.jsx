import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getAll } from '../lib/storage';

const TYPES = [
  {
    key: 'battlemap',
    title: 'Battlemap',
    icon: '⚔️',
    href: '/create/battlemap',
    desc: 'Design dungeon encounters tile by tile. Place walls, doors, traps, and features for your players to discover.',
  },
  {
    key: 'voxel3d',
    title: '3D Battlemap',
    icon: '🧱',
    href: '/create/voxel3d',
    desc: 'Build dungeons in three dimensions. Stack voxel blocks to sculpt multi-level rooms, towers, and caverns.',
  },
  {
    key: 'article',
    title: 'Article',
    icon: '📜',
    href: '/create/article',
    desc: 'Write lore, campaign notes, faction histories, and world-building entries for your setting.',
  },
  {
    key: 'hexmap',
    title: 'Hex Map',
    icon: '🗺️',
    href: '/create/hexmap',
    desc: 'Chart the wilds. Place biomes, settlements, dungeons, and points of interest across your world.',
  },
  {
    key: 'document',
    title: 'Document',
    icon: '📖',
    href: '/create/document',
    desc: 'Write campaign books, one-shots and lore like a Google Doc, with @-links to creatures, items, spells and dungeons that pop up as you read.',
  },
  {
    key: 'adventure',
    title: 'Adventure',
    icon: '🧭',
    href: '/create/adventure',
    desc: 'Bundle a hex map with its dungeons and lore, choose where the party starts, and publish it with a shareable link.',
  },
  {
    key: 'encounter_table',
    title: 'Encounter Table',
    icon: '🎲',
    href: '/create/encounter',
    desc: 'Roll tables for random encounters. Paint them onto regions of your hex map or assign them to terrain types.',
  },
  {
    key: 'fragment',
    title: 'Map Fragment',
    icon: '🗺',
    href: '/create/fragment',
    desc: 'A scrap of map the party can find: it reveals hexes and dungeon rooms, uncovers hidden dungeons, and adds quest markers.',
  },
  {
    key: 'settlement',
    title: 'Settlement',
    icon: '🏘️',
    href: '/create/settlement',
    desc: 'Design villages, towns, and cities tile by tile. Place roads, buildings, and landmarks.',
  },
  {
    key: 'faction',
    title: 'Faction',
    icon: '🛡️',
    href: '/create/faction',
    desc: 'Define a faction’s name, color, and encounters, then paint its zone of influence onto your hex map.',
  },
  {
    key: 'creature',
    title: 'Creature',
    icon: '🐉',
    href: '/create/creature',
    desc: 'Build monsters and NPCs with full stat blocks — any system, with 5.5e built in. Drop them onto battlemap squares.',
  },
  {
    key: 'item',
    title: 'Item',
    icon: '💎',
    href: '/create/item',
    desc: 'Create magic items, loot, and gear with rarity, attunement, and properties. Place them in your dungeons.',
  },
  {
    key: 'spell',
    title: 'Spell',
    icon: '✨',
    href: '/create/spell',
    desc: 'Write custom spells with level, school, components, and scaling — any system, with 5.5e built in.',
  },
];

const cardStyle = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  textAlign: 'center',
  background: '#0d0d18',
  border: '1px solid #2a2a3a',
  borderRadius: 10,
  padding: '36px 28px',
  cursor: 'pointer',
  transition: 'border-color 0.15s, background 0.15s',
  textDecoration: 'none',
  gap: 10,
};

export default function CreateHubPage() {
  const [counts, setCounts] = useState({});

  useEffect(() => {
    let cancelled = false;
    getAll().then(items => {
      if (cancelled) return;
      const byType = {};
      for (const item of items) byType[item.type] = (byType[item.type] || 0) + 1;
      setCounts(byType);
    });
    return () => { cancelled = true; };
  }, []);

  return (
    <div style={{ background: '#111', minHeight: '100vh', fontFamily: 'Georgia, serif', paddingTop: 80 }}>
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '40px 24px' }}>
        <h1 style={{ color: '#c9a84c', fontSize: '1.3rem', letterSpacing: '0.2em', textTransform: 'uppercase', marginBottom: 6 }}>
          Create
        </h1>
        <p style={{ color: '#3a3830', fontSize: '0.8rem', letterSpacing: '0.1em', marginBottom: 40 }}>
          What would you like to build?
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 16 }}>
          {TYPES.map(t => {
            const count = counts[t.key] || 0;
            return (
              <Link key={t.key} to={t.href} style={cardStyle}
                onMouseEnter={e => { e.currentTarget.style.borderColor = '#c9a84c'; e.currentTarget.style.background = '#181828'; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = '#2a2a3a'; e.currentTarget.style.background = '#0d0d18'; }}
              >
                <span style={{ fontSize: '2.4rem' }}>{t.icon}</span>
                <span style={{ color: '#c9a84c', fontWeight: 'bold', fontSize: '0.95rem', letterSpacing: '0.06em' }}>{t.title}</span>
                <span style={{ color: '#4a4540', fontSize: '0.74rem', lineHeight: 1.6, flex: 1 }}>{t.desc}</span>
                {count > 0 && (
                  <span style={{ color: '#5a5040', fontSize: '0.68rem', marginTop: 8 }}>
                    {count} saved
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}
