// ============================================================================
// CourseModules.tsx — USACO Guide Styled Quantum Curriculum Dashboard
// Features:
//   - Tiered Division Navigation (Bronze, Silver, Gold, Platinum, All Divisions)
//   - High-fidelity USACO Guide dual progress tracker (Modules & Problems)
//   - Signature USACO Guide timeline/syllabus layout (Section info + timeline + modules list)
//   - Interactive completion toggling synced with ProgressContext & backend
//   - Difficulty pills, frequency/importance badges, estimated time, and prerequisites
//   - Direct "Read Guide" and "Open in Lab" CTAs
//   - "My Projects" tab for user's saved circuits
// ============================================================================

import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Module } from '../types';
import '../App.css';
import { useProgress } from '../context/ProgressContext';
import { auth } from '../firebase';

// Division definition interface
interface DivisionSection {
  id: string;
  title: string;
  description: string;
  moduleIds: string[];
}

interface DivisionInfo {
  id: 'bronze' | 'silver' | 'gold' | 'platinum' | 'all';
  name: string;
  badge: string;
  color: string;
  gradient: string;
  tagline: string;
  description: string;
  sections: DivisionSection[];
}

// Module enhanced metadata
interface ModuleMeta {
  difficulty: 'Easy' | 'Normal' | 'Medium' | 'Hard' | 'Advanced';
  frequency: 'Core & Essential' | 'Very Frequent' | 'Important' | 'Fundamental' | 'Specialized';
  freqColor: 'green' | 'yellow' | 'blue' | 'purple';
  tags: string[];
  practiceCount: number;
}

const MODULE_META: Record<string, ModuleMeta> = {
  'quantum-fundamentals': {
    difficulty: 'Easy',
    frequency: 'Core & Essential',
    freqColor: 'green',
    tags: ['Bloch Sphere', 'Superposition', 'Dirac Ket', 'Statevectors'],
    practiceCount: 3
  },
  'programming-foundations': {
    difficulty: 'Easy',
    frequency: 'Fundamental',
    freqColor: 'blue',
    tags: ['Python', 'Linear Algebra', 'Unitary Matrices', 'Complex Numbers'],
    practiceCount: 2
  },
  'intro-to-qiskit': {
    difficulty: 'Easy',
    frequency: 'Very Frequent',
    freqColor: 'green',
    tags: ['Qiskit SDK', 'QuantumCircuit', 'Aer Simulator', 'Measurement'],
    practiceCount: 3
  },
  'circuit-visualization': {
    difficulty: 'Easy',
    frequency: 'Important',
    freqColor: 'yellow',
    tags: ['Bloch Sphere', 'Q-Sphere', 'State City', 'Histograms'],
    practiceCount: 2
  },
  'quantum-gates': {
    difficulty: 'Normal',
    frequency: 'Core & Essential',
    freqColor: 'green',
    tags: ['Pauli-X/Y/Z', 'Hadamard', 'CNOT', 'Bell States', 'Entanglement'],
    practiceCount: 4
  },
  'parameterized-circuits': {
    difficulty: 'Normal',
    frequency: 'Very Frequent',
    freqColor: 'green',
    tags: ['ParameterVector', 'Rx/Ry/Rz', 'Phase Kickback', 'Dynamic Circuits'],
    practiceCount: 3
  },
  'grovers-algorithm': {
    difficulty: 'Hard',
    frequency: 'Very Frequent',
    freqColor: 'green',
    tags: ['Oracle', 'Amplitude Amplification', 'Inversion Mean', 'Speedup'],
    practiceCount: 4
  },
  'shors-algorithm': {
    difficulty: 'Hard',
    frequency: 'Important',
    freqColor: 'yellow',
    tags: ['Quantum Fourier Transform', 'Period Finding', 'RSA Cryptanalysis'],
    practiceCount: 3
  },
  'vqe': {
    difficulty: 'Hard',
    frequency: 'Core & Essential',
    freqColor: 'green',
    tags: ['NISQ Chemistry', 'Ansatz', 'Molecular Hamiltonian', 'COBYLA/SPSA'],
    practiceCount: 3
  },
  'capstone': {
    difficulty: 'Advanced',
    frequency: 'Specialized',
    freqColor: 'purple',
    tags: ['C++ QuEST Engine', 'OpenMP Vectorized', 'Hybrid Pipeline', 'AI Review'],
    practiceCount: 5
  }
};

