import { useEffect, useState, Suspense, lazy } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import { ChevronDown, ChevronUp, Columns2, PanelLeftOpen, PanelRightOpen, Terminal as TerminalIcon, Video } from 'lucide-react';
const SharedEditor = lazy(() => import('../components/SharedEditor'));
const SharedWhiteboard = lazy(() => import('../components/SharedWhiteboard'));
import MultiplayerVideoCall from '../components/MultiplayerVideoCall';
import HostControls from '../components/HostControls';
import { auth } from '../firebase';

const socket: Socket = io(import.meta.env.VITE_API_URL || '', {
  path: '/socket.io',
  auth: (callback) => { const currentUser = auth?.currentUser; if (currentUser) currentUser.getIdToken().then(token => callback({ token })).catch(() => callback({})); else callback({}); },
  autoConnect: false,
  transports: ['websocket']
});

export default function VideoPage() {
  const { roomId } = useParams<{ roomId: string }>();
  const socketRoomId = `video_${roomId}`;
  const navigate = useNavigate();
  const [user, setUser] = useState<{email: string; uid?: string} | null>(null);
  const [roomState, setRoomState] = useState<any>(null);

  const [isEditorMinimized, setIsEditorMinimized] = useState(false);
  const [isPanelMinimized, setIsPanelMinimized] = useState(false);
  const [isTerminalMinimized, setIsTerminalMinimized] = useState(false);
  const [isWorkspaceReady, setIsWorkspaceReady] = useState(false);
  const [viewMode, setViewMode] = useState<'code' | 'whiteboard'>('code');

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
    if (!isWorkspaceReady) {
      setOutput({ error: 'The shared editor is still syncing. Please wait a moment and try again.' });
      return;
    }
    const submittedFiles = Object.fromEntries(
      Object.entries(files).filter(([path, content]) => Boolean(path) && typeof content === 'string')
    );
    if (!submittedFiles[activeFile]?.trim()) {
      setOutput({ error: 'The active file is empty. Add code before running the simulation.' });
      return;
    }

    setRunning(true);
    setOutput({ status: 'Executing on cluster...' });
    
    try {
      const token = await auth?.currentUser?.getIdToken();
      if (!token) throw new Error('Sign in to run a simulation.');
      const res = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ files: submittedFiles, mainFile: activeFile, language, noiseModel })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Simulation request failed (${res.status})`);
      if (!data.jobId) throw new Error(data.error || 'The simulation could not be queued.');

      setOutput({ status: 'Queued — waiting for a worker…' });
      const result = await new Promise<any>((resolve, reject) => {
        const finish = (value: any, error?: Error) => {
          clearTimeout(timeout);
          socket.off('job_status', onStatus);
          socket.off('job_result', onResult);
          error ? reject(error) : resolve(value);
        };
        const onStatus = ({ status }: { status: string }) => setOutput({ status });
        const onResult = (job: any) => {
          if (job.status === 'failed') {
            finish({ error: job.result?.error || 'Simulation failed.' });
          } else {
            finish({ ...job.result, status: 'success' });
          }
        };
        const timeout = setTimeout(() => finish(null, new Error('Simulation timed out while waiting for the worker.')), 60000);
        socket.on('job_status', onStatus);
        socket.on('job_result', onResult);
        socket.emit('subscribe_job', data.jobId, (ack: any) => {
          if (ack?.error) finish(null, new Error(ack.error));
        });
      });
      setOutput(result);
      socket.emit('terminal_output', { roomId: socketRoomId, output: result });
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
          <p style={{ color: 'var(--text-muted)', marginBottom: '2rem' }}>You must be signed in to join a Video Meeting.</p>
          <button className="run-btn" onClick={() => navigate('/auth')} style={{ background: 'var(--primary)', color: '#ffffff', border: 'none', padding: '0.6rem 1.5rem', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, boxShadow: '0 1px 2px rgba(37,99,235,0.2)' }}>Go to Sign In</button>
        </div>
      </div>
    );
  }

  const roomIdentity = user.uid || user.email;
  const isOwner = roomState?.owner === roomIdentity;
  const myPermissions = roomState?.participants?.[roomIdentity] || { canEdit: false, canMic: false, canCam: false };
  const canEdit = isOwner || myPermissions.canEdit;
  const canMic = isOwner || myPermissions.canMic;
  const canCam = isOwner || myPermissions.canCam;

  const handleUpdatePermission = (targetUsername: string, permissions: any) => {
    socket.emit('update_permissions', { roomId: socketRoomId, targetUsername, permissions });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 60px)', width: '100%', overflow: 'hidden' }}>
      <div className="lab-header glass-panel" style={{ padding: '0.6rem 1.25rem', margin: '0 0.5rem 0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Video Room: <span style={{ color: 'var(--primary)', fontWeight: 700 }}>{roomId}</span></h2>
        <button onClick={() => navigate('/')} style={{ background: '#f1f5f9', color: 'var(--text)', border: '1px solid var(--border-color)', padding: '0.4rem 1rem', borderRadius: '6px', cursor: 'pointer', fontWeight: 500 }}>Leave Room</button>
      </div>

      <HostControls roomState={roomState} currentUser={roomIdentity} onUpdatePermission={handleUpdatePermission} />

      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        
        {isEditorMinimized && (
          <div className="glass-panel" style={{ width: '48px', flex: '0 0 48px', padding: '0.4rem', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', margin: '0 0.5rem', borderRadius: '10px' }}>
            <button onClick={() => setIsEditorMinimized(false)} title="Expand editor and whiteboard" aria-label="Expand editor and whiteboard" className="smooth-transition" style={{ background: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe', borderRadius: '8px', padding: '0.55rem', cursor: 'pointer' }}><PanelLeftOpen size={18} /></button>
          </div>
        )}

        {!isEditorMinimized && (
          <div className="glass-panel smooth-transition" style={{ flex: isPanelMinimized ? 1 : 1, display: 'flex', flexDirection: 'column', margin: '0 0.5rem', overflow: 'hidden' }}>
            {/* Execution Bar */}
            <div style={{ display: 'flex', gap: '1rem', padding: '0.5rem 1rem', background: '#f8fafc', borderBottom: '1px solid var(--border-color)', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                <div style={{ display: 'flex', background: '#e2e8f0', borderRadius: '6px', padding: '2px', overflow: 'hidden' }}>
                  <button onClick={() => setViewMode('code')} className="smooth-transition" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', background: viewMode === 'code' ? 'var(--primary)' : 'transparent', color: viewMode === 'code' ? '#fff' : 'var(--text-muted)', border: 'none', padding: '0.35rem 0.75rem', borderRadius: '4px', cursor: 'pointer', fontWeight: 600 }}><Columns2 size={15} />Code</button>
                  <button onClick={() => setViewMode('whiteboard')} className="smooth-transition" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', background: viewMode === 'whiteboard' ? 'var(--primary)' : 'transparent', color: viewMode === 'whiteboard' ? '#fff' : 'var(--text-muted)', border: 'none', padding: '0.35rem 0.75rem', borderRadius: '4px', cursor: 'pointer', fontWeight: 600 }}><Columns2 size={15} />Whiteboard</button>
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
                    <button onClick={runSimulation} disabled={running || !canEdit || !isWorkspaceReady} className="run-btn" style={{ cursor: (running || !canEdit || !isWorkspaceReady) ? 'not-allowed' : 'pointer', opacity: (running || !canEdit || !isWorkspaceReady) ? 0.7 : 1 }}>
                      {running ? 'Running...' : !isWorkspaceReady ? 'Syncing…' : 'Run Simulation'}
                    </button>
                  </>
                )}
              </div>
              <button onClick={() => setIsEditorMinimized(true)} title="Minimize workspace" aria-label="Minimize workspace" style={{ display: 'grid', placeItems: 'center', background: 'transparent', color: '#64748b', border: 0, borderRadius: '6px', cursor: 'pointer', padding: '0.45rem' }}><PanelLeftOpen size={18} style={{ transform: 'rotate(180deg)' }} /></button>
            </div>
            
            <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
              <Suspense fallback={<div style={{ padding: 20, color: '#38bdf8' }}>Loading Workspace...</div>}>
                {viewMode === 'code' ? (
                  <SharedEditor socket={socket} roomId={socketRoomId!} readOnly={!canEdit} username={user.email} onFilesChange={setFiles} onActiveFileChange={setActiveFile} onWorkspaceReady={setIsWorkspaceReady} />
                ) : (
                  <SharedWhiteboard socket={socket} roomId={socketRoomId!} readOnly={!canEdit} username={user.email} />
                )}
              </Suspense>
            </div>

            {/* Compact output pane with a clear empty state and circuit results. */}
            {viewMode === 'code' && <div className="terminal" style={{ flex: `0 0 ${isTerminalMinimized ? '42px' : '210px'}`, minHeight: isTerminalMinimized ? '42px' : '150px', display: 'flex', flexDirection: 'column', borderTop: '1px solid #334155', background: '#0b1220', padding: 0, overflow: 'hidden', borderRadius: '0 0 16px 16px' }}>
              <div style={{ height: '44px', flex: '0 0 44px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 1rem', color: '#e2e8f0', borderBottom: isTerminalMinimized ? 'none' : '1px solid #1e293b' }}>
                <strong style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.85rem' }}><TerminalIcon size={16} />Terminal</strong>
                <button onClick={() => setIsTerminalMinimized(value => !value)} title={isTerminalMinimized ? 'Expand terminal' : 'Minimize terminal'} aria-label={isTerminalMinimized ? 'Expand terminal' : 'Minimize terminal'} style={{ display: 'grid', placeItems: 'center', background: '#172033', color: '#cbd5e1', border: '1px solid #334155', borderRadius: '6px', padding: '0.3rem', cursor: 'pointer' }}>{isTerminalMinimized ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</button>
              </div>
              {!isTerminalMinimized && (
                <div style={{ flex: 1, minHeight: 0, padding: '0.75rem 1rem', overflowY: 'auto', color: '#cbd5e1', fontSize: '0.85rem' }}>
                  {!output && <div style={{ color: '#94a3b8' }}>Run a simulation to see output, measurement counts, and the circuit diagram here.</div>}
                  {output?.status && <div style={{ color: '#93c5fd', marginBottom: '0.5rem' }}>{output.status}</div>}
                  {output?.error && <div role="alert" style={{ color: '#fca5a5', whiteSpace: 'pre-wrap' }}>{output.error}</div>}
                  {output?.output?.trim?.() && <pre style={{ margin: '0 0 0.5rem', whiteSpace: 'pre-wrap', font: 'inherit' }}>{output.output}</pre>}
                  {output?.counts && <div style={{ marginBottom: '0.5rem' }}><strong style={{ color: '#e2e8f0' }}>Measurements:</strong> <code>{JSON.stringify(output.counts)}</code></div>}
                  {output?.diagram && <pre style={{ margin: 0, color: '#a5b4fc', whiteSpace: 'pre-wrap', overflowX: 'auto' }}>{output.diagram}</pre>}
                </div>
              )}
            </div>}
          </div>
        )}

        {isPanelMinimized && (
          <div className="glass-panel" style={{ width: '48px', flex: '0 0 48px', padding: '0.4rem', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', margin: '0 0.5rem', borderRadius: '10px' }}>
            <button onClick={() => setIsPanelMinimized(false)} title="Expand video call" aria-label="Expand video call" className="smooth-transition" style={{ background: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe', borderRadius: '8px', padding: '0.55rem', cursor: 'pointer' }}><Video size={18} /></button>
          </div>
        )}

        {!isPanelMinimized && (
          <div className="smooth-transition" style={{ width: isEditorMinimized ? '100%' : '500px', display: 'flex', flexDirection: 'column' }}>
            <div className="glass-panel" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', margin: '0 0.5rem 0 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '1rem', background: 'rgba(0,0,0,0.4)', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <h3 style={{ margin: 0, fontSize: '1rem' }}>Video Call</h3>
                <button onClick={() => setIsPanelMinimized(true)} title="Minimize video call" aria-label="Minimize video call" style={{ display: 'grid', placeItems: 'center', background: 'transparent', color: '#64748b', border: 0, borderRadius: '6px', cursor: 'pointer', padding: '0.45rem' }}><PanelRightOpen size={18} style={{ transform: 'rotate(180deg)' }} /></button>
              </div>
            <div style={{ flex: 1, position: 'relative' }}>
              <MultiplayerVideoCall 
                socket={socket} 
                username={user.email}
                roomId={socketRoomId!}
                canMic={canMic}
                canCam={canCam}
              />
            </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
