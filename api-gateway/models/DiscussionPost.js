const mongoose = require('mongoose');

const CommentSchema = new mongoose.Schema({
  author: {
    email: { type: String, default: 'anonymous@quantum.edge' },
    username: { type: String, default: 'QuantumExplorer' },
    avatar: { type: String, default: '⚛️' }
  },
  content: {
    type: String,
    required: true
  },
  upvotes: {
    type: Number,
    default: 0
  },
  upvotedBy: {
    type: [String],
    default: []
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

const DiscussionPostSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true
  },
  content: {
    type: String,
    required: true
  },
  category: {
    type: String,
    default: 'General',
    index: true
  },
  tags: {
    type: [String],
    default: []
  },
  author: {
    email: { type: String, default: 'anonymous@quantum.edge' },
    username: { type: String, default: 'QuantumExplorer' },
    avatar: { type: String, default: '⚛️' }
  },
  upvotes: {
    type: Number,
    default: 0
  },
  upvotedBy: {
    type: [String],
    default: []
  },
  views: {
    type: Number,
    default: 0
  },
  comments: [CommentSchema],
  pinned: {
    type: Boolean,
    default: false
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model('DiscussionPost', DiscussionPostSchema);
