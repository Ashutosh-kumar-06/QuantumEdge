import { createContext, useContext, useState, useEffect } from 'react';
import type { ReactNode } from 'react';
import { auth } from '../firebase';

interface ProgressContextType {
  completedModules: string[];
  markCompleted: (moduleId: string) => void;
  toggleCompleted: (moduleId: string) => void;
  isCompleted: (moduleId: string) => boolean;
}

const ProgressContext = createContext<ProgressContextType | undefined>(undefined);

export function ProgressProvider({ children }: { children: ReactNode }) {
  const [completedModules, setCompletedModules] = useState<string[]>([]);

  // Load from local storage on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem('quantumEdgeProgress');
      if (saved) {
        setCompletedModules(JSON.parse(saved));
      }
    } catch (e) {
      console.error("Failed to parse progress from local storage", e);
    }
  }, []);

  // Save to local storage whenever it changes
  useEffect(() => {
    localStorage.setItem('quantumEdgeProgress', JSON.stringify(completedModules));
    // Also save as cookie for full browser tracking support
    document.cookie = `quantumEdgeProgress=${JSON.stringify(completedModules)}; path=/; max-age=31536000`;
  }, [completedModules]);

  const markCompleted = async (moduleId: string) => {
    setCompletedModules(prev => {
      if (!prev.includes(moduleId)) {
        // Sync with backend asynchronously
        if (auth?.currentUser) {
          auth?.currentUser.getIdToken().then(token => fetch(`${import.meta.env.VITE_API_URL}/api/progress/${auth?.currentUser!.uid}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ moduleId, completed: true })
          })).catch(err => console.error("Failed to sync progress:", err));
        }
        return [...prev, moduleId];
      }
      return prev;
    });
  };

  const toggleCompleted = async (moduleId: string) => {
    setCompletedModules(prev => {
      const willBeCompleted = !prev.includes(moduleId);
      if (auth?.currentUser) {
        auth?.currentUser.getIdToken().then(token => fetch(`${import.meta.env.VITE_API_URL}/api/progress/${auth?.currentUser!.uid}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ moduleId, completed: willBeCompleted })
        })).catch(err => console.error("Failed to sync progress:", err));
      }
      return willBeCompleted ? [...prev, moduleId] : prev.filter(id => id !== moduleId);
    });
  };

  const isCompleted = (moduleId: string) => {
    return completedModules.includes(moduleId);
  };

  return (
    <ProgressContext.Provider value={{ completedModules, markCompleted, toggleCompleted, isCompleted }}>
      {children}
    </ProgressContext.Provider>
  );
}

export function useProgress() {
  const context = useContext(ProgressContext);
  if (context === undefined) {
    throw new Error('useProgress must be used within a ProgressProvider');
  }
  return context;
}
