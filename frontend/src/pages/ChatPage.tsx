import { useEffect, useState, Suspense, lazy } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
const SharedEditor = lazy(() => import('../components/SharedEditor'));
const SharedWhiteboard = lazy(() => import('../components/SharedWhiteboard'));
import MultiplayerChat from '../components/MultiplayerChat';
import HostControls from '../components/HostControls';
import { auth } from '../firebase';

const socket: Socket = io(import.meta.env.VITE_API_URL || '', {
  path: '/socket.io',
  auth: (callback) => { const currentUser = auth?.currentUser; if (currentUser) currentUser.getIdToken().then(token => callback({ token })).catch(() => callback({})); else callback({}); },
  autoConnect: false,
  transports: ['websocket']
});

export default function ChatPage() {
  const { roomId } = useParams<{ roomId: string }>();
  const socketRoomId = `chat_${roomId}`;
  const navigate = useNavigate();
  const [user, setUser] = useState<{email: string; uid?: string} | null>(null);
  const [roomState, setRoomState] = useState<any>(null);

  const [isEditorMinimized, setIsEditorMinimized] = useState(false);
  const [isPanelMinimized, setIsPanelMinimized] = useState(false);

  useEffect(() => {
    const savedUser = localStorage.getItem('quantumEdgeUser');
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        setUser(parsed);
        auth?.authStateReady().then(() => {
          if (!auth?.currentUser) return;
          socket.once('connect', () => socket.emit('join_meeting', { roomId: socketRoomId }));
          if (!socket.connected) socket.connect();
          else socket.emit('join_meeting', { roomId: socketRoomId });
        });
      } catch (e) {}
    }
  }, [socketRoomId]);

  const [files, setFiles] = useState<{ [path: string]: string }>({ 'main.py': '// Write your code here!\n' });
  const [activeFile, setActiveFile] = useState('main.py');
  const [language, setLanguage] = useState<'python' | 'cpp'>('python');
  const [noiseModel, setNoiseModel] = useState<'ideal' | 'depolarizing' | 'thermal'>('ideal');
  const [output, setOutput] = useState<any>(null);
  const [running, setRunning] = useState(false);
  const [viewMode, setViewMode] = useState<'code' | 'whiteboard'>('code');

  useEffect(() => {
    socket.on('terminal_output', ({ output: remoteOutput }) => {
      setOutput(remoteOutput);
    });
    
    socket.on('room_state', (state) => {
      setRoomState(state);
    });
    
    socket.on('room_ended', () => {
      alert("The host has ended the meeting.");
      navigate('/');
    });

    return () => {
      socket.off('terminal_output');
      socket.off('room_state');
      socket.off('room_ended');
    };
  }, [navigate]);

  const runSimulation = async () => {
    setRunning(true);
    setOutput({ status: 'Executing on cluster...' });
    
    try {
      const token = await auth?.currentUser?.getIdToken();
      if (!token) throw new Error('Sign in to run a simulation.');
      const res = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ files, mainFile: activeFile, language, noiseModel })
      });
      const data = await res.json();
      setOutput(data);
      socket.emit('terminal_output', { roomId: socketRoomId, output: data });
    } catch (e: any) {
      const err = { error: e.message };
      setOutput(err);
      socket.emit('terminal_output', { roomId: socketRoomId, output: err });
    }
    setRunning(false);
  };

  if (!user) {
    return (
      <div className="dashboard-container" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '60vh' }}>
        <div className="glass-panel" style={{ padding: '3rem', textAlign: 'center', maxWidth: '400px' }}>
          <h2 style={{ marginBottom: '1rem' }}>Sign In Required</h2>
          <p style={{ color: 'var(--text-muted)', marginBottom: '2rem' }}>You must be signed in to join a Chat Meeting.</p>
          <button className="run-btn" onClick={() => navigate('/auth')} style={{ background: 'var(--primary)', color: '#ffffff', border: 'none', padding: '0.6rem 1.5rem', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, boxShadow: '0 1px 2px rgba(37,99,235,0.2)' }}>Go to Sign In</button>
        </div>
      </div>
    );
  }

  const roomIdentity = user.uid || user.email;
  const isOwner = roomState?.owner === roomIdentity;
  const myPermissions = roomState?.participants?.[roomIdentity] || { canEdit: false, canMic: false, canCam: false };
  const canEdit = isOwner || myPermissions.canEdit;

  const handleUpdatePermission = (targetUsername: string, permissions: any) => {
    socket.emit('update_permissions', { roomId: socketRoomId, targetUsername, permissions });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 60px)', width: '100%', overflow: 'hidden' }}>
      <div className="lab-header glass-panel" style={{ padding: '0.6rem 1.25rem', margin: '0 0.5rem 0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Chat Room: <span style={{ color: 'var(--primary)', fontWeight: 700 }}>{roomId}</span></h2>
        <button onClick={() => navigate('/')} style={{ background: '#f1f5f9', color: 'var(--text)', border: '1px solid var(--border-color)', padding: '0.4rem 1rem', borderRadius: '6px', cursor: 'pointer', fontWeight: 500 }}>Leave Room</button>
      </div>

      <HostControls roomState={roomState} currentUser={roomIdentity} onUpdatePermission={handleUpdatePermission} />

      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        
        {isEditorMinimized && (
          <div className="glass-panel" style={{ padding: '0.5rem', display: 'flex', alignItems: 'center', margin: '0 0.5rem' }}>
            <button onClick={() => setIsEditorMinimized(false)} className="smooth-transition" style={{ background: 'transparent', color: 'var(--primary-color)', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}>[+] Expand Editor</button>
          </div>
        )}

        {!isEditorMinimized && (
          <div className="glass-panel smooth-transition" style={{ flex: isPanelMinimized ? 1 : 1, display: 'flex', flexDirection: 'column', margin: '0 0.5rem', overflow: 'hidden' }}>
            {/* Execution Bar */}
            <div style={{ display: 'flex', gap: '1rem', padding: '0.5rem 1rem', background: '#f8fafc', borderBottom: '1px solid var(--border-color)', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                <div style={{ display: 'flex', background: '#e2e8f0', borderRadius: '6px', padding: '2px', overflow: 'hidden' }}>
                  <button onClick={() => setViewMode('code')} className="smooth-transition" style={{ background: viewMode === 'code' ? 'var(--primary)' : 'transparent', color: viewMode === 'code' ? '#fff' : 'var(--text-muted)', border: 'none', padding: '0.35rem 0.9rem', borderRadius: '4px', cursor: 'pointer', fontWeight: 600 }}>Code</button>
                  <button onClick={() => setViewMode('whiteboard')} className="smooth-transition" style={{ background: viewMode === 'whiteboard' ? 'var(--primary)' : 'transparent', color: viewMode === 'whiteboard' ? '#fff' : 'var(--text-muted)', border: 'none', padding: '0.35rem 0.9rem', borderRadius: '4px', cursor: 'pointer', fontWeight: 600 }}>Whiteboard</button>
                </div>
                
                {viewMode === 'code' && (
                  <>
                    <select value={language} onChange={e => setLanguage(e.target.value as any)} style={{ background: '#ffffff', color: 'var(--text)', border: '1px solid var(--border-color)', padding: '0.4rem 0.8rem', borderRadius: '6px', outline: 'none' }}>
                      <option value="python">Qiskit (Python)</option>
                      <option value="cpp">QuEST (C++)</option>
                    </select>
                    <select value={noiseModel} onChange={e => setNoiseModel(e.target.value as any)} style={{ background: '#ffffff', color: 'var(--text)', border: '1px solid var(--border-color)', padding: '0.4rem 0.8rem', borderRadius: '6px', outline: 'none' }}>
                      <option value="ideal">Ideal (No Noise)</option>
                      <option value="depolarizing">Depolarizing Noise</option>
                      <option value="thermal">Thermal Relaxation</option>
                    </select>
                    <button onClick={runSimulation} disabled={running || !canEdit} className="run-btn" style={{ cursor: (running || !canEdit) ? 'not-allowed' : 'pointer', opacity: (running || !canEdit) ? 0.7 : 1 }}>
                      {running ? 'Running...' : 'Run Simulation'}
                    </button>
                  </>
                )}
              </div>
              <button onClick={() => setIsEditorMinimized(true)} style={{ background: 'transparent', color: '#888', border: 'none', cursor: 'pointer', fontSize: '1.2rem', padding: '0 0.5rem' }}>[-]</button>
            </div>
            
            <div style={{ flex: 1, position: 'relative' }}>
              <Suspense fallback={<div style={{ padding: 20, color: '#38bdf8' }}>Loading Workspace...</div>}>
                {viewMode === 'code' ? (
                  <SharedEditor socket={socket} roomId={socketRoomId!} readOnly={!canEdit} username={user.email} onFilesChange={setFiles} onActiveFileChange={setActiveFile} />
                ) : (
                  <SharedWhiteboard socket={socket} roomId={socketRoomId!} readOnly={!canEdit} username={user.email} />
                )}
              </Suspense>
            </div>

            {/* Terminal Pane */}
            <div className="terminal" style={{ height: '30%', borderTop: '1px solid rgba(255,255,255,0.05)', background: 'rgba(0,0,0,0.6)', padding: '1rem', overflowY: 'auto', borderRadius: '0 0 16px 16px' }}>
              {output ? (
                <>
                  {output.output && output.output.trim() !== '' && (
                    <div style={{ color: '#ccc', marginBottom: '0.5rem' }}>{output.output}</div>
                  )}
                  {output.error && (
                    <div style={{ color: '#ff5555' }}>{output.error}</div>
                  )}
                  {output.status && !output.error && (!output.output || output.output.trim() === '') && (
                    <div style={{ color: '#888' }}>{output.status}</div>
                  )}
                </>
              ) : (
                <div style={{ color: '#666' }}>Terminal Output...</div>
              )}
            </div>
          </div>
        )}

        {isPanelMinimized && (
          <div className="glass-panel" style={{ padding: '0.5rem', display: 'flex', alignItems: 'center', margin: '0 0.5rem' }}>
            <button onClick={() => setIsPanelMinimized(false)} className="smooth-transition" style={{ background: 'transparent', color: 'var(--primary-color)', border: 'none', cursor: 'pointer', fontWeight: 'bold', writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}>[+] Chat</button>
          </div>
        )}

        {!isPanelMinimized && (
          <div className="smooth-transition" style={{ width: isEditorMinimized ? '100%' : '400px', display: 'flex', flexDirection: 'column' }}>
            <div className="glass-panel" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', margin: '0 0.5rem 0 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '1rem', background: 'rgba(0,0,0,0.4)', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <h3 style={{ margin: 0, fontSize: '1rem' }}>Chat</h3>
                <button onClick={() => setIsPanelMinimized(true)} style={{ background: 'transparent', color: '#888', border: 'none', cursor: 'pointer', fontSize: '1.2rem' }}>[-]</button>
              </div>
            <div style={{ flex: 1, position: 'relative' }}>
              <MultiplayerChat 
                socket={socket} 
                username={user.email}
                defaultRoom={roomId!} 
                roomId={socketRoomId!}
                setRoomId={() => {}}
              />
            </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
