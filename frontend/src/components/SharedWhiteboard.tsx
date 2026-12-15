import { useEffect, useState, useRef } from 'react';
import { Excalidraw, exportToBlob } from '@excalidraw/excalidraw';
import { Socket } from 'socket.io-client';
import { Download, Eraser, MousePointer2, Pen, Check, X } from 'lucide-react';

type WhiteboardTool = 'freedraw' | 'eraser' | 'laser';

interface SharedWhiteboardProps {
  socket: Socket;
  roomId: string;
  readOnly: boolean;
  username: string;
}

export default function SharedWhiteboard({ socket, roomId, readOnly, username }: SharedWhiteboardProps) {
  const [excalidrawAPI, setExcalidrawAPI] = useState<any>(null);
  const [activeTool, setActiveTool] = useState<WhiteboardTool>('freedraw');
  const [saveMessage, setSaveMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const isRemoteUpdateRef = useRef(false);
  const lastEmitTimeRef = useRef(0);
  const lastPointerEmitRef = useRef(0);

  useEffect(() => {
    socket.on('whiteboard_update', ({ elements, remoteUsername }) => {
      if (remoteUsername === username || !excalidrawAPI) return;
      
      isRemoteUpdateRef.current = true;
      excalidrawAPI.updateScene({ elements });
      
      // Reset the flag shortly after
      setTimeout(() => {
        isRemoteUpdateRef.current = false;
      }, 50);
    });

    const onRemotePointer = ({ socketId, username: remoteUsername, pointer, button }: any) => {
      if (!excalidrawAPI || !socketId || remoteUsername === username) return;
      const collaborators = new Map(excalidrawAPI.getAppState().collaborators || []);
      const previous = collaborators.get(socketId) || {};
      collaborators.set(socketId, {
        ...previous,
        username: remoteUsername,
        pointer,
        button,
        color: { background: '#dbeafe', stroke: '#2563eb' },
      });
      excalidrawAPI.updateScene({ appState: { collaborators } });
    };
    socket.on('whiteboard_pointer', onRemotePointer);
    
    return () => {
      socket.off('whiteboard_update');
      socket.off('whiteboard_pointer', onRemotePointer);
    };
  }, [socket, username, excalidrawAPI]);

  const handleChange = (elements: readonly any[], _appState: any) => {
    if (isRemoteUpdateRef.current) return;
    
    // Throttle emits to avoid flooding the socket (every 100ms)
    const now = Date.now();
    if (now - lastEmitTimeRef.current > 100) {
      socket.emit('whiteboard_update', { roomId, username, elements });
      lastEmitTimeRef.current = now;
    }
  };

  const selectTool = (tool: WhiteboardTool) => {
    setActiveTool(tool);
    excalidrawAPI?.setActiveTool({ type: tool });
  };

  // The toolbar can be used before Excalidraw finishes mounting. Reapply the
  // selected tool once its API is available so the canvas cursor matches it.
  useEffect(() => {
    excalidrawAPI?.setActiveTool({ type: activeTool });
  }, [excalidrawAPI, activeTool]);

  const saveWhiteboard = async () => {
    if (!excalidrawAPI) return;
    try {
      const elements = excalidrawAPI.getSceneElements();
      if (!elements.length) {
        setSaveMessage({ ok: false, text: 'Draw something before saving the whiteboard.' });
        return;
      }
      const blob = await exportToBlob({
        elements,
        appState: { ...excalidrawAPI.getAppState(), exportBackground: true },
        files: excalidrawAPI.getFiles(),
        mimeType: 'image/png',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `quantumedge-whiteboard-${roomId}.png`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSaveMessage({ ok: true, text: 'Whiteboard saved as a PNG image.' });
    } catch (error) {
      console.error('Whiteboard export failed:', error);
      setSaveMessage({ ok: false, text: 'Could not save the whiteboard. Please try again.' });
    }
  };

  const handlePointerUpdate = ({ pointer, button }: any) => {
    const now = Date.now();
    if (pointer.tool !== 'laser' && button !== 'up') return;
    if (button === 'down' && now - lastPointerEmitRef.current < 40) return;
    socket.emit('whiteboard_pointer', { roomId, pointer, button });
    lastPointerEmitRef.current = now;
  };

  return (
    <div className="shared-whiteboard" style={{ height: '100%', width: '100%', position: 'relative', overflow: 'hidden' }}>
      <style>{`.shared-whiteboard .App-toolbar-container,.shared-whiteboard .App-menu{display:none!important}.shared-whiteboard .excalidraw{--default-bg-color:#fff}`}</style>
      <div role="toolbar" aria-label="Whiteboard tools" style={{ position: 'absolute', zIndex: 20, top: 12, left: '50%', transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 6, padding: 6, background: '#fff', border: '1px solid #dbe3ef', borderRadius: 12, boxShadow: '0 4px 16px rgba(15,23,42,0.14)' }}>
        <button type="button" onClick={() => selectTool('freedraw')} disabled={readOnly} aria-pressed={activeTool === 'freedraw'} title="Pen" aria-label="Pen" style={{ display: 'grid', placeItems: 'center', width: 38, height: 38, border: `1px solid ${activeTool === 'freedraw' ? '#93c5fd' : 'transparent'}`, borderRadius: 8, background: activeTool === 'freedraw' ? '#eff6ff' : '#fff', color: activeTool === 'freedraw' ? '#1d4ed8' : '#475569', cursor: readOnly ? 'not-allowed' : 'pointer' }}><Pen size={18} /></button>
        <button type="button" onClick={() => selectTool('eraser')} disabled={readOnly} aria-pressed={activeTool === 'eraser'} title="Eraser" aria-label="Eraser" style={{ display: 'grid', placeItems: 'center', width: 38, height: 38, border: `1px solid ${activeTool === 'eraser' ? '#93c5fd' : 'transparent'}`, borderRadius: 8, background: activeTool === 'eraser' ? '#eff6ff' : '#fff', color: activeTool === 'eraser' ? '#1d4ed8' : '#475569', cursor: readOnly ? 'not-allowed' : 'pointer' }}><Eraser size={18} /></button>
        <button type="button" onClick={() => selectTool('laser')} aria-pressed={activeTool === 'laser'} title="Laser pointer" aria-label="Laser pointer" style={{ display: 'grid', placeItems: 'center', width: 38, height: 38, border: `1px solid ${activeTool === 'laser' ? '#fecaca' : 'transparent'}`, borderRadius: 8, background: activeTool === 'laser' ? '#fff1f2' : '#fff', color: activeTool === 'laser' ? '#dc2626' : '#475569', cursor: 'pointer' }}><MousePointer2 size={18} /></button>
        <span aria-hidden="true" style={{ width: 1, height: 24, background: '#e2e8f0', margin: '0 2px' }} />
        <button type="button" onClick={saveWhiteboard} title="Save whiteboard as PNG" aria-label="Save whiteboard as PNG" style={{ display: 'grid', placeItems: 'center', width: 38, height: 38, border: '1px solid transparent', borderRadius: 8, background: '#fff', color: '#475569', cursor: 'pointer' }}><Download size={18} /></button>
      </div>
      {saveMessage && <div role="status" aria-live="polite" style={{ position: 'absolute', zIndex: 21, top: 64, left: '50%', transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 8, maxWidth: 'calc(100% - 24px)', padding: '8px 12px', background: saveMessage.ok ? '#f0fdf4' : '#fff1f2', color: saveMessage.ok ? '#166534' : '#b91c1c', border: `1px solid ${saveMessage.ok ? '#86efac' : '#fecaca'}`, borderRadius: 8, boxShadow: '0 3px 12px rgba(15,23,42,0.12)', fontSize: 13 }}>{saveMessage.ok ? <Check size={16} /> : <X size={16} />}{saveMessage.text}</div>}
      {readOnly && (
        <div style={{ position: 'absolute', top: '10px', left: '10px', zIndex: 10, background: 'rgba(255,50,50,0.8)', padding: '4px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 'bold' }}>
          READ-ONLY (Ask Owner for Edit Permission)
        </div>
      )}
      <Excalidraw 
        excalidrawAPI={(api) => setExcalidrawAPI(api)} 
        onChange={handleChange}
        onPointerUpdate={handlePointerUpdate}
        isCollaborating
        viewModeEnabled={readOnly}
        theme="dark"
        zenModeEnabled
        gridModeEnabled={false}
        UIOptions={{
          tools: { image: false } as any,
          canvasActions: {
            changeViewBackgroundColor: false,
            clearCanvas: !readOnly,
            loadScene: false,
            saveToActiveFile: false,
            toggleTheme: false,
            saveAsImage: false
          }
        }}
      />
    </div>
  );
}