const DIVISIONS: DivisionInfo[] = [
  {
    id: 'bronze',
    name: 'Bronze Division',
    badge: '🥉 Bronze',
    color: '#b45309',
    gradient: 'linear-gradient(135deg, #78350f 0%, #b45309 50%, #d97706 100%)',
    tagline: 'Quantum literacy, complex linear algebra intuition, Dirac bra-kets, and single-qubit SDK mechanics.',
    description: 'Targeted at learners starting their quantum computing journey. Focuses on matrix operations, statevector representations on the Bloch sphere, and writing clean Qiskit circuits.',
    sections: [
      {
        id: 'bronze-sec-1',
        title: 'Getting Started & Foundations',
        description: 'Core mathematical notation, statevectors, and fundamental prerequisites for quantum computing.',
        moduleIds: ['quantum-fundamentals', 'programming-foundations']
      },
      {
        id: 'bronze-sec-2',
        title: 'SDK Tooling & Visualizations',
        description: 'Compiling circuits, executing Aer statevector simulations, and mastering multi-qubit visualizers.',
        moduleIds: ['intro-to-qiskit', 'circuit-visualization']
      }
    ]
  },
  {
    id: 'silver',
    name: 'Silver Division',
    badge: '🥈 Silver',
    color: '#475569',
    gradient: 'linear-gradient(135deg, #0f172a 0%, #334155 50%, #475569 100%)',
    tagline: 'Multi-qubit entanglement, phase kickback, oracle synthesis, and Grover quadratic speedups.',
    description: 'Dive deep into two-qubit entangling gates, Bell states, parameterized variational angles, and legendary quantum advantage algorithms like Grover and Shor.',
    sections: [
      {
        id: 'silver-sec-1',
        title: 'Entanglement & Dynamic Gates',
        description: 'Universal gate libraries, controlled-NOT gates, non-local correlations, and parameterized rotational angles.',
        moduleIds: ['quantum-gates', 'parameterized-circuits']
      },
      {
        id: 'silver-sec-2',
        title: 'Quantum Advantage Algorithms',
        description: 'Constructing phase oracles, amplitude amplification, and modular period finding using Quantum Fourier Transforms.',
        moduleIds: ['grovers-algorithm', 'shors-algorithm']
      }
    ]
  },
  {
    id: 'gold',
    name: 'Gold Division',
    badge: '🥇 Gold',
    color: '#d97706',
    gradient: 'linear-gradient(135deg, #78350f 0%, #b45309 45%, #f59e0b 100%)',
    tagline: 'Variational Quantum Eigensolver (VQE), molecular simulation, and C++ QuEST acceleration.',
    description: 'Learn NISQ-era algorithms, construct Hardware-Efficient Ansätze for molecular ground states, and harness high-performance vectorized C++ simulations using QuEST.',
    sections: [
      {
        id: 'gold-sec-1',
        title: 'Hybrid Quantum-Classical Optimization',
        description: 'Variational loops, Pauli Hamiltonians, and stochastic gradient optimization for quantum chemistry.',
        moduleIds: ['vqe']
      },
      {
        id: 'gold-sec-2',
        title: 'High-Performance Engine & Capstone',
        description: 'End-to-end integration combining Python Qiskit modeling and C++ multi-threaded QuEST statevector simulation.',
        moduleIds: ['capstone']
      }
    ]
  },
  {
    id: 'platinum',
    name: 'Platinum Division',
    badge: '💎 Platinum',
    color: '#0284c7',
    gradient: 'linear-gradient(135deg, #0369a1 0%, #0284c7 50%, #38bdf8 100%)',
    tagline: 'Quantum error mitigation, decoherence relaxation models, and surface codes.',
    description: 'Master fault-tolerant quantum computing: understand T1 relaxation and T2 dephasing, Zero Noise Extrapolation (ZNE), and topological surface codes in the Lab.',
    sections: [
      {
        id: 'plat-sec-1',
        title: 'NISQ Decoherence & Error Mitigation',
        description: 'Simulating thermal relaxation, depolarizing noise channels, and Richardson extrapolation.',
        moduleIds: [] // Interactive preview
      },
      {
        id: 'plat-sec-2',
        title: 'Topological Surface Codes',
        description: 'Stabilizer measurements, syndrome graphs, and lattice threshold decoding for fault-tolerant qubits.',
        moduleIds: [] // Interactive preview
      }
    ]
  }
];

