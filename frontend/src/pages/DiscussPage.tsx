// ============================================================================
// DiscussPage.tsx — LeetCode-Style Community Discussion Forum
// Allows learners to share views, code solutions, interview prep, and questions.
// ============================================================================

import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import type { DiscussionPost, DiscussionComment } from '../types';
import '../App.css';
import { auth } from '../firebase';

async function authHeaders(json = false): Promise<Record<string, string>> {
  const token = await auth?.currentUser?.getIdToken();
  if (!token) throw new Error('Sign in to use community actions.');
  return { ...(json ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${token}` };
}

const CATEGORIES = [
  { id: 'All Topics', label: 'All Topics', icon: '🌐' },
  { id: 'Quantum Fundamentals', label: 'Quantum Fundamentals', icon: '⚛️' },
  { id: 'Qiskit & Algorithms', label: 'Qiskit & Algorithms', icon: '🐍' },
  { id: 'QuEST & C++ Performance', label: 'QuEST & C++', icon: '⚡' },
  { id: 'Interview & Research', label: 'Interview & Research', icon: '💼' },
  { id: 'Help & Feedback', label: 'Help & Feedback', icon: '💡' },
  { id: 'General', label: 'General', icon: '💬' }
];

/**
 * Normalizes math markdown so display math ($$...$$) is guaranteed to have blank lines
 * before and after, enabling Remark/CommonMark to parse it as a centered block equation
 * instead of running together inline. Also converts plain-text ket notations like |0⟩ to LaTeX.
 */
function normalizeMathMarkdown(text?: string): string {
  if (!text) return '';
  return text
    .replace(/\r\n/g, '\n')
    // Format any $$...$$ into canonical remark-math display block with own-line delimiters:
    // \n\n$$\n<equation>\n$$\n\n
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, eq) => {
      const cleanEq = eq.trim();
      return `\n\n$$\n${cleanEq}\n$$\n\n`;
    })
    // Convert plain text |0⟩ or |1⟩ or |+⟩ or |-⟩ into Dirac ket LaTeX $|0\rangle$, $|1\rangle$, $|+\rangle$, $|-\rangle$
    .replace(/(^|[^$|\\])\|([01+-])⟩/g, '$1$|$2\\rangle$');
}

export default function DiscussPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [posts, setPosts] = useState<DiscussionPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState<string>('All Topics');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSort, setActiveSort] = useState<'newest' | 'top' | 'views' | 'comments'>('newest');

  // Active post for detail modal/view
  const [selectedPost, setSelectedPost] = useState<DiscussionPost | null>(null);

  // New post modal state
  const [showNewModal, setShowNewModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('Quantum Fundamentals');
  const [newTags, setNewTags] = useState('');
  const [newContent, setNewContent] = useState('');
  const [isSubmittingPost, setIsSubmittingPost] = useState(false);
  const [postError, setPostError] = useState('');

  // Comment input state inside detail view
  const [commentText, setCommentText] = useState('');
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);

  // Current logged in user
  const [user, setUser] = useState<{ email: string; uid?: string } | null>(null);

  useEffect(() => {
    const savedUser = localStorage.getItem('quantumEdgeUser');
    if (savedUser) {
      try {
        setUser(JSON.parse(savedUser));
      } catch (e) {}
    }
  }, []);

  const fetchPosts = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (activeCategory && activeCategory !== 'All Topics') {
        params.append('category', activeCategory);
      }
      if (searchQuery.trim()) {
        params.append('search', searchQuery.trim());
      }
      if (activeSort) {
        params.append('sort', activeSort);
      }

      const res = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/discuss?${params.toString()}`);
      const data = await res.json();
      if (Array.isArray(data)) {
        setPosts(data);
      }
    } catch (err) {
      console.error('Failed to load discussions', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPosts();
  }, [activeCategory, activeSort]);

  // Check URL query param for direct thread linking
  useEffect(() => {
    const postId = searchParams.get('post');
    if (postId) {
      openPostDetail(postId);
    }
  }, [searchParams]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchPosts();
  };

  const openPostDetail = async (postId: string) => {
    try {
      const res = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/discuss/${postId}`);
      const data = await res.json();
      if (data && data._id) {
        setSelectedPost(data);
        setSearchParams({ post: data._id });
      }
    } catch (err) {
      console.error('Failed to fetch discussion post', err);
    }
  };

  const closePostDetail = () => {
    setSelectedPost(null);
    searchParams.delete('post');
    setSearchParams(searchParams);
  };

  // Upvote post
  const handleUpvotePost = async (e: React.MouseEvent, postId: string) => {
    e.stopPropagation();
    const userEmail = user?.uid || 'guest';

    // Optimistic UI update in list
    setPosts(prev =>
      prev.map(p => {
        if (p._id === postId) {
          const hasUpvoted = p.upvotedBy?.includes(userEmail);
          const newUpvotedBy = hasUpvoted
            ? (p.upvotedBy || []).filter(u => u !== userEmail)
            : [...(p.upvotedBy || []), userEmail];
          return {
            ...p,
            upvotes: hasUpvoted ? Math.max(0, p.upvotes - 1) : p.upvotes + 1,
            upvotedBy: newUpvotedBy
          };
        }
        return p;
      })
    );

    if (selectedPost && selectedPost._id === postId) {
      const hasUpvoted = selectedPost.upvotedBy?.includes(userEmail);
      const newUpvotedBy = hasUpvoted
        ? (selectedPost.upvotedBy || []).filter(u => u !== userEmail)
        : [...(selectedPost.upvotedBy || []), userEmail];
      setSelectedPost({
        ...selectedPost,
        upvotes: hasUpvoted ? Math.max(0, selectedPost.upvotes - 1) : selectedPost.upvotes + 1,
        upvotedBy: newUpvotedBy
      });
    }

    try {
      await fetch(`${import.meta.env.VITE_API_URL || ''}/api/discuss/${postId}/upvote`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({ userEmail })
      });
    } catch (err) {
      console.error('Failed to upvote post', err);
    }
  };

  // Create new post
  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    setPostError('');

    if (!newTitle.trim()) {
      setPostError('Please enter a descriptive title for your topic.');
      return;
    }
    if (!newContent.trim()) {
      setPostError('Please provide content/explanation for your discussion.');
      return;
    }

    setIsSubmittingPost(true);
    try {
      const username = user?.email ? user.email.split('@')[0] : 'QuantumExplorer';
      const author = {
        email: user?.email || 'anonymous@quantum.edge',
        username,
        avatar: '⚛️'
      };

      const res = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/discuss`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({
          title: newTitle.trim(),
          content: newContent.trim(),
          category: newCategory,
          tags: newTags ? newTags.split(',').map(t => t.trim()).filter(Boolean) : [],
          author
        })
      });

      const data = await res.json();
      if (data && data._id) {
        setPosts(prev => [data, ...prev]);
        setShowNewModal(false);
        setNewTitle('');
        setNewTags('');
        setNewContent('');
        setSelectedPost(data);
      } else {
        setPostError(data.error || 'Failed to publish post');
      }
    } catch (err: any) {
      setPostError(err.message || 'Error publishing post');
    } finally {
      setIsSubmittingPost(false);
    }
  };

  // Add comment
  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPost || !commentText.trim()) return;

    setIsSubmittingComment(true);
    try {
      const username = user?.email ? user.email.split('@')[0] : 'QuantumLearner';
      const author = {
        email: user?.email || 'anonymous@quantum.edge',
        username,
        avatar: '💬'
      };

      const res = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/discuss/${selectedPost._id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: commentText.trim(),
          author
        })
      });

      const newComment = await res.json();
      if (newComment && newComment._id) {
        setSelectedPost(prev => prev ? { ...prev, comments: [...prev.comments, newComment] } : null);
        setPosts(prev =>
          prev.map(p =>
            p._id === selectedPost._id
              ? { ...p, comments: [...(p.comments || []), newComment] }
              : p
          )
        );
        setCommentText('');
      }
    } catch (err) {
      console.error('Failed to post comment', err);
    } finally {
      setIsSubmittingComment(false);
    }
  };

  // Upvote comment
  const handleUpvoteComment = async (commentId: string) => {
    if (!selectedPost) return;
    const userEmail = user?.uid || 'guest';

    // Optimistic UI update
    setSelectedPost(prev => {
      if (!prev) return null;
      return {
        ...prev,
        comments: prev.comments.map(c => {
          if (c._id === commentId) {
            const hasUpvoted = c.upvotedBy?.includes(userEmail);
            const newUpvotedBy = hasUpvoted
              ? (c.upvotedBy || []).filter(u => u !== userEmail)
              : [...(c.upvotedBy || []), userEmail];
            return {
              ...c,
              upvotes: hasUpvoted ? Math.max(0, c.upvotes - 1) : c.upvotes + 1,
              upvotedBy: newUpvotedBy
            };
          }
          return c;
        })
      };
    });

    try {
      await fetch(
        `${import.meta.env.VITE_API_URL || ''}/api/discuss/${selectedPost._id}/comments/${commentId}/upvote`,
        {
          method: 'POST',
          headers: await authHeaders(true),
          body: JSON.stringify({ userEmail })
        }
      );
    } catch (err) {
      console.error('Failed to upvote comment', err);
    }
  };

  const formatDate = (dateString?: string) => {
    if (!dateString) return 'recently';
    const date = new Date(dateString);
    const now = new Date();
    const diffHours = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60));
    if (diffHours < 1) return 'Just now';
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const userEmail = user?.uid || 'guest';

  return (
    <div className="dashboard-container" style={{ maxWidth: '1100px', margin: '0 auto', paddingBottom: '3rem' }}>
      
      {/* Header Banner */}
      <div className="glass-panel" style={{ padding: '2rem 2.5rem', marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1.5rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.4rem' }}>
            <span style={{ fontSize: '1.75rem' }}>💬</span>
            <h2 style={{ margin: 0, fontSize: '1.75rem', fontWeight: 800, color: 'var(--text)', letterSpacing: '-0.02em' }}>
              Quantum Discuss
            </h2>
            <span style={{ background: '#eff6ff', color: 'var(--primary)', border: '1px solid #bfdbfe', fontSize: '0.75rem', padding: '0.2rem 0.6rem', borderRadius: '999px', fontWeight: 600 }}>
              Community
            </span>
          </div>
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.95rem' }}>
            Ask questions, share circuit algorithms, discuss research, and interview preparation.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
          <button
            onClick={() => setShowNewModal(true)}
            className="start-btn"
            style={{
              padding: '0.7rem 1.4rem',
              borderRadius: '8px',
              fontSize: '0.95rem',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              boxShadow: '0 2px 4px rgba(37,99,235,0.25)'
            }}
          >
            <span>✍️</span> New Topic
          </button>
        </div>
      </div>

      {/* Search and Category Filter Bar */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '1.5rem' }}>
        
        {/* Search Input Bar */}
        <form onSubmit={handleSearchSubmit} style={{ display: 'flex', gap: '0.75rem' }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <span style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}>🔍</span>
            <input
              type="text"
              placeholder="Search discussions, code snippets, or tags..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              style={{
                width: '100%',
                padding: '0.75rem 1rem 0.75rem 2.8rem',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                background: '#ffffff',
                color: 'var(--text)',
                fontSize: '0.95rem',
                outline: 'none',
                boxShadow: '0 1px 2px rgba(15,23,42,0.04)'
              }}
            />
          </div>
          <button
            type="submit"
            style={{
              padding: '0.75rem 1.5rem',
              borderRadius: '8px',
              background: '#ffffff',
              border: '1px solid var(--border-color)',
              color: 'var(--text)',
              fontWeight: 600,
              cursor: 'pointer',
              fontSize: '0.95rem',
              boxShadow: '0 1px 2px rgba(15,23,42,0.04)'
            }}
          >
            Search
          </button>
        </form>

        {/* Category Pills (LeetCode Channel style) */}
        <div style={{ display: 'flex', gap: '0.5rem', overflowX: 'auto', paddingBottom: '0.25rem' }}>
          {CATEGORIES.map(cat => {
            const isActive = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => setActiveCategory(cat.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  padding: '0.45rem 0.9rem',
                  borderRadius: '20px',
                  border: isActive ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                  background: isActive ? '#eff6ff' : '#ffffff',
                  color: isActive ? 'var(--primary)' : 'var(--text-muted)',
                  fontWeight: isActive ? 600 : 500,
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  transition: 'all 0.15s ease'
                }}
              >
                <span>{cat.icon}</span>
                <span>{cat.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Sorting Tabs & Topic Count */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
        <div style={{ display: 'flex', gap: '1.25rem' }}>
          {[
            { id: 'newest', label: '🕒 Newest' },
            { id: 'top', label: '🔥 Most Upvoted' },
            { id: 'views', label: '👁️ Most Viewed' },
            { id: 'comments', label: '💬 Most Commented' }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveSort(tab.id as any)}
              style={{
                background: 'none',
                border: 'none',
                padding: '0.3rem 0',
                cursor: 'pointer',
                fontSize: '0.9rem',
                color: activeSort === tab.id ? 'var(--primary)' : 'var(--text-muted)',
                fontWeight: activeSort === tab.id ? 700 : 500,
                borderBottom: activeSort === tab.id ? '2px solid var(--primary)' : '2px solid transparent'
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
          {posts.length} {posts.length === 1 ? 'Topic' : 'Topics'}
        </span>
      </div>

      {/* Discussions Post List */}
      {loading ? (
        <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>
          Loading community discussions...
        </div>
      ) : posts.length === 0 ? (
        <div className="glass-panel" style={{ padding: '3rem', textAlign: 'center' }}>
          <p style={{ fontSize: '1.1rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
            No discussions found for this category or query.
          </p>
          <button onClick={() => setShowNewModal(true)} className="start-btn" style={{ padding: '0.6rem 1.4rem', borderRadius: '8px' }}>
            Be the first to start a topic!
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {posts.map(post => {
            const hasUpvoted = post.upvotedBy?.includes(userEmail);
            return (
              <div
                key={post._id}
                onClick={() => openPostDetail(post._id)}
                className="glass-panel"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '1.1rem 1.4rem',
                  gap: '1.25rem',
                  cursor: 'pointer',
                  transition: 'all 0.2s ease',
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px'
                }}
              >
                {/* Upvote Button Widget */}
                <div
                  onClick={(e) => handleUpvotePost(e, post._id)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minWidth: '44px',
                    padding: '0.35rem 0.5rem',
                    borderRadius: '8px',
                    background: hasUpvoted ? '#eff6ff' : '#f8fafc',
                    border: hasUpvoted ? '1px solid #bfdbfe' : '1px solid var(--border-color)',
                    color: hasUpvoted ? 'var(--primary)' : 'var(--text-muted)',
                    transition: 'all 0.15s ease'
                  }}
                  title="Upvote topic"
                >
                  <span style={{ fontSize: '0.85rem', fontWeight: 800 }}>▲</span>
                  <span style={{ fontSize: '0.85rem', fontWeight: 700 }}>{post.upvotes}</span>
                </div>

                {/* Post Main Body */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.3rem', flexWrap: 'wrap' }}>
                    {post.pinned && (
                      <span style={{ background: '#fef3c7', color: '#92400e', fontSize: '0.7rem', padding: '0.15rem 0.45rem', borderRadius: '4px', fontWeight: 700 }}>
                        📌 PINNED
                      </span>
                    )}
                    <span style={{ background: '#f1f5f9', color: '#475569', fontSize: '0.75rem', padding: '0.15rem 0.5rem', borderRadius: '4px', fontWeight: 600 }}>
                      {post.category}
                    </span>
                    <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {post.title}
                    </h3>
                  </div>

                  {/* Excerpt preview */}
                  <p style={{ margin: '0 0 0.5rem 0', fontSize: '0.88rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {post.content.replace(/[#*`$]/g, '')}
                  </p>

                  {/* Footer metadata: Author + Tags + Date */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', fontSize: '0.8rem', color: 'var(--text-muted)', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                      <span>{post.author?.avatar || '⚛️'}</span>
                      <span style={{ fontWeight: 600, color: 'var(--text)' }}>{post.author?.username || 'Learner'}</span>
                    </div>

                    <span>•</span>
                    <span>{formatDate(post.createdAt)}</span>

                    {post.tags && post.tags.length > 0 && (
                      <>
                        <span>•</span>
                        <div style={{ display: 'flex', gap: '0.35rem' }}>
                          {post.tags.slice(0, 3).map(tag => (
                            <span key={tag} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', padding: '0.1rem 0.4rem', borderRadius: '4px', fontSize: '0.75rem' }}>
                              #{tag}
                            </span>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* Right stats: comments and views */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} title="Comments">
                    <span>💬</span>
                    <span style={{ fontWeight: 600 }}>{post.comments?.length || 0}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} title="Views">
                    <span>👁️</span>
                    <span>{post.views || 0}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* =========================================================================
          TOPIC DETAIL MODAL / THREAD VIEW
          ========================================================================= */}
      {selectedPost && (
        <div
          style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(15, 23, 42, 0.5)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1.5rem'
          }}
          onClick={closePostDetail}
        >
          <div
            className="glass-panel"
            style={{
              width: '100%',
              maxWidth: '850px',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              background: '#ffffff',
              borderRadius: '16px',
              boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.25)',
              overflow: 'hidden'
            }}
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Top Header */}
            <div style={{ padding: '1.25rem 2rem', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ background: '#f1f5f9', color: '#475569', fontSize: '0.8rem', padding: '0.2rem 0.6rem', borderRadius: '4px', fontWeight: 600 }}>
                  {selectedPost.category}
                </span>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                  Posted {formatDate(selectedPost.createdAt)}
                </span>
              </div>
              <button
                onClick={closePostDetail}
                style={{ background: 'none', border: 'none', fontSize: '1.4rem', cursor: 'pointer', color: 'var(--text-muted)', lineHeight: 1 }}
              >
                ✕
              </button>
            </div>

            {/* Modal Body: Scrollable */}
            <div style={{ padding: '2rem', overflowY: 'auto', flex: 1 }}>
              
              {/* Post Title */}
              <h2 style={{ margin: '0 0 1rem 0', fontSize: '1.5rem', fontWeight: 800, color: 'var(--text)', lineHeight: 1.3 }}>
                {selectedPost.title}
              </h2>

              {/* Author Row */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem', paddingBottom: '1rem', borderBottom: '1px solid var(--border-color)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <div style={{ width: '40px', height: '40px', borderRadius: '50%', background: '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.25rem' }}>
                    {selectedPost.author?.avatar || '⚛️'}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, color: 'var(--text)' }}>
                      {selectedPost.author?.username || 'QuantumExplorer'}
                    </div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      {selectedPost.author?.email || 'learner'}
                    </div>
                  </div>
                </div>

                {/* Upvote Button inside Detail */}
                <button
                  onClick={(e) => handleUpvotePost(e, selectedPost._id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    padding: '0.5rem 1rem',
                    borderRadius: '8px',
                    border: selectedPost.upvotedBy?.includes(userEmail) ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                    background: selectedPost.upvotedBy?.includes(userEmail) ? '#eff6ff' : '#ffffff',
                    color: selectedPost.upvotedBy?.includes(userEmail) ? 'var(--primary)' : 'var(--text)',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <span>▲</span>
                  <span>Upvote ({selectedPost.upvotes})</span>
                </button>
              </div>

              {/* Post Content with LaTeX and Markdown Rendering */}
              <div
                className="markdown-body"
                style={{
                  fontSize: '1rem',
                  lineHeight: '1.75',
                  color: 'var(--text)',
                  marginBottom: '2rem'
                }}
              >
                <ReactMarkdown
                  remarkPlugins={[remarkGfm, remarkMath]}
                  rehypePlugins={[rehypeKatex]}
                >
                  {normalizeMathMarkdown(selectedPost.content)}
                </ReactMarkdown>
              </div>

              {/* Tags */}
              {selectedPost.tags && selectedPost.tags.length > 0 && (
                <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '2rem', flexWrap: 'wrap' }}>
                  {selectedPost.tags.map(tag => (
                    <span key={tag} style={{ background: '#f1f5f9', color: 'var(--text-muted)', padding: '0.25rem 0.6rem', borderRadius: '6px', fontSize: '0.8rem', fontWeight: 500 }}>
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              {/* Comments Section */}
              <div style={{ marginTop: '2rem', borderTop: '2px solid var(--border-color)', paddingTop: '1.5rem' }}>
                <h3 style={{ margin: '0 0 1rem 0', fontSize: '1.15rem', fontWeight: 700, color: 'var(--text)' }}>
                  Comments ({selectedPost.comments?.length || 0})
                </h3>

                {/* Add Comment Form */}
                <form onSubmit={handleAddComment} style={{ marginBottom: '2rem' }}>
                  <textarea
                    placeholder="Contribute your thoughts, code, or answer..."
                    rows={3}
                    value={commentText}
                    onChange={e => setCommentText(e.target.value)}
                    required
                    style={{
                      width: '100%',
                      padding: '0.8rem 1rem',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      background: '#f8fafc',
                      color: 'var(--text)',
                      fontSize: '0.95rem',
                      fontFamily: 'inherit',
                      resize: 'vertical',
                      outline: 'none',
                      marginBottom: '0.5rem'
                    }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="submit"
                      disabled={isSubmittingComment || !commentText.trim()}
                      className="start-btn"
                      style={{
                        padding: '0.5rem 1.25rem',
                        borderRadius: '6px',
                        fontSize: '0.9rem',
                        opacity: (!commentText.trim() || isSubmittingComment) ? 0.6 : 1,
                        cursor: (!commentText.trim() || isSubmittingComment) ? 'not-allowed' : 'pointer'
                      }}
                    >
                      {isSubmittingComment ? 'Posting...' : 'Post Comment'}
                    </button>
                  </div>
                </form>

                {/* Comments List */}
                {selectedPost.comments && selectedPost.comments.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    {selectedPost.comments.map((comment: DiscussionComment) => {
                      const hasUpvotedComment = comment.upvotedBy?.includes(userEmail);
                      return (
                        <div
                          key={comment._id}
                          style={{
                            padding: '1rem 1.25rem',
                            borderRadius: '8px',
                            background: '#f8fafc',
                            border: '1px solid var(--border-color)'
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <span>{comment.author?.avatar || '💬'}</span>
                              <span style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text)' }}>
                                {comment.author?.username || 'Learner'}
                              </span>
                              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                                • {formatDate(comment.createdAt)}
                              </span>
                            </div>

                            {/* Upvote Comment Button */}
                            <button
                              onClick={() => comment._id && handleUpvoteComment(comment._id)}
                              style={{
                                background: hasUpvotedComment ? '#eff6ff' : 'none',
                                border: hasUpvotedComment ? '1px solid #bfdbfe' : 'none',
                                color: hasUpvotedComment ? 'var(--primary)' : 'var(--text-muted)',
                                padding: '0.2rem 0.5rem',
                                borderRadius: '4px',
                                cursor: 'pointer',
                                fontSize: '0.8rem',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.3rem'
                              }}
                              title="Upvote comment"
                            >
                              <span>▲</span>
                              <span>{comment.upvotes || 0}</span>
                            </button>
                          </div>

                          <div className="markdown-body" style={{ fontSize: '0.92rem', color: 'var(--text)', lineHeight: '1.5' }}>
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm, remarkMath]}
                              rehypePlugins={[rehypeKatex]}
                            >
                              {normalizeMathMarkdown(comment.content)}
                            </ReactMarkdown>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', fontStyle: 'italic' }}>
                    No comments yet. Share your thoughts above!
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          CREATE NEW TOPIC MODAL
          ========================================================================= */}
      {showNewModal && (
        <div
          style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(15, 23, 42, 0.5)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1.5rem'
          }}
          onClick={() => setShowNewModal(false)}
        >
          <div
            className="glass-panel"
            style={{
              width: '100%',
              maxWidth: '700px',
              background: '#ffffff',
              borderRadius: '16px',
              padding: '2rem',
              boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: '1.25rem'
            }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800, color: 'var(--text)' }}>
                Create a Discussion Topic
              </h3>
              <button
                onClick={() => setShowNewModal(false)}
                style={{ background: 'none', border: 'none', fontSize: '1.4rem', cursor: 'pointer', color: 'var(--text-muted)' }}
              >
                ✕
              </button>
            </div>

            {postError && (
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#dc2626', padding: '0.75rem', borderRadius: '8px', fontSize: '0.9rem' }}>
                {postError}
              </div>
            )}

            <form onSubmit={handleCreatePost} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text)', marginBottom: '0.35rem' }}>
                  Topic Title *
                </label>
                <input
                  type="text"
                  placeholder="e.g. How does phase kickback work in Grover's search algorithm?"
                  value={newTitle}
                  onChange={e => setNewTitle(e.target.value)}
                  required
                  style={{
                    width: '100%',
                    padding: '0.75rem 1rem',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    background: '#ffffff',
                    color: 'var(--text)',
                    fontSize: '0.95rem',
                    outline: 'none'
                  }}
                />
              </div>

              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: '200px' }}>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text)', marginBottom: '0.35rem' }}>
                    Category
                  </label>
                  <select
                    value={newCategory}
                    onChange={e => setNewCategory(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.75rem 1rem',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      background: '#ffffff',
                      color: 'var(--text)',
                      fontSize: '0.95rem',
                      outline: 'none'
                    }}
                  >
                    {CATEGORIES.filter(c => c.id !== 'All Topics').map(cat => (
                      <option key={cat.id} value={cat.id}>{cat.icon} {cat.label}</option>
                    ))}
                  </select>
                </div>

                <div style={{ flex: 1, minWidth: '200px' }}>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text)', marginBottom: '0.35rem' }}>
                    Tags (comma separated)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Grover, Phase, Qiskit"
                    value={newTags}
                    onChange={e => setNewTags(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.75rem 1rem',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      background: '#ffffff',
                      color: 'var(--text)',
                      fontSize: '0.95rem',
                      outline: 'none'
                    }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text)', marginBottom: '0.35rem' }}>
                  Content / Details *
                </label>
                <textarea
                  placeholder="Share details, equations, code snippet, or explanation..."
                  rows={6}
                  value={newContent}
                  onChange={e => setNewContent(e.target.value)}
                  required
                  style={{
                    width: '100%',
                    padding: '0.8rem 1rem',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    background: '#ffffff',
                    color: 'var(--text)',
                    fontSize: '0.95rem',
                    fontFamily: 'inherit',
                    outline: 'none',
                    resize: 'vertical'
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  style={{
                    padding: '0.65rem 1.25rem',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    background: '#f8fafc',
                    color: 'var(--text)',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPost}
                  className="start-btn"
                  style={{
                    padding: '0.65rem 1.5rem',
                    borderRadius: '8px',
                    fontSize: '0.95rem'
                  }}
                >
                  {isSubmittingPost ? 'Publishing...' : 'Publish Topic'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
