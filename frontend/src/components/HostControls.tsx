import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

interface RoomState {
  owner: string;
  participants: {
    [username: string]: {
      canEdit: boolean;
      canMic: boolean;
      canCam: boolean;
    };
  };
}

interface HostControlsProps {
  roomState: RoomState | null;
  currentUser: string;
  onUpdatePermission: (targetUsername: string, permissions: any) => void;
}

export default function HostControls({ roomState, currentUser, onUpdatePermission }: HostControlsProps) {
  const [collapsed, setCollapsed] = useState(true);
  if (!roomState || roomState.owner !== currentUser) return null;

  const participants = Object.keys(roomState.participants);

  return (
    <div style={{ margin: '0 0.5rem 0.5rem', padding: collapsed ? '0.35rem 0.75rem' : '0.75rem 1rem', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', color: '#0f172a', flexShrink: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0, fontSize: '0.95rem', color: '#1d4ed8' }}>Host Controls</h3>
        <button
          onClick={() => setCollapsed(value => !value)}
          title={collapsed ? 'Expand host controls' : 'Minimize host controls'}
          aria-label={collapsed ? 'Expand host controls' : 'Minimize host controls'}
          style={{ display: 'grid', placeItems: 'center', padding: '0.3rem', color: '#475569', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer' }}
        >
          {collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>
      </div>
      {!collapsed && (participants.length === 0 ? (
        <div style={{ marginTop: '0.45rem', color: '#64748b', fontSize: '0.85rem' }}>Waiting for participants to join…</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem' }}>
          {participants.map(username => {
            const permissions = roomState.participants[username];
            return (
              <div key={username} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', background: '#fff', border: '1px solid #e2e8f0', padding: '0.6rem 0.75rem', borderRadius: '8px' }}>
                <span style={{ fontWeight: 600 }}>{username}</span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem', cursor: 'pointer' }}>
                    <input type="checkbox" checked={permissions.canEdit} onChange={event => onUpdatePermission(username, { canEdit: event.target.checked })} />
                    Allow Edit Code
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem', cursor: 'pointer' }}>
                    <input type="checkbox" checked={permissions.canMic} onChange={event => onUpdatePermission(username, { canMic: event.target.checked })} />
                    Allow Mic
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem', cursor: 'pointer' }}>
                    <input type="checkbox" checked={permissions.canCam} onChange={event => onUpdatePermission(username, { canCam: event.target.checked })} />
                    Allow Camera
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}