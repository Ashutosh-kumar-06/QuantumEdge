import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

interface LobbyPageProps {
  type: 'chat' | 'video';
}

export default function LobbyPage({ type }: LobbyPageProps) {
  const [roomId, setRoomId] = useState('');
  const navigate = useNavigate();

  const handleJoin = () => {
    if (!roomId.trim()) return;
    if (type === 'chat') {
      navigate(`/chat/${roomId.trim()}`);
    } else {
      navigate(`/video/${roomId.trim()}`);
    }
  };

  const handleCreate = () => {
    const roomBytes = crypto.getRandomValues(new Uint8Array(16));
    const newRoomId = Array.from(roomBytes, value => value.toString(16).padStart(2, '0')).join('');
    if (type === 'chat') {
      navigate(`/chat/${newRoomId}`);
    } else {
      navigate(`/video/${newRoomId}`);
    }
  };

  return (
    <div className="dashboard-container" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '80vh' }}>
      <div className="glass-panel" style={{ padding: '3rem', textAlign: 'center', maxWidth: '400px', width: '100%' }}>
        <h2 style={{ marginBottom: '1rem', color: 'var(--primary)' }}>
          {type === 'chat' ? '💬 Group Chat' : '📹 Group Meet'}
        </h2>
        <p style={{ color: 'var(--text-muted)', marginBottom: '2rem' }}>
          Create a new room or join an existing one to collaborate with others.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <button onClick={handleCreate} className="run-btn" style={{ background: 'var(--primary)', color: '#ffffff', border: 'none', padding: '0.8rem', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, fontSize: '1rem', boxShadow: '0 1px 2px rgba(37,99,235,0.2)' }}>
            Create New Room
          </button>
          
          <div style={{ margin: '1rem 0', color: 'var(--text-muted)', display: 'flex', alignItems: 'center' }}>
            <div style={{ flex: 1, height: '1px', background: 'var(--border-color)' }}></div>
            <span style={{ padding: '0 1rem', fontSize: '0.85rem' }}>OR</span>
            <div style={{ flex: 1, height: '1px', background: 'var(--border-color)' }}></div>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <input 
              type="text" 
              placeholder="Enter Room ID" 
              value={roomId}
              onChange={(e) => setRoomId(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleJoin()}
              style={{ flex: 1, background: '#ffffff', color: 'var(--text)', border: '1px solid var(--border-color)', padding: '0.8rem', borderRadius: '8px' }}
            />
            <button onClick={handleJoin} style={{ background: '#0f172a', color: '#ffffff', border: 'none', padding: '0.8rem 1.5rem', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, boxShadow: '0 1px 2px rgba(15,23,42,0.1)' }}>
              Join
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
