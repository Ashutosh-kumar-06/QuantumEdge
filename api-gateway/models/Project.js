const mongoose = require('mongoose');

const ProjectSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    default: 'Untitled Quantum Project'
  },
  code: {
    type: String,
    required: false
  },
  files: {
    // Keep paths such as `main.py` intact. Mongoose Map keys reject dots,
    // which are valid and common in filenames.
    type: mongoose.Schema.Types.Mixed,
    default: {}
  },
  language: {
    type: String,
    enum: ['python', 'cpp'],
    default: 'python'
  },
  author: {
    type: String,
    required: true,
    index: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model('Project', ProjectSchema);