export default function CourseModules() {
  const [curriculum, setCurriculum] = useState<Module[]>([]);
  const { isCompleted, toggleCompleted } = useProgress();
  const [user, setUser] = useState<{ email: string; provider: string } | null>(null);

  // Active Division tab
  const [activeDivision, setActiveDivision] = useState<'bronze' | 'silver' | 'gold' | 'platinum' | 'all' | 'projects'>('bronze');

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'incomplete' | 'completed'>('all');

  // Projects state
  const [projects, setProjects] = useState<any[]>([]);

  const navigate = useNavigate();

  useEffect(() => {
    // Check if user is logged in
    const savedUser = localStorage.getItem('quantumEdgeUser');
    if (savedUser) {
      try {
        const u = JSON.parse(savedUser);
        setUser(u);
        fetchProjects(u.email || u.uid);
      } catch (e) {}
    }

    fetch(`${import.meta.env.VITE_API_URL}/api/curriculum`)
      .then(res => res.json())
      .then(data => {
        if (data && data.modules) setCurriculum(data.modules);
      })
      .catch(err => console.error('Error fetching curriculum', err));
  }, []);

  const fetchProjects = async (author: string) => {
    try {
      const token = auth?.currentUser ? await auth?.currentUser.getIdToken() : '';
      const response = await fetch(`${import.meta.env.VITE_API_URL}/api/projects/user/${encodeURIComponent(author)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json();
      if (Array.isArray(data)) {
        setProjects(data);
      }
    } catch (err) {
      console.error('Error fetching projects', err);
    }
  };

  // Map module ID to full Module object
  const moduleMap = useMemo(() => {
    const map = new Map<string, Module>();
    curriculum.forEach(m => map.set(m.id, m));
    return map;
  }, [curriculum]);

  // Total statistics across all modules
  const totalCompleted = curriculum.filter(m => isCompleted(m.id)).length;
  const totalModulesCount = curriculum.length;
  const overallPercentage = totalModulesCount > 0 ? Math.round((totalCompleted / totalModulesCount) * 100) : 0;
  const totalEstHours = curriculum.reduce((acc, m) => acc + (m.estHours || 0), 0);

  // Current active division object
  const currentDivision = useMemo(() => {
    return DIVISIONS.find(d => d.id === activeDivision) || DIVISIONS[0];
  }, [activeDivision]);

  // Modules belonging to current division
  const divisionModuleIds = useMemo(() => {
    if (activeDivision === 'all') {
      return curriculum.map(m => m.id);
    }
    return currentDivision.sections.flatMap(s => s.moduleIds);
  }, [activeDivision, currentDivision, curriculum]);

  const divisionModules = useMemo(() => {
    return divisionModuleIds.map(id => moduleMap.get(id)).filter(Boolean) as Module[];
  }, [divisionModuleIds, moduleMap]);

  const divisionCompletedCount = divisionModules.filter(m => isCompleted(m.id)).length;
  const divisionTotalCount = divisionModules.length;
  const divisionPercentage = divisionTotalCount > 0 ? Math.round((divisionCompletedCount / divisionTotalCount) * 100) : 0;

  // Next incomplete module in division for "Resume" button
  const nextIncompleteModule = useMemo(() => {
    return divisionModules.find(m => !isCompleted(m.id)) || divisionModules[0];
  }, [divisionModules, isCompleted]);

  // Filter modules based on search and status
  const filterModule = (mod: Module) => {
    const completed = isCompleted(mod.id);
    if (statusFilter === 'completed' && !completed) return false;
    if (statusFilter === 'incomplete' && completed) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const meta = MODULE_META[mod.id];
      const matchesTitle = mod.title.toLowerCase().includes(q);
      const matchesDesc = mod.description.toLowerCase().includes(q);
      const matchesTags = meta?.tags.some(t => t.toLowerCase().includes(q));
      return matchesTitle || matchesDesc || matchesTags;
    }

    return true;
  };

  return (
    <div className="usaco-dashboard">
      {/* Top USACO Navigation Bar */}
      <div className="usaco-division-nav">
        {DIVISIONS.map(div => {
          const divMods = div.sections.flatMap(s => s.moduleIds).map(id => moduleMap.get(id)).filter(Boolean) as Module[];
          const done = divMods.filter(m => isCompleted(m.id)).length;
          const total = divMods.length;
          const isActive = activeDivision === div.id;

          return (
            <button
              key={div.id}
              className={`usaco-division-tab ${isActive ? 'active' : ''}`}
              onClick={() => setActiveDivision(div.id)}
            >
              <span>{div.badge}</span>
              {total > 0 && (
                <span style={{ fontSize: '0.78rem', color: isActive ? 'var(--primary)' : '#94a3b8', background: '#f8fafc', padding: '0.1rem 0.4rem', borderRadius: '4px', border: '1px solid #e2e8f0' }}>
                  {done}/{total}
                </span>
              )}
            </button>
          );
        })}

        <button
          className={`usaco-division-tab ${activeDivision === 'all' ? 'active' : ''}`}
          onClick={() => setActiveDivision('all')}
        >
          <span>🌐 All Roadmap</span>
          <span style={{ fontSize: '0.78rem', color: activeDivision === 'all' ? 'var(--primary)' : '#94a3b8', background: '#f8fafc', padding: '0.1rem 0.4rem', borderRadius: '4px', border: '1px solid #e2e8f0' }}>
            {totalCompleted}/{totalModulesCount}
          </span>
        </button>

        <button
          className={`usaco-division-tab ${activeDivision === 'projects' ? 'active' : ''}`}
          onClick={() => setActiveDivision('projects')}
        >
          <span>📁 My Projects ({projects.length})</span>
        </button>
      </div>

      {activeDivision !== 'projects' ? (
        <>
          {/* USACO Division Hero Banner */}
          <div
            className="usaco-banner"
            style={{
              background: activeDivision === 'all' 
                ? 'linear-gradient(135deg, #1e1b4b 0%, #312e81 45%, #4f46e5 100%)'
                : currentDivision.gradient
            }}
          >
            <div style={{ display: 'inline-block', background: 'rgba(255,255,255,0.2)', padding: '0.25rem 0.75rem', borderRadius: '999px', fontSize: '0.82rem', fontWeight: 700, marginBottom: '0.75rem', letterSpacing: '0.04em' }}>
              {activeDivision === 'all' ? 'COMPLETE QUANTUM CURRICULUM' : currentDivision.badge.toUpperCase()}
            </div>
            <h1 className="usaco-banner-title">
              {activeDivision === 'all' ? 'Full Quantum Computing Roadmap' : currentDivision.name}
            </h1>
            <p className="usaco-banner-tagline">
              {activeDivision === 'all'
                ? 'A comprehensive, structured roadmap taking you from Dirac bra-ket foundations to multi-qubit Grover algorithms, VQE, and QuEST simulation engines.'
                : currentDivision.tagline}
            </p>
            <div className="usaco-banner-meta">
              <span>👤 {user ? user.email.split('@')[0] : 'Quantum Explorer'}</span>
              <span>📚 {activeDivision === 'all' ? totalModulesCount : divisionTotalCount} Core Modules</span>
              <span>⏱️ Est. {activeDivision === 'all' ? totalEstHours : divisionModules.reduce((a, m) => a + (m.estHours || 0), 0)} Hours of Interactive Study</span>
              <span>⚛️ Live Circuit Simulation in Qiskit & QuEST</span>
            </div>
          </div>

          {/* USACO Dual Progress Stat Cards */}
          <div className="usaco-stats-grid">
            {/* Card 1: Modules Progress */}
            <div className="usaco-stat-card">
              <div className="usaco-stat-title">
                <span>Modules Progress</span>
                <span style={{ fontSize: '0.85rem', color: 'var(--primary)', fontWeight: 600 }}>
                  {activeDivision === 'all' ? totalCompleted : divisionCompletedCount} of {activeDivision === 'all' ? totalModulesCount : divisionTotalCount} ({activeDivision === 'all' ? overallPercentage : divisionPercentage}%)
                </span>
              </div>

              <div className="usaco-chips-row">
                <div className="usaco-chip">
                  <div className="usaco-chip-badge" style={{ background: '#ecfdf5', color: '#059669' }}>
                    {activeDivision === 'all' ? totalCompleted : divisionCompletedCount}
                  </div>
                  <span className="usaco-chip-label">Completed</span>
                </div>

                <div className="usaco-chip">
                  <div className="usaco-chip-badge" style={{ background: '#eff6ff', color: '#0284c7' }}>
                    {(activeDivision === 'all' ? totalModulesCount : divisionTotalCount) - (activeDivision === 'all' ? totalCompleted : divisionCompletedCount)}
                  </div>
                  <span className="usaco-chip-label">Remaining</span>
                </div>

                <div className="usaco-chip">
                  <div className="usaco-chip-badge" style={{ background: '#f8fafc', color: '#475569' }}>
                    {activeDivision === 'all' ? totalModulesCount : divisionTotalCount}
                  </div>
                  <span className="usaco-chip-label">Total</span>
                </div>

                <div className="usaco-chip">
                  <div className="usaco-chip-badge" style={{ background: '#fef3c7', color: '#d97706' }}>
                    {activeDivision === 'all' ? totalEstHours : divisionModules.reduce((a, m) => a + (m.estHours || 0), 0)}h
                  </div>
                  <span className="usaco-chip-label">Est. Time</span>
                </div>
              </div>

              {/* Segmented Progress Bar */}
              <div className="usaco-progress-bar-track">
                <div
                  className="usaco-progress-fill-green"
                  style={{ width: `${activeDivision === 'all' ? overallPercentage : divisionPercentage}%` }}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: '#64748b' }}>
                <span>{activeDivision === 'all' ? overallPercentage : divisionPercentage}% Completed</span>
                <span>{activeDivision === 'all' ? totalModulesCount : divisionTotalCount} Total Modules</span>
              </div>
            </div>

            {/* Card 2: Interactive Practice & Resume */}
            <div className="usaco-stat-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div>
                <div className="usaco-stat-title">
                  <span>Practice Labs & Challenges</span>
                  <span style={{ fontSize: '0.8rem', background: '#f1f5f9', padding: '0.2rem 0.5rem', borderRadius: '4px', color: '#475569' }}>
                    {divisionModules.reduce((acc, m) => acc + (MODULE_META[m.id]?.practiceCount || 0), 0)} Exercises
                  </span>
                </div>

                <p style={{ fontSize: '0.88rem', color: '#64748b', lineHeight: 1.5, margin: '0 0 1rem 0' }}>
                  Every module in QuantumEdge pairs theoretical rigor with an interactive code lab, real-time Bloch sphere projection, and an automated gate optimization evaluator.
                </p>
              </div>

              {nextIncompleteModule && (
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '0.9rem 1rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--primary)', textTransform: 'uppercase' }}>
                      Ready to Learn:
                    </div>
                    <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {nextIncompleteModule.title}
                    </div>
                  </div>
                  <button
                    onClick={() => navigate(`/tutorial/${nextIncompleteModule.id}`)}
                    className="usaco-btn-primary"
                    style={{ flexShrink: 0 }}
                  >
                    <span>Resume</span>
                    <span>→</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Search & Quick Filters Bar */}
          <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', justifyContent: 'space-between', marginBottom: '2rem', flexWrap: 'wrap' }}>
            {/* Search Input */}
            <div style={{ position: 'relative', flex: '1', minWidth: '260px', maxWidth: '480px' }}>
              <input
                type="text"
                placeholder="Search modules, algorithms, quantum gates..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.65rem 1rem 0.65rem 2.4rem',
                  borderRadius: '10px',
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  fontSize: '0.9rem',
                  outline: 'none',
                  color: 'var(--text)'
                }}
              />
              <span style={{ position: 'absolute', left: '0.85rem', top: '50%', transform: 'translateY(-50%)', opacity: 0.5, fontSize: '0.95rem' }}>
                🔍
              </span>
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: '#94a3b8' }}
                >
                  ✕
                </button>
              )}
            </div>

            {/* Status Filter Chips */}
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <span style={{ fontSize: '0.85rem', color: '#64748b', fontWeight: 600 }}>Filter:</span>
              {(['all', 'incomplete', 'completed'] as const).map(f => (
                <button
                  key={f}
                  onClick={() => setStatusFilter(f)}
                  style={{
                    padding: '0.35rem 0.75rem',
                    borderRadius: '999px',
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    border: statusFilter === f ? '1px solid #0284c7' : '1px solid #e2e8f0',
                    background: statusFilter === f ? '#eff6ff' : '#ffffff',
                    color: statusFilter === f ? '#0284c7' : '#64748b',
                    cursor: 'pointer',
                    textTransform: 'capitalize'
                  }}
                >
                  {f === 'all' ? 'All Modules' : f}
                </button>
              ))}
            </div>
          </div>

          {/* USACO Syllabus Dotted Timeline Layout */}
          <div className="usaco-syllabus-container">
            {(activeDivision === 'all'
              ? DIVISIONS.flatMap(d => d.sections)
              : currentDivision.sections
            ).map((section, sIdx) => {
              const secModules = section.moduleIds
                .map(id => moduleMap.get(id))
                .filter(Boolean) as Module[];

              const filteredSecModules = secModules.filter(filterModule);

              const secCompleted = secModules.filter(m => isCompleted(m.id)).length;
              const secTotal = secModules.length;
              const isSectionComplete = secTotal > 0 && secCompleted === secTotal;

              if (secModules.length === 0 && activeDivision !== 'platinum') {
                return null;
              }

              return (
                <div key={section.id || sIdx} className="usaco-section-row">
                  {/* Left Column: Section Details & Mini Progress */}
                  <div className="usaco-section-info">
                    <h2 className="usaco-section-title">{section.title}</h2>
                    <p className="usaco-section-desc">{section.description}</p>
                    {secTotal > 0 && (
                      <div className="usaco-section-progress-pill">
                        <div style={{ width: '48px', height: '6px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                          <div
                            style={{
                              width: `${(secCompleted / secTotal) * 100}%`,
                              height: '100%',
                              background: isSectionComplete ? '#10b981' : 'var(--primary)'
                            }}
                          />
                        </div>
                        <span>
                          {secCompleted}/{secTotal} Completed
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Middle Column: USACO Timeline Node & Dashed Line */}
                  <div className="usaco-timeline-col">
                    <div className={`usaco-timeline-node ${isSectionComplete ? 'completed' : ''}`}>
                      {isSectionComplete ? '✓' : sIdx + 1}
                    </div>
                    <div className="usaco-timeline-line" />
                  </div>

                  {/* Right Column: Module List */}
                  <div className="usaco-modules-list">
                    {filteredSecModules.length > 0 ? (
                      filteredSecModules.map(mod => {
                        const completed = isCompleted(mod.id);
                        const meta = MODULE_META[mod.id] || {
                          difficulty: 'Normal',
                          frequency: 'Important',
                          freqColor: 'blue',
                          tags: ['Quantum'],
                          practiceCount: 2
                        };

                        return (
                          <div
                            key={mod.id}
                            className={`usaco-module-card ${completed ? 'is-completed' : ''}`}
                          >
                            <div className="usaco-module-header">
                              {/* Interactive USACO Checkbox */}
                              <button
                                className={`usaco-checkbox-btn ${completed ? 'checked' : ''}`}
                                onClick={e => {
                                  e.stopPropagation();
                                  toggleCompleted(mod.id);
                                }}
                                title={completed ? 'Mark incomplete' : 'Mark completed'}
                                aria-label={`Toggle completion for ${mod.title}`}
                              >
                                {completed && <span>✓</span>}
                              </button>

                              <div className="usaco-module-main">
                                <div className="usaco-module-title-row">
                                  <a
                                    className="usaco-module-title"
                                    onClick={() => navigate(`/tutorial/${mod.id}`)}
                                  >
                                    {mod.title}
                                  </a>

                                  <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                                    <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
                                      ⏱️ {mod.estHours} hrs
                                    </span>
                                  </div>
                                </div>

                                <p className="usaco-module-desc">{mod.description}</p>

                                {/* Prerequisites pills if any */}
                                {mod.prerequisites && mod.prerequisites.length > 0 && (
                                  <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: '0.75rem', color: '#94a3b8', fontWeight: 600 }}>Prerequisites:</span>
                                    {mod.prerequisites.map(prereqId => {
                                      const prereqMod = moduleMap.get(prereqId);
                                      const isPrereqDone = isCompleted(prereqId);
                                      return (
                                        <button
                                          key={prereqId}
                                          onClick={() => navigate(`/tutorial/${prereqId}`)}
                                          style={{
                                            border: '1px solid #e2e8f0',
                                            background: isPrereqDone ? '#ecfdf5' : '#f8fafc',
                                            color: isPrereqDone ? '#065f46' : '#475569',
                                            fontSize: '0.72rem',
                                            padding: '0.15rem 0.5rem',
                                            borderRadius: '4px',
                                            cursor: 'pointer'
                                          }}
                                        >
                                          {isPrereqDone ? '✓ ' : ''}{prereqMod?.title || prereqId}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}

                                {/* Challenge indicator if present */}
                                {mod.challenge && (
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', background: '#fffbeb', border: '1px solid #fef3c7', padding: '0.25rem 0.6rem', borderRadius: '6px', fontSize: '0.78rem', color: '#92400e', marginBottom: '0.75rem' }}>
                                    <span>🎯</span>
                                    <span><strong>Challenge:</strong> {mod.challenge.title} ({mod.challenge.description})</span>
                                  </div>
                                )}

                                {/* Card Footer: Badges & Direct CTAs */}
                                <div className="usaco-module-footer">
                                  <div className="usaco-badges-group">
                                    {/* Frequency Badge */}
                                    <span className={`usaco-badge usaco-badge-${meta.freqColor}`}>
                                      <span>●</span>
                                      <span>{meta.frequency}</span>
                                    </span>

                                    {/* Difficulty Badge */}
                                    <span
                                      className="usaco-badge"
                                      style={{
                                        background: meta.difficulty === 'Easy' ? '#f0fdf4' : meta.difficulty === 'Normal' ? '#eff6ff' : '#fff7ed',
                                        color: meta.difficulty === 'Easy' ? '#15803d' : meta.difficulty === 'Normal' ? '#1d4ed8' : '#c2410c'
                                      }}
                                    >
                                      {meta.difficulty}
                                    </span>

                                    {/* Practice count */}
                                    <span className="usaco-badge" style={{ background: '#f1f5f9', color: '#475569' }}>
                                      {meta.practiceCount} Practice Labs
                                    </span>
                                  </div>

                                  <div className="usaco-actions-group">
                                    <button
                                      className="usaco-btn-outline"
                                      onClick={() => navigate(`/tutorial/${mod.id}`)}
                                    >
                                      <span>📖 Read Guide</span>
                                    </button>

                                    <button
                                      className="usaco-btn-primary"
                                      onClick={() => navigate(`/lab?module=${mod.id}`)}
                                    >
                                      <span>⚛️ Open Lab</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      /* Empty state / Platinum preview */
                      <div
                        style={{
                          background: '#ffffff',
                          border: '1px dashed #cbd5e1',
                          borderRadius: '12px',
                          padding: '2rem',
                          textAlign: 'center',
                          color: '#64748b'
                        }}
                      >
                        <div style={{ fontSize: '1.5rem', marginBottom: '0.5rem' }}>💎</div>
                        <h4 style={{ margin: '0 0 0.5rem 0', color: '#0f172a' }}>{section.title} Labs Available</h4>
                        <p style={{ margin: '0 0 1rem 0', fontSize: '0.88rem' }}>
                          Test realistic depolarizing noise models, measure T1/T2 coherence limits, and assemble fault-tolerant circuits in the interactive Lab.
                        </p>
                        <button
                          className="usaco-btn-primary"
                          onClick={() => navigate('/lab')}
                        >
                          <span>Launch Lab Simulator</span>
                          <span>→</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        /* My Projects Tab */
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.6rem', fontWeight: 800, color: '#0f172a' }}>My Saved Quantum Projects</h2>
              <p style={{ margin: '0.25rem 0 0 0', color: '#64748b', fontSize: '0.9rem' }}>
                Access and continue editing your saved circuits, algorithmic benchmarks, and experiments.
              </p>
            </div>
            <button
              className="usaco-btn-primary"
              onClick={() => navigate('/lab')}
            >
              <span>+ New Circuit in Lab</span>
            </button>
          </div>

          {projects.length === 0 ? (
            <div style={{ background: '#ffffff', border: '1px dashed #cbd5e1', borderRadius: '14px', padding: '3.5rem 2rem', textAlign: 'center' }}>
              <div style={{ fontSize: '2.5rem', marginBottom: '1rem' }}>⚛️</div>
              <h3 style={{ margin: '0 0 0.5rem 0', color: '#0f172a' }}>No Saved Projects Yet</h3>
              <p style={{ color: '#64748b', maxWidth: '420px', margin: '0 auto 1.5rem' }}>
                Open the interactive Lab to assemble circuits on the quantum breadboard or write Python Qiskit code. Click "Save Project" to keep them here.
              </p>
              <button
                className="usaco-btn-primary"
                onClick={() => navigate('/lab')}
              >
                <span>Open Quantum Lab</span>
              </button>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '1.25rem' }}>
              {projects.map((proj, pIdx) => (
                <div
                  key={proj._id || pIdx}
                  style={{
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: '12px',
                    padding: '1.25rem',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between'
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
                      <h3 style={{ margin: 0, fontSize: '1.15rem', color: '#0f172a', fontWeight: 700 }}>
                        {proj.title || 'Untitled Circuit'}
                      </h3>
                      <span style={{ fontSize: '0.75rem', background: '#f1f5f9', color: '#475569', padding: '0.2rem 0.5rem', borderRadius: '4px' }}>
                        {proj.language || 'Python'}
                      </span>
                    </div>
                    <p style={{ margin: '0 0 1rem 0', fontSize: '0.85rem', color: '#64748b', lineHeight: 1.4 }}>
                      {proj.description || 'Custom circuit saved in QuantumEdge Lab.'}
                    </p>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #f1f5f9', paddingTop: '0.75rem' }}>
                    <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                      {proj.updatedAt ? new Date(proj.updatedAt).toLocaleDateString() : 'Recent'}
                    </span>
                    <button
                      className="usaco-btn-primary"
                      onClick={() => navigate(`/lab?project=${proj._id}`)}
                    >
                      <span>Open in Lab →</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
